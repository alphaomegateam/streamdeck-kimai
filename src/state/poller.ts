import type { KimaiClient } from "../kimai/client";
import type { KimaiActiveTimesheet, ActiveTimerState } from "../kimai/types";

export function toActiveState(ts: KimaiActiveTimesheet | undefined): ActiveTimerState | null {
  if (!ts) return null;
  return {
    id: ts.id,
    begin: ts.begin,
    customerName: ts.project.customer?.name ?? "",
    projectName: ts.project.name,
    activityName: ts.activity?.name ?? "",
    projectId: ts.project.id,
    activityId: ts.activity?.id ?? 0,
  };
}

export function elapsedHHMM(beginIso: string, nowMs: number): string {
  const ms = Math.max(0, nowMs - new Date(beginIso).getTime());
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

export type PollerSubscriber = (state: ActiveTimerState | null, error: Error | null) => void;

export class ActiveTimerPoller {
  private subs = new Set<PollerSubscriber>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  // R9: `timer` alone can't tell us a loop-in-flight should stop — while `loop()` is
  // suspended inside `await this.tickOnce()`, `this.timer` is still null, so a stop()
  // that only clears `this.timer` is a no-op and the loop schedules a fresh setTimeout
  // once the tick resolves, leaking a live timer past the caller's stop(). `running`
  // is checked after every tick completes so stop() reliably halts a mid-await loop.
  private running = false;
  private readonly intervalMs: number;
  private readonly nowMs: () => number;
  private failures = 0;

  constructor(private readonly getClient: () => KimaiClient | null, opts?: { intervalMs?: number; nowMs?: () => number }) {
    this.intervalMs = opts?.intervalMs ?? 3000;
    this.nowMs = opts?.nowMs ?? (() => Date.now());
  }

  subscribe(fn: PollerSubscriber): () => void {
    this.subs.add(fn);
    if (this.subs.size === 1) this.start();
    return () => {
      this.subs.delete(fn);
      if (this.subs.size === 0) this.stop();
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const loop = async () => {
      await this.tickOnce();
      if (!this.running) return;
      const backoff = this.failures > 0 ? Math.min(this.intervalMs * 2 ** this.failures, 30000) : this.intervalMs;
      this.timer = setTimeout(loop, backoff);
    };
    void loop();
  }

  stop(): void {
    this.running = false;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  async tickOnce(): Promise<void> {
    const client = this.getClient();
    if (!client) { this.emit(null, new Error("No Kimai connection configured.")); return; }
    try {
      const active = await client.getActive();
      this.failures = 0;
      this.emit(toActiveState(active[0]), null);
    } catch (err) {
      this.failures++;
      this.emit(null, err as Error);
    }
  }

  private emit(state: ActiveTimerState | null, err: Error | null): void {
    for (const fn of this.subs) fn(state, err);
  }
}
