import { describe, it, expect } from "vitest";
import { KimaiHttpError } from "./kimai/client";
import {
  currentKeyTitle,
  decideToggle,
  DEFAULT_CHARS_PER_LINE,
  describePingFailure,
  formatDisplay,
  localIsoDateTime,
  MAX_CHARS_PER_LINE,
  MAX_TITLE_LINES,
  MIN_CHARS_PER_LINE,
  OFFLINE_TITLE,
  toActivityItems,
  toCharsPerLine,
  toDisplayFields,
  toId,
  toProjectItems,
  toTimerKeyConfig,
  wrapToWidth,
  type DisplayFields,
} from "./logic";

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

describe("wrapToWidth", () => {
  it("breaks at word boundaries", () => {
    // The real failing case: this reached setTitle as one unbroken line and Stream Deck
    // clipped it to "- Alpha Ome" on a 72x72 key.
    expect(wrapToWidth("Internal - Alpha Omega Team", 11)).toEqual(["Internal -", "Alpha Omega", "Team"]);
  });

  it("keeps a line that is exactly the width", () => {
    expect(wrapToWidth("Alpha Omega", 11)).toEqual(["Alpha Omega"]);
    expect(wrapToWidth("Alpha Omega", 10)).toEqual(["Alpha", "Omega"]);
  });

  it("hard-breaks a single word longer than the width", () => {
    expect(wrapToWidth("Verylongcustomername", 8)).toEqual(["Verylong", "customer", "name"]);
  });

  it("hard-breaks an over-long word after flushing the line in progress", () => {
    expect(wrapToWidth("a Verylongcustomername", 8)).toEqual(["a", "Verylong", "customer", "name"]);
  });

  it("collapses runs of whitespace and emits no empty lines", () => {
    expect(wrapToWidth("  Alpha \t\n  Omega  ", 11)).toEqual(["Alpha Omega"]);
    expect(wrapToWidth("a  b", 1)).toEqual(["a", "b"]);
  });

  it("returns nothing for empty or whitespace-only input", () => {
    expect(wrapToWidth("", 11)).toEqual([]);
    expect(wrapToWidth("   \t ", 11)).toEqual([]);
  });

  it("terminates on a width that is zero, negative or NaN instead of looping forever", () => {
    // An infinite loop here would freeze the plugin process, so these are pinned.
    expect(wrapToWidth("ab", 0)).toEqual(["a", "b"]);
    expect(wrapToWidth("ab", -5)).toEqual(["a", "b"]);
    expect(wrapToWidth("ab", Number.NaN)).toEqual(["a", "b"]);
    expect(wrapToWidth("ab cd", 2.7)).toEqual(["ab", "cd"]);
  });

  it("treats an unbounded width as no wrapping at all", () => {
    expect(wrapToWidth("Internal - Alpha Omega Team", Number.POSITIVE_INFINITY)).toEqual(["Internal - Alpha Omega Team"]);
  });
});

describe("formatDisplay wrapping", () => {
  const state = {
    id: 5,
    begin: "2026-08-14T09:00:00",
    customerName: "Internal - Alpha Omega Team",
    projectName: "Loxo",
    activityName: "Dev",
    projectId: 2,
    activityId: 9,
  };
  const now = new Date("2026-08-14T10:30:00").getTime();
  const only = (f: Partial<DisplayFields>): DisplayFields => ({ customer: false, project: false, activity: false, elapsed: false, ...f });

  it("wraps the customer name to the requested width", () => {
    expect(formatDisplay(state, { fields: only({ customer: true, elapsed: true }), nowMs: now, idleText: "—", charsPerLine: 11 }))
      .toBe("Internal -\nAlpha Omega\nTeam\n1:30");
  });

  it("does not wrap the elapsed value", () => {
    // Width 2 would shred "1:30" into three lines if it were wrapped like a name.
    expect(formatDisplay(state, { fields: only({ elapsed: true }), nowMs: now, idleText: "—", charsPerLine: 2 })).toBe("1:30");
  });

  it("wraps every name field but keeps the field order", () => {
    expect(formatDisplay(state, { fields: only({ project: true, activity: true }), nowMs: now, idleText: "—", charsPerLine: 3 }))
      .toBe("Lox\no\nDev");
  });

  it("caps the total lines and keeps elapsed, marking what it cut", () => {
    // Customer alone wraps to three lines; project would be a fourth, which would push the
    // ticking elapsed value off the key.
    expect(formatDisplay(state, { fields: only({ customer: true, project: true, elapsed: true }), nowMs: now, idleText: "—", charsPerLine: 11 }))
      .toBe("Internal -\nAlpha Omega\nTeam…\n1:30");
  });

  it("never emits more than the cap", () => {
    const long = { ...state, customerName: "Internal - Alpha Omega Team Of Chicago Illinois" };
    const title = formatDisplay(long, { fields: { customer: true, project: true, activity: true, elapsed: true }, nowMs: now, idleText: "—", charsPerLine: 11 });
    expect(title.split("\n")).toHaveLength(MAX_TITLE_LINES);
    expect(title.endsWith("\n1:30")).toBe(true);
    expect(title).toContain("…");
  });

  it("keeps the truncated line inside the width when it is already full", () => {
    const long = { ...state, customerName: "Internal - Alpha Omegaa Beta Gammaaa Tail" };
    // The third line is exactly 12 wide, so the ellipsis has to replace its last character
    // rather than push the line one character over the budget.
    expect(formatDisplay(long, { fields: only({ customer: true, elapsed: true }), nowMs: now, idleText: "—", charsPerLine: 12 }))
      .toBe("Internal -\nAlpha Omegaa\nBeta Gammaa…\n1:30");
  });

  it("still falls back to the idle text when no field is selected", () => {
    expect(formatDisplay(state, { fields: only({}), nowMs: now, idleText: "Idle", charsPerLine: 11 })).toBe("Idle");
  });

  it("leaves the title unwrapped when no width is supplied", () => {
    expect(formatDisplay(state, { fields: only({ customer: true, elapsed: true }), nowMs: now, idleText: "—" }))
      .toBe("Internal - Alpha Omega Team\n1:30");
  });
});

describe("toCharsPerLine", () => {
  it("defaults when the setting has never been touched or was cleared", () => {
    expect(toCharsPerLine(undefined)).toBe(DEFAULT_CHARS_PER_LINE);
    expect(toCharsPerLine(null)).toBe(DEFAULT_CHARS_PER_LINE);
    expect(toCharsPerLine("")).toBe(DEFAULT_CHARS_PER_LINE);
    expect(toCharsPerLine("   ")).toBe(DEFAULT_CHARS_PER_LINE);
  });

  it("defaults on non-numeric input", () => {
    expect(toCharsPerLine("wide")).toBe(DEFAULT_CHARS_PER_LINE);
    expect(toCharsPerLine("12px")).toBe(DEFAULT_CHARS_PER_LINE);
    expect(toCharsPerLine(Number.NaN)).toBe(DEFAULT_CHARS_PER_LINE);
    expect(toCharsPerLine({})).toBe(DEFAULT_CHARS_PER_LINE);
  });

  it("accepts the string the Property Inspector actually stores", () => {
    expect(toCharsPerLine("14")).toBe(14);
    expect(toCharsPerLine(14)).toBe(14);
    expect(toCharsPerLine(" 14 ")).toBe(14);
    expect(toCharsPerLine("14.6")).toBe(15);
  });

  it("clamps to a usable range", () => {
    expect(toCharsPerLine("1")).toBe(MIN_CHARS_PER_LINE);
    expect(toCharsPerLine("0")).toBe(MIN_CHARS_PER_LINE);
    expect(toCharsPerLine("-8")).toBe(MIN_CHARS_PER_LINE);
    expect(toCharsPerLine("500")).toBe(MAX_CHARS_PER_LINE);
    expect(toCharsPerLine(Number.POSITIVE_INFINITY)).toBe(MAX_CHARS_PER_LINE);
  });

  // Pinned deliberately: this number was measured on a real deck for v0.1.2 (11 ran off the
  // key, 8 exactly filled it edge to edge), so a silent drift back to a guess is a regression.
  it("defaults to a width the default title font actually fits", () => {
    expect(DEFAULT_CHARS_PER_LINE).toBe(7);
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

describe("toId", () => {
  it("passes a number through", () => { expect(toId(7)).toBe(7); });

  // R3: `sdpi-select` stores its value as a STRING, so every id arriving from the
  // Property Inspector is a string even though Kimai's API wants a number.
  it("coerces the string a Property Inspector select stores", () => { expect(toId("7")).toBe(7); });

  it("treats a never-configured key as unconfigured", () => {
    expect(toId(undefined)).toBeNull();
    expect(toId(null)).toBeNull();
  });

  it("treats a cleared select ('') as unconfigured", () => { expect(toId("")).toBeNull(); });
  it("treats whitespace as unconfigured", () => { expect(toId("  ")).toBeNull(); });
  it("rejects non-numeric text rather than sending NaN to Kimai", () => { expect(toId("abc")).toBeNull(); });

  it("rejects zero and negatives, which are not Kimai ids", () => {
    expect(toId(0)).toBeNull();
    expect(toId("-3")).toBeNull();
  });

  it("rejects a fractional id", () => { expect(toId("1.5")).toBeNull(); });
});

describe("toTimerKeyConfig", () => {
  it("coerces both ids so the start payload and the state comparison use numbers", () => {
    expect(toTimerKeyConfig({ projectId: "2", activityId: "9" })).toEqual({
      projectId: 2,
      activityId: 9,
      description: undefined,
      tags: undefined,
      stopRunningFirst: true,
    });
  });

  it("returns null when the project is not configured", () => {
    expect(toTimerKeyConfig({ activityId: "9" })).toBeNull();
  });

  it("returns null when the activity is not configured", () => {
    expect(toTimerKeyConfig({ projectId: "2" })).toBeNull();
  });

  it("returns null for entirely absent settings", () => {
    expect(toTimerKeyConfig(undefined)).toBeNull();
  });

  it("carries description and tags through", () => {
    expect(toTimerKeyConfig({ projectId: 2, activityId: 9, description: "Sprint", tags: "a,b" })).toMatchObject({
      description: "Sprint",
      tags: "a,b",
    });
  });

  it("drops empty description/tags rather than sending empty strings to Kimai", () => {
    expect(toTimerKeyConfig({ projectId: 2, activityId: 9, description: "", tags: "" })).toMatchObject({
      description: undefined,
      tags: undefined,
    });
  });

  // Spec §9: "stop running first" defaults to ON.
  it("defaults stopRunningFirst to on when never set", () => {
    expect(toTimerKeyConfig({ projectId: 2, activityId: 9 })?.stopRunningFirst).toBe(true);
  });

  it("honours an explicit true", () => {
    expect(toTimerKeyConfig({ projectId: 2, activityId: 9, stopRunningFirst: true })?.stopRunningFirst).toBe(true);
  });

  it("honours an explicit false", () => {
    expect(toTimerKeyConfig({ projectId: 2, activityId: 9, stopRunningFirst: false })?.stopRunningFirst).toBe(false);
  });

  it("honours the string 'false' a Property Inspector checkbox may store", () => {
    expect(toTimerKeyConfig({ projectId: 2, activityId: 9, stopRunningFirst: "false" })?.stopRunningFirst).toBe(false);
  });
});

describe("toProjectItems", () => {
  it("labels a project with its customer when one is present", () => {
    expect(toProjectItems([{ id: 4, name: "Loxo", customer: { id: 1, name: "CP" } }])).toEqual([
      { label: "CP — Loxo", value: 4 },
    ]);
  });

  it("falls back to the bare project name when there is no customer", () => {
    expect(toProjectItems([{ id: 4, name: "Loxo" }])).toEqual([{ label: "Loxo", value: 4 }]);
  });

  it("falls back to the bare project name when the customer has no name", () => {
    expect(toProjectItems([{ id: 4, name: "Loxo", customer: { id: 1, name: "" } }])).toEqual([
      { label: "Loxo", value: 4 },
    ]);
  });

  it("maps every project and preserves order", () => {
    expect(
      toProjectItems([
        { id: 4, name: "Loxo", customer: { id: 1, name: "CP" } },
        { id: 5, name: "Internal" },
      ]),
    ).toEqual([
      { label: "CP — Loxo", value: 4 },
      { label: "Internal", value: 5 },
    ]);
  });

  it("returns an empty list for no projects", () => { expect(toProjectItems([])).toEqual([]); });
});

describe("toActivityItems", () => {
  it("maps activities to name/id pairs", () => {
    expect(toActivityItems([{ id: 9, name: "Dev" }, { id: 10, name: "QA", project: 4 }])).toEqual([
      { label: "Dev", value: 9 },
      { label: "QA", value: 10 },
    ]);
  });

  it("returns an empty list for no activities", () => { expect(toActivityItems([])).toEqual([]); });
});

describe("localIsoDateTime", () => {
  // Kimai's timesheet `begin` must be an HTML5 local datetime — no `Z`, no ±HH:MM offset.
  // `Date.prototype.toISOString()` emits UTC and would shift the timer by the local offset.
  it("formats a Date as HTML5 local datetime with no zone marker", () => {
    expect(localIsoDateTime(new Date(2026, 7, 14, 10, 30, 5))).toBe("2026-08-14T10:30:05");
  });

  it("zero-pads single-digit months, days, hours, minutes and seconds", () => {
    expect(localIsoDateTime(new Date(2026, 0, 2, 3, 4, 5))).toBe("2026-01-02T03:04:05");
  });

  it("emits neither a 'Z' suffix nor a UTC offset", () => {
    const formatted = localIsoDateTime(new Date(2026, 7, 14, 10, 30, 5));
    expect(formatted).not.toMatch(/Z$/);
    expect(formatted).not.toMatch(/[+-]\d{2}:?\d{2}$/);
    expect(formatted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
  });

  it("uses local wall-clock time, not UTC", () => {
    // Built from LOCAL components, so the formatted output must echo them back on any
    // machine — which `toISOString()` only would on a UTC host.
    const local = new Date(2026, 11, 31, 23, 59, 59);
    expect(localIsoDateTime(local)).toBe("2026-12-31T23:59:59");

    // And a Date built from a UTC instant must render in local wall-clock terms.
    const utcNoon = new Date(Date.UTC(2026, 5, 15, 12, 0, 0));
    expect(localIsoDateTime(utcNoon)).toBe(
      `2026-06-${String(utcNoon.getDate()).padStart(2, "0")}T${String(utcNoon.getHours()).padStart(2, "0")}:00:00`,
    );
  });
});

describe("describePingFailure", () => {
  const http = (status: number, statusText = "") => new KimaiHttpError(status, statusText, "/api/version", "");

  it("names a rejected token rather than a generic failure", () => {
    expect(describePingFailure(http(401, "Unauthorized"))).toMatch(/token/i);
    expect(describePingFailure(http(401, "Unauthorized"))).toContain("401");
  });

  it("separates 403 (no API permission) from 401 (bad token)", () => {
    expect(describePingFailure(http(403, "Forbidden"))).not.toBe(describePingFailure(http(401, "Unauthorized")));
    expect(describePingFailure(http(403, "Forbidden"))).toMatch(/403/);
  });

  it("reads a 404 as the wrong URL, not a bad token", () => {
    const msg = describePingFailure(http(404, "Not Found"));
    expect(msg).toMatch(/URL/i);
    expect(msg).not.toMatch(/token/i);
  });

  it("reports a 5xx as the server's problem", () => {
    expect(describePingFailure(http(503, "Service Unavailable"))).toMatch(/server error \(503\)/);
  });

  it("falls back to the raw status for any other HTTP code", () => {
    expect(describePingFailure(http(418, "I'm a teapot"))).toBe("Kimai answered 418 I'm a teapot.");
  });

  it("digs the DNS failure out of fetch's cause chain", () => {
    // Node's fetch reports every transport failure as `TypeError: fetch failed` and puts the
    // real one in `cause`; reading only the top level would say nothing actionable.
    const cause = Object.assign(new Error("getaddrinfo ENOTFOUND kimai.example.com"), { code: "ENOTFOUND" });
    const err = Object.assign(new TypeError("fetch failed"), { cause });
    expect(describePingFailure(err)).toMatch(/DNS/);
  });

  it("distinguishes a refused connection from DNS", () => {
    const err = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }) });
    expect(describePingFailure(err)).toMatch(/refused/i);
  });

  it("names an untrusted certificate as a TLS problem", () => {
    const err = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("self signed certificate"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" }),
    });
    expect(describePingFailure(err)).toMatch(/TLS certificate/);
  });

  it("names an expired certificate distinctly from an untrusted one", () => {
    const expired = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code: "CERT_HAS_EXPIRED" }) });
    expect(describePingFailure(expired)).toMatch(/expired/);
  });

  it("survives a self-referential cause chain", () => {
    const err: Error & { cause?: unknown } = new Error("loop");
    err.cause = err;
    expect(describePingFailure(err)).toBe("Connection failed: loop");
  });

  it("says something usable for a non-Error throw", () => {
    expect(describePingFailure("nope")).toBe("Connection failed for an unknown reason.");
  });

  it("never echoes anything token-shaped — it only ever sees a status, a code, or a message", () => {
    // Regression guard for the one rule this function must not break.
    const err = new KimaiHttpError(401, "Unauthorized", "/api/version", '{"message":"Invalid credentials"}');
    expect(describePingFailure(err)).not.toContain("Invalid credentials");
  });
});

describe("currentKeyTitle", () => {
  const fields: DisplayFields = { customer: true, project: false, activity: false, elapsed: false };
  const opts = { fields, nowMs: new Date("2026-08-14T10:00:00").getTime(), idleText: "—" };
  const state = {
    id: 5,
    begin: "2026-08-14T09:00:00",
    customerName: "Creative People",
    projectName: "Loxo",
    activityName: "Dev",
    projectId: 2,
    activityId: 9,
  };

  it("reports a poll failure instead of claiming the timer is idle", () => {
    // The whole point of the split: `state: null` alone cannot tell these two apart.
    expect(currentKeyTitle({ state: null, error: new Error("401") }, opts)).toBe(OFFLINE_TITLE);
    expect(currentKeyTitle({ state: null, error: null }, opts)).toBe("—");
  });

  it("prefers the error even if a stale state is still attached", () => {
    expect(currentKeyTitle({ state, error: new Error("down") }, opts)).toBe(OFFLINE_TITLE);
  });

  it("renders the running timer when the poll succeeded", () => {
    expect(currentKeyTitle({ state, error: null }, opts)).toBe("Creative People");
  });

  it("renders idle text before the first tick has landed", () => {
    expect(currentKeyTitle(undefined, opts)).toBe("—");
  });

  it("uses the key's configured idle text", () => {
    expect(currentKeyTitle({ state: null, error: null }, { ...opts, idleText: "Idle" })).toBe("Idle");
  });

  // These three exercise `charsPerLine` through `currentKeyTitle` itself — every other
  // wrapping test in this file calls `formatDisplay` directly, which leaves the plugin's
  // sole production entry point (src/actions/current.ts) covered only in its unwrapped mode.
  describe("with a width configured", () => {
    const wrapFields: DisplayFields = { customer: true, project: false, activity: false, elapsed: true };
    const wrapOpts = { fields: wrapFields, nowMs: opts.nowMs, idleText: "—", charsPerLine: 8 };

    it("wraps and caps the running timer's title, with elapsed last", () => {
      expect(currentKeyTitle({ state, error: null }, wrapOpts)).toBe("Creative\nPeople\n1:00");
    });

    it("still returns OFFLINE_TITLE, unwrapped, when the poll failed", () => {
      expect(currentKeyTitle({ state: null, error: new Error("down") }, wrapOpts)).toBe(OFFLINE_TITLE);
      expect(currentKeyTitle({ state, error: new Error("down") }, wrapOpts)).toBe(OFFLINE_TITLE);
    });

    it("still returns the idle text when nothing is running", () => {
      expect(currentKeyTitle({ state: null, error: null }, { ...wrapOpts, idleText: "Idle" })).toBe("Idle");
    });
  });
});
