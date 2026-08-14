import { describe, it, expect, vi, afterEach } from "vitest";
import { toActiveState, elapsedHHMM, ActiveTimerPoller } from "./poller";
import type { ActiveTimerState } from "../kimai/types";

/** A timesheet in the expanded shape `GET /api/timesheets/active` returns. */
const TIMESHEET = { id: 5, begin: "2026-08-14T09:00:00", project: { id: 2, name: "Loxo", customer: { id: 1, name: "CP" } }, activity: { id: 9, name: "Dev" } };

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
    const un = p.subscribe(() => {}); // starts the loop; tickOnce is now in-flight, awaiting getActive()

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

// Spec §13 names backoff and idle-when-no-subscribers as required poller tests, and §4.1's
// whole architectural claim is one API call regardless of key count. Fake timers, because
// the real waits here run to 30 seconds.
describe("ActiveTimerPoller scheduling", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("backs off 6→12→24s, caps at 30s, and returns to the base interval after a success", async () => {
    vi.useFakeTimers();
    let fail = true;
    const client = { getActive: vi.fn(async () => { if (fail) throw new Error("Kimai down"); return []; }) };
    const p = new ActiveTimerPoller(() => client as never, { intervalMs: 3000 });
    p.subscribe(() => {});

    // The delay is `intervalMs * 2 ** failures` capped at 30s, and `failures` is already 1 by
    // the time the first retry is scheduled — so the first gap after a failure is 6s, not 3s.
    // `advanceTimersByTimeAsync` also flushes the microtasks each tick awaits.
    await vi.advanceTimersByTimeAsync(0);
    expect(client.getActive).toHaveBeenCalledTimes(1);

    for (const [delay, expected] of [[6000, 2], [12000, 3], [24000, 4], [30000, 5], [30000, 6]] as const) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(client.getActive).toHaveBeenCalledTimes(expected - 1); // still waiting out the backoff
      await vi.advanceTimersByTimeAsync(1);
      expect(client.getActive).toHaveBeenCalledTimes(expected);
    }

    // Recovery resets `failures`, so the next gap is the base interval again, not 30s.
    fail = false;
    await vi.advanceTimersByTimeAsync(30000);
    const afterRecovery = client.getActive.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(client.getActive).toHaveBeenCalledTimes(afterRecovery + 1);

    p.stop();
  });

  it("idles when the last subscriber detaches, and keeps polling while one remains", async () => {
    // A leak here polls the user's Kimai forever with no keys on the deck.
    vi.useFakeTimers();
    const client = { getActive: vi.fn(async () => []) };
    const p = new ActiveTimerPoller(() => client as never, { intervalMs: 1000 });
    const first = p.subscribe(() => {});
    const second = p.subscribe(() => {});

    await vi.advanceTimersByTimeAsync(2500);
    first();
    const afterFirstDetach = client.getActive.mock.calls.length;

    await vi.advanceTimersByTimeAsync(2000);
    expect(client.getActive.mock.calls.length).toBeGreaterThan(afterFirstDetach);

    second();
    const afterLastDetach = client.getActive.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(client.getActive).toHaveBeenCalledTimes(afterLastDetach);
  });

  it("fans one API call out to every subscriber (spec §4.1)", async () => {
    // The architectural claim of the whole design: one GET per tick no matter how many keys
    // are on the deck, and all of them see the same state.
    const client = { getActive: vi.fn(async () => [TIMESHEET]) };
    const p = new ActiveTimerPoller(() => client as never);
    const seenA: (ActiveTimerState | null)[] = [];
    const seenB: (ActiveTimerState | null)[] = [];
    const unA = p.subscribe((s) => seenA.push(s));
    const unB = p.subscribe((s) => seenB.push(s));

    p.stop(); // drive ticks by hand; let the auto-started first tick settle first
    await vi.waitFor(() => expect(client.getActive).toHaveBeenCalled());
    seenA.length = 0;
    seenB.length = 0;
    client.getActive.mockClear();

    await p.tickOnce();

    expect(client.getActive).toHaveBeenCalledTimes(1);
    expect(seenA).toHaveLength(1);
    expect(seenB).toHaveLength(1);
    expect(seenA[0]).toEqual(seenB[0]);
    expect(seenA[0]?.customerName).toBe("CP");

    unA();
    unB();
    p.stop();
  });
});
