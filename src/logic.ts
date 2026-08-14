import { KimaiHttpError } from "./kimai/client";
import type { ActiveTimerState, KimaiActivity, KimaiProject } from "./kimai/types";
import { elapsedHHMM } from "./state/poller";

// R10: "noop" stays in the union even though decideToggle never returns it today —
// it's named in the design spec's three-way return. Not removed, and no case
// invented to produce it.
export type ToggleDecision = "start" | "stop" | "noop";

export function decideToggle(active: ActiveTimerState | null, cfg: { projectId: number; activityId: number }): ToggleDecision {
  if (active && active.projectId === cfg.projectId && active.activityId === cfg.activityId) return "stop";
  return "start";
}

export interface DisplayFields { customer: boolean; project: boolean; activity: boolean; elapsed: boolean; }

/** Default field selection when a Current key has never been configured (spec §7.3). */
const DEFAULT_DISPLAY_FIELDS: DisplayFields = { customer: true, project: false, activity: false, elapsed: true };

/**
 * Normalizes the stored `fields` setting for a Current key into a {@link DisplayFields}.
 *
 * R7: the Property Inspector's `sdpi-checkbox-list` (Task 12) stores the selected fields as
 * a string ARRAY (e.g. `["customer","elapsed"]`), not the `DisplayFields` object
 * {@link formatDisplay} expects — so this is the one place that reconciles the two shapes.
 * Tolerant of unknown keys/entries in either shape, and of `undefined`/`null` (never
 * configured), which falls back to {@link DEFAULT_DISPLAY_FIELDS}.
 */
export function toDisplayFields(stored: string[] | DisplayFields | undefined | null): DisplayFields {
  if (stored == null) return { ...DEFAULT_DISPLAY_FIELDS };

  if (Array.isArray(stored)) {
    const selected = new Set(stored);
    return {
      customer: selected.has("customer"),
      project: selected.has("project"),
      activity: selected.has("activity"),
      elapsed: selected.has("elapsed"),
    };
  }

  return {
    customer: Boolean(stored.customer),
    project: Boolean(stored.project),
    activity: Boolean(stored.activity),
    elapsed: Boolean(stored.elapsed),
  };
}

/**
 * Narrowest width {@link wrapToWidth} will ever wrap at.
 *
 * Not a taste call — it is what guarantees termination. At width 0 or below, the hard-break
 * loop would slice zero characters off an over-long word forever and freeze the plugin
 * process, so every width lands at 1 or more before any loop sees it.
 */
const MIN_WRAP_WIDTH = 1;

/**
 * Breaks `text` into lines of at most `width` characters, at spaces where it can.
 *
 * Stream Deck honours `\n` in a key title but does NOT word-wrap: a line too long for the key
 * is clipped horizontally, showing only its middle — which is how the customer
 * `Internal - Alpha Omega Team` rendered as `- Alpha Ome` on a real device. Nothing in the
 * plugin can measure text (the glyph width depends on the title font size the user chose in
 * Stream Deck's own settings), so the width is a character budget the user tunes, not a
 * measurement — see {@link toCharsPerLine}.
 *
 * A word longer than `width` is hard-broken rather than left to overflow: it is precisely the
 * unbreakable single word that the clipping bug makes invisible. Runs of whitespace collapse,
 * so the result never contains an empty line and empty input yields `[]` — which keeps the
 * `.filter(Boolean)` in {@link formatDisplay} behaving as it did before wrapping existed.
 *
 * `width` is defensive about its input because it originates in a text field: `NaN`, `0` and
 * negatives clamp to {@link MIN_WRAP_WIDTH}, fractions floor, and an infinite width simply
 * means "never wrap". Every one of those terminates.
 */
export function wrapToWidth(text: string, width: number): string[] {
  const w = Number.isNaN(width) || width < MIN_WRAP_WIDTH ? MIN_WRAP_WIDTH : Math.floor(width);

  const lines: string[] = [];
  let current = "";

  // `split` on a whitespace run, then skipping empties, is what collapses runs and drops
  // leading/trailing whitespace in one pass.
  for (const word of String(text ?? "").split(/\s+/)) {
    if (!word) continue;

    let rest = word;
    while (rest.length > w) {
      // The line in progress can never fit any part of an over-long word, so flush it first.
      if (current) {
        lines.push(current);
        current = "";
      }
      lines.push(rest.slice(0, w));
      rest = rest.slice(w);
    }
    if (!rest) continue;

    if (!current) current = rest;
    else if (current.length + 1 + rest.length <= w) current += ` ${rest}`;
    else {
      lines.push(current);
      current = rest;
    }
  }

  if (current) lines.push(current);
  return lines;
}

/**
 * Most lines a key title may occupy.
 *
 * A 72x72 key fits roughly four lines at the default title font size, and a wrapped customer
 * name can easily produce more than that on its own. Overflow lines are not merely invisible:
 * they push the elapsed value — the one thing on the key that changes every tick, and the
 * reason the key exists — off the bottom. Four is the honest capacity, so four is the cap.
 */
export const MAX_TITLE_LINES = 4;

/** U+2026 HORIZONTAL ELLIPSIS, marking a title the cap cut short. */
const ELLIPSIS = "…";

/**
 * Marks the last line of a truncated title, keeping it inside `width`.
 *
 * Appending to a line that is already full would put the title one character over the budget
 * the user set — the exact overflow this whole change exists to prevent — so a full line
 * gives up its last character to the ellipsis instead.
 */
function markTruncated(lines: string[], width: number | undefined): string[] {
  if (lines.length === 0) return lines;

  const marked = [...lines];
  const last = marked[marked.length - 1]!;
  const w = width ?? Number.POSITIVE_INFINITY;
  marked[marked.length - 1] =
    last.length + ELLIPSIS.length <= w ? last + ELLIPSIS : last.slice(0, Math.max(0, w - ELLIPSIS.length)).trimEnd() + ELLIPSIS;
  return marked;
}

/** Everything a Current key's title depends on besides the timer itself. */
export interface DisplayOptions {
  fields: DisplayFields;
  nowMs: number;
  idleText: string;
  /**
   * Character budget per line. Omitted means "do not wrap" — the pre-wrapping behaviour,
   * kept so this stays a pure formatter with no opinion of its own about key geometry. The
   * action always supplies a width, via {@link toCharsPerLine}, which is where the default
   * lives (the same division of labour as `pollIntervalMs` and its callers).
   */
  charsPerLine?: number;
}

export function formatDisplay(state: ActiveTimerState | null, opts: DisplayOptions): string {
  if (!state) return opts.idleText;

  const wrap = (value: string): string[] => {
    if (!value) return [];
    return opts.charsPerLine === undefined ? [value] : wrapToWidth(value, opts.charsPerLine);
  };

  // Only the three NAME fields wrap. Elapsed is `H:MM` — never wider than a few characters,
  // and breaking it across lines would make the most time-sensitive value on the key harder
  // to read, not easier.
  const nameLines: string[] = [];
  if (opts.fields.customer) nameLines.push(...wrap(state.customerName));
  if (opts.fields.project) nameLines.push(...wrap(state.projectName));
  if (opts.fields.activity) nameLines.push(...wrap(state.activityName));

  const elapsed = opts.fields.elapsed ? elapsedHHMM(state.begin, opts.nowMs) : null;

  // Elapsed is reserved a line before the names get to spend the budget, so a long customer
  // name can never evict the ticking value.
  const budget = Math.max(0, MAX_TITLE_LINES - (elapsed ? 1 : 0));
  const kept = nameLines.length > budget ? markTruncated(nameLines.slice(0, budget), opts.charsPerLine) : nameLines;

  const lines = elapsed ? [...kept, elapsed] : kept;
  return lines.filter(Boolean).join("\n") || opts.idleText;
}

/**
 * Title a Current key shows while polling is failing (spec §11).
 *
 * `⚠` is U+26A0 WARNING SIGN — a font glyph, not an image, so it is at the mercy of whatever
 * Stream Deck renders key titles with. QA 7.7 checks it is not a tofu box on a real device.
 */
export const OFFLINE_TITLE = "⚠\nOffline";

/**
 * The title for a Current key, given the last thing the poller said and the key's settings.
 *
 * This is the plugin's ONLY user-visible error surface, and it is where three states —
 * failing, idle, running — collapse into two nullable values, so it lives here where it can
 * be tested rather than inside the action class where it cannot. `state === null` is
 * ambiguous on its own ("nothing is running" OR "the poll failed"); the recorded `error`
 * disambiguates it. `showAlert` was considered for the failure case and rejected: it is a
 * transient overlay that clears itself, so it would not stay visible across a multi-tick
 * outage the way a wrong "no timer running" reading would keep misleading the user.
 *
 * `latest === undefined` means no tick has landed yet — a key that has only just appeared —
 * and renders as idle, which is what it looked like before this function existed.
 */
export function currentKeyTitle(
  latest: { state: ActiveTimerState | null; error: Error | null } | undefined,
  opts: DisplayOptions,
): string {
  if (latest?.error) return OFFLINE_TITLE;
  return formatDisplay(latest?.state ?? null, opts);
}

/**
 * Coerces a Kimai entity id that arrived from the Property Inspector.
 *
 * R3: `sdpi-select` hands its value back as a STRING (`"7"`), so an id read straight out of
 * per-action settings is a string even though `KimaiClient.start` and
 * {@link ActiveTimerState} both use numbers. Left uncoerced it would be POSTed as a string
 * and — worse — every `state.projectId === settings.projectId` comparison would be a
 * silent `number === string` false, so a Toggle key could never recognise its own running
 * timer. Returns `null` for anything that is not a usable id (never configured, cleared to
 * `""`, or non-numeric), which callers treat as "this key is not configured".
 */
export function toId(raw: unknown): number | null {
  if (raw == null || (typeof raw === "string" && raw.trim() === "")) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Characters per line assumed when a Current key has not set one.
 *
 * Seven is what a 72x72 key fits at Stream Deck's DEFAULT title font size, measured on real
 * hardware in v0.1.2: at 11 the line ran off the key entirely, at 8 it exactly spanned the key
 * with no margin left, so 7 is the first width with visible breathing room. It is still a
 * starting point, not a truth: a user who shrinks the title font fits more, which is the entire
 * reason the value is a setting.
 */
export const DEFAULT_CHARS_PER_LINE = 7;

/** Below this a line holds no readable word fragment, only noise. */
export const MIN_CHARS_PER_LINE = 4;

/** Above this the "wrapping" never fires — no key is that wide at any usable font size. */
export const MAX_CHARS_PER_LINE = 40;

/**
 * Coerces the Current key's `charsPerLine` setting, as the Property Inspector stores it.
 *
 * R3 again, in the shape {@link toId} and `pollIntervalMs` already use: `sdpi-textfield` hands
 * its value back as a STRING, and an untouched or cleared field comes back as `""` (or
 * `null`) rather than `undefined`. Left uncoerced, `""` would reach {@link wrapToWidth} as a
 * width of `Number("") === 0` and wrap every name one character per line. Anything unusable —
 * never configured, cleared, or non-numeric — falls back to {@link DEFAULT_CHARS_PER_LINE};
 * anything usable is clamped, because a width of 1 would be unreadable and 500 would silently
 * disable wrapping altogether.
 */
export function toCharsPerLine(raw: unknown): number {
  if (raw == null || (typeof raw === "string" && raw.trim() === "")) return DEFAULT_CHARS_PER_LINE;
  const n = Number(raw);
  if (Number.isNaN(n)) return DEFAULT_CHARS_PER_LINE;
  return Math.min(MAX_CHARS_PER_LINE, Math.max(MIN_CHARS_PER_LINE, Math.round(n)));
}

/**
 * Per-action settings shared by the Start and Toggle keys, as the Property Inspector stores them.
 *
 * Declared as a type alias, not an `interface`: `SingletonAction<T extends JsonObject>`
 * requires an implicit index signature, which TypeScript grants object type aliases but
 * withholds from interfaces (they stay open to declaration merging). The same constraint is
 * why `DisplayFields` needs a cast at its use site in `current.ts`.
 */
export type TimerKeySettings = {
  /** Number in the type, string in practice — see {@link toId}. */
  projectId?: number | string;
  /** Number in the type, string in practice — see {@link toId}. */
  activityId?: number | string;
  description?: string;
  tags?: string;
  /** Boolean in the type; a Property Inspector checkbox may serialize it as a string. */
  stopRunningFirst?: boolean | string;
};

/** A Start/Toggle key's settings after coercion — every id is a real number. */
export interface TimerKeyConfig {
  projectId: number;
  activityId: number;
  description?: string;
  tags?: string;
  /** Spec §9: defaults to ON. */
  stopRunningFirst: boolean;
}

/**
 * Normalizes a Start/Toggle key's stored settings, or `null` when the key is not configured.
 *
 * This is the single boundary where R3's coercion happens: callers use the returned
 * {@link TimerKeyConfig} for the start payload, the {@link decideToggle} config, AND the
 * running-timer comparison that drives the Toggle icon, so those three can never disagree.
 */
export function toTimerKeyConfig(settings: TimerKeySettings | undefined): TimerKeyConfig | null {
  const projectId = toId(settings?.projectId);
  const activityId = toId(settings?.activityId);
  if (projectId === null || activityId === null) return null;

  return {
    projectId,
    activityId,
    // Empty strings are what a cleared text field stores; send the fields omitted instead.
    description: settings?.description || undefined,
    tags: settings?.tags || undefined,
    // Spec §9: default ON, so only an explicit opt-out turns it off. `"false"` is covered
    // because the Property Inspector may hand a checkbox back as a string, and the truthy
    // string `"false"` would otherwise read as ON — the exact inverse of the user's choice.
    stopRunningFirst: settings?.stopRunningFirst !== false && settings?.stopRunningFirst !== "false",
  };
}

/**
 * One option in a Property Inspector datasource response (Task 12's `sdpi-select`).
 *
 * A type alias rather than an `interface` so it is assignable to the SDK's `JsonValue` when
 * sent over the property-inspector channel — see {@link TimerKeySettings}.
 */
export type DatasourceItem = {
  label: string;
  value: number;
};

/**
 * Maps Kimai projects onto Property Inspector select options.
 *
 * A Kimai instance can carry the same project name under several customers, so the label is
 * qualified with the customer when there is one.
 */
export function toProjectItems(projects: KimaiProject[]): DatasourceItem[] {
  return projects.map((p) => ({
    label: p.customer?.name ? `${p.customer.name} — ${p.name}` : p.name,
    value: p.id,
  }));
}

/** Maps Kimai activities onto Property Inspector select options. */
export function toActivityItems(activities: KimaiActivity[]): DatasourceItem[] {
  return activities.map((a) => ({ label: a.name, value: a.id }));
}

/**
 * Collects the `code` of every error in a `cause` chain, outermost first.
 *
 * Node's `fetch` reports a transport failure as a generic `TypeError: fetch failed` and puts
 * the socket/TLS error — the one carrying `ENOTFOUND`, `ECONNREFUSED`, `CERT_HAS_EXPIRED` —
 * underneath it in `cause`. Reading only the top-level error would collapse DNS, refusal and
 * every certificate problem into one useless "fetch failed", which is precisely the
 * distinction spec §11 asks Test Connection to make. The walk is depth-bounded so a
 * self-referential `cause` cannot spin.
 */
function causeCodes(err: unknown, depth = 5): string[] {
  const codes: string[] = [];
  let current: unknown = err;
  for (let i = 0; i < depth && current instanceof Error; i++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") codes.push(code);
    current = (current as { cause?: unknown }).cause;
  }
  return codes;
}

/**
 * Turns a failed {@link KimaiClient.ping} into the sentence the Property Inspector shows.
 *
 * Spec §11: "PI Test Connection reports the specific error (401, DNS, TLS, etc.)". Every
 * branch names a cause the user can act on, because "connection failed" sends people to the
 * wrong fix — a rejected token and an unresolvable hostname look identical otherwise.
 *
 * Nothing here can leak the API token: the token is only ever a request header, so it appears
 * in neither the HTTP status, Kimai's response body, nor a socket error code. The base URL is
 * omitted too — the panel already shows it in the field above.
 */
export function describePingFailure(err: unknown): string {
  if (err instanceof KimaiHttpError) {
    if (err.status === 401) return "Kimai rejected the API token (401). Check it, or create a new one in your Kimai user profile.";
    if (err.status === 403) return "The token is valid but not allowed to use the API (403). Ask your Kimai admin about API access for your role.";
    if (err.status === 404) return "Reached the server, but it has no Kimai API at that address (404). Check the URL — it should be the site root, with no path.";
    if (err.status >= 500) return `Kimai answered with a server error (${err.status}). The instance is up but unwell; try again, then check its logs.`;
    return `Kimai answered ${err.status} ${err.statusText}.`;
  }

  const codes = causeCodes(err);
  const has = (...wanted: string[]): boolean => codes.some((c) => wanted.includes(c));

  if (has("ENOTFOUND", "EAI_AGAIN")) return "Could not resolve that host name (DNS). Check the URL for a typo, and that you can reach the host from this machine.";
  if (has("ECONNREFUSED")) return "The host is reachable but refused the connection. Check the port, and that Kimai is running.";
  if (has("ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "ECONNRESET")) return "The connection timed out. A firewall or VPN may be in the way, or the host may be down.";
  if (has("CERT_HAS_EXPIRED")) return "The server's TLS certificate has expired.";
  if (has("DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE")) {
    return "The server's TLS certificate is not trusted (self-signed or an incomplete chain). Install the CA on this machine, or use a certificate it already trusts.";
  }
  if (has("ERR_TLS_CERT_ALTNAME_INVALID")) return "The server's TLS certificate is for a different host name than the URL you entered.";
  if (codes.some((c) => c.startsWith("ERR_TLS") || c.startsWith("ERR_SSL"))) return "TLS handshake failed. The server's HTTPS setup is rejecting this connection.";
  if (has("ERR_INVALID_URL")) return "That is not a valid URL.";

  // Unrecognised: better a raw message than a shrug. Errors reaching here come from `fetch`
  // or JSON parsing, neither of which has ever seen the token.
  return err instanceof Error ? `Connection failed: ${err.message}` : "Connection failed for an unknown reason.";
}

/**
 * Formats a `Date` as an HTML5 local datetime (`YYYY-MM-DDTHH:mm:ss`).
 *
 * Kimai reads a timesheet `begin` without a zone marker as the user's local wall-clock time.
 * `Date.prototype.toISOString()` must NOT be used here: it emits UTC with a `Z`, which Kimai
 * would then re-read as local, shifting every started timer by the machine's UTC offset.
 */
export function localIsoDateTime(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
