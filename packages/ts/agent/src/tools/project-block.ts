import { projectRefOfUid } from "@pendi/engine";
import type { ToolCtx } from "./types";

/**
 * Placed project sessions (uid `project-<projectId>-<stepId>`) are the ideal
 * timeline's hand on the day, so block tools that touch one talk BACK to the
 * project — the same two-way conventions the day timeline's gestures use
 * (docs/PROJECTS.md): a resize writes the date's per-day pin, a removal pins
 * the date to 0 (a rest day for the step).
 */

/** Resolve a placed project block's uid to its step. Record ids may contain
 *  dashes, so the uid is matched against the known project ids, never split.
 *  Null for non-project uids or when the project can't be found. */
export async function projectStepOfUid(
  ctx: ToolCtx,
  uid: string,
): Promise<{ projectId: string; stepId: string } | null> {
  if (!uid.startsWith("project-")) return null;
  const items = await ctx.projects.list(ctx.userId).catch(() => []);
  return projectRefOfUid(
    uid,
    items.map((li) => li.project.id),
  );
}

/** Merge ONE date's minute pin into the step's dayBudgets (the form's
 *  semantics: other dates keep their pins; 0 = a rest day). */
export async function pinProjectDay(
  ctx: ToolCtx,
  ref: { projectId: string; stepId: string },
  date: string,
  minutes: number,
): Promise<void> {
  const detail = await ctx.projects.detail(ctx.userId, ref.projectId);
  const step = detail.steps.find((s) => s.id === ref.stepId);
  if (!step) throw new Error("No such step");
  const next: Record<string, number> = { ...(step.dayBudgets ?? {}) };
  next[date] = Math.max(0, Math.min(1440, Math.round(minutes)));
  await ctx.projects.updateStep(ctx.userId, ref.projectId, ref.stepId, {
    dayBudgets: next,
  });
}
