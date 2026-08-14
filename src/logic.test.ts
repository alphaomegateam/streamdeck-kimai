import { describe, it, expect } from "vitest";
import { decideToggle, formatDisplay, toDisplayFields, type DisplayFields } from "./logic";

describe("decideToggle", () => {
  const cfg = { projectId: 2, activityId: 9 };
  it("starts when idle", () => { expect(decideToggle(null, cfg)).toBe("start"); });
  it("stops when the running timer matches this key", () => {
    expect(decideToggle({ id: 5, begin: "x", customerName: "", projectName: "", activityName: "", projectId: 2, activityId: 9 }, cfg)).toBe("stop");
  });
  it("starts (replacing) when a different timer runs", () => {
    expect(decideToggle({ id: 5, begin: "x", customerName: "", projectName: "", activityName: "", projectId: 3, activityId: 9 }, cfg)).toBe("start");
  });
});

describe("formatDisplay", () => {
  const state = { id: 5, begin: "2026-08-14T09:00:00", customerName: "CP", projectName: "Loxo", activityName: "Dev", projectId: 2, activityId: 9 };
  const now = new Date("2026-08-14T10:30:00").getTime();
  it("joins the selected fields on separate lines", () => {
    expect(formatDisplay(state, { fields: { customer: true, project: true, activity: false, elapsed: true }, nowMs: now, idleText: "—" }))
      .toBe("CP\nLoxo\n1:30");
  });
  it("shows idle text when nothing runs", () => {
    expect(formatDisplay(null, { fields: { customer: true, project: false, activity: false, elapsed: true }, nowMs: now, idleText: "Idle" })).toBe("Idle");
  });
  it("shows idle text when a timer is running but no fields are selected", () => {
    expect(formatDisplay(state, { fields: { customer: false, project: false, activity: false, elapsed: false }, nowMs: now, idleText: "Idle" })).toBe("Idle");
  });
});

describe("toDisplayFields", () => {
  const DEFAULT: DisplayFields = { customer: true, project: false, activity: false, elapsed: true };

  it("returns the default when nothing is stored (undefined)", () => {
    expect(toDisplayFields(undefined)).toEqual(DEFAULT);
  });

  it("returns the default when nothing is stored (null)", () => {
    expect(toDisplayFields(null)).toEqual(DEFAULT);
  });

  it("converts a string array (sdpi-checkbox-list shape) into a DisplayFields object", () => {
    expect(toDisplayFields(["customer", "elapsed"])).toEqual({
      customer: true,
      project: false,
      activity: false,
      elapsed: true,
    });
  });

  it("converts an empty string array into all-false fields, not the default", () => {
    expect(toDisplayFields([])).toEqual({ customer: false, project: false, activity: false, elapsed: false });
  });

  it("ignores unrecognized entries in a string array", () => {
    expect(toDisplayFields(["customer", "bogus"])).toEqual({
      customer: true,
      project: false,
      activity: false,
      elapsed: false,
    });
  });

  it("passes through an already-correct DisplayFields object", () => {
    const fields: DisplayFields = { customer: false, project: true, activity: true, elapsed: false };
    expect(toDisplayFields(fields)).toEqual(fields);
  });

  it("is tolerant of unknown keys on an object", () => {
    const stored = { customer: true, project: false, activity: false, elapsed: true, extra: "ignored" } as unknown as DisplayFields;
    expect(toDisplayFields(stored)).toEqual(DEFAULT);
  });
});
