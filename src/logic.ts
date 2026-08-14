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
