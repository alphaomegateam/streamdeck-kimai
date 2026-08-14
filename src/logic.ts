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
