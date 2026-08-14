import type { ActiveTimerState } from "./kimai/types";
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
