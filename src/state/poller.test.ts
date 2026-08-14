import { describe, it, expect, vi } from "vitest";
import { toActiveState, elapsedHHMM, ActiveTimerPoller } from "./poller";
import type { ActiveTimerState } from "../kimai/types";

describe("toActiveState", () => {
  it("flattens an expanded timesheet", () => {
    const s = toActiveState({ id: 5, begin: "2026-08-14T09:00:00", project: { id: 2, name: "Loxo", customer: { id: 1, name: "Creative People" } }, activity: { id: 9, name: "Dev" } });
    expect(s).toEqual({ id: 5, begin: "2026-08-14T09:00:00", customerName: "Creative People", projectName: "Loxo", activityName: "Dev", projectId: 2, activityId: 9 });
  });
  it("returns null for no timer", () => { expect(toActiveState(undefined)).toBeNull(); });
});

describe("elapsedHHMM", () => {
  it("formats elapsed as H:MM", () => {
    const begin = "2026-08-14T09:00:00";
    const now = new Date("2026-08-14T10:05:00").getTime();
    expect(elapsedHHMM(begin, now)).toBe("1:05");
  });
});

describe("ActiveTimerPoller.tickOnce", () => {
  it("emits flattened state on success and resets failures", async () => {
    const client = { getActive: vi.fn(async () => [{ id: 5, begin: "2026-08-14T09:00:00", project: { id: 2, name: "Loxo", customer: { id: 1, name: "CP" } }, activity: { id: 9, name: "Dev" } }]) };
    const p = new ActiveTimerPoller(() => client as never);
    const seen: unknown[] = [];
    p.subscribe((s) => seen.push(s)); // starts the loop
    p.stop();                          // stop the interval; drive manually
    await p.tickOnce();
    expect((seen.at(-1) as ActiveTimerState).customerName).toBe("CP");
    p.stop();
  });

  it("emits (null, error) when no client is configured", async () => {
    const p = new ActiveTimerPoller(() => null);
    let err: Error | null = null;
    const un = p.subscribe((_s, e) => { err = e; });
    p.stop();
    await p.tickOnce();
    un();
    expect(err).toBeInstanceOf(Error);
    p.stop();
  });
});

describe("ActiveTimerPoller.stop", () => {
  it("halts a loop that is mid-await, preventing the next scheduled tick (R9)", async () => {
    let resolveGetActive!: (v: unknown) => void;
    const client = {
      getActive: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveGetActive = resolve;
          }),
      ),
    };
    const p = new ActiveTimerPoller(() => client as never, { intervalMs: 5 });
    const seen: unknown[] = [];
    const un = p.subscribe((s) => seen.push(s)); // starts the loop; tickOnce is now in-flight, awaiting getActive()

    // At this point the loop is suspended inside `await this.tickOnce()` -> `await client.getActive()`,
    // so this.timer is still null. A naive stop() (checking only `this.timer`) would be a no-op here.
    p.stop();

    // Let the in-flight tick resolve.
    resolveGetActive([]);
    await Promise.resolve();
    await Promise.resolve();

    // Give the loop's continuation a chance to run and (incorrectly, pre-fix) schedule a new setTimeout.
    await new Promise((r) => setTimeout(r, 20));

    // If stop() reliably halted the loop, no second tick was scheduled: getActive was called exactly once.
    expect(client.getActive).toHaveBeenCalledTimes(1);

    un();
    p.stop();
  });
});
