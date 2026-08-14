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

export function formatDisplay(
  state: ActiveTimerState | null,
  opts: { fields: DisplayFields; nowMs: number; idleText: string },
): string {
  if (!state) return opts.idleText;
  const lines: string[] = [];
  if (opts.fields.customer) lines.push(state.customerName);
  if (opts.fields.project) lines.push(state.projectName);
  if (opts.fields.activity) lines.push(state.activityName);
  if (opts.fields.elapsed) lines.push(elapsedHHMM(state.begin, opts.nowMs));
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
  opts: { fields: DisplayFields; nowMs: number; idleText: string },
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
