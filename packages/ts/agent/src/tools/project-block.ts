import { defaultPairTiming, projectRefOfUid } from "@pendi/engine";
import type {
  Commitment,
  ProjectCommitmentPairing,
  ProjectPairTiming,
} from "@pendi/types";
import { freshProfile } from "./life-profile";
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

// ── Commitment pairing (docs/PROJECTS.md) ────────────────────────────────────

/** A pairing resolved against a commitment the user really has, carrying the
 *  timing that will actually apply (the engine's default for that commitment's
 *  type when the user hasn't picked one). */
export interface ResolvedPairing {
  commitment: Commitment;
  timing: ProjectPairTiming;
}

/** Resolve a pairing's id to the user's own commitment. Reads the LIVE profile,
 *  so a commitment created earlier in the same turn resolves; undefined when the
 *  id names nothing, which the caller treats as "ask which one" for a fresh
 *  pairing and as unpaired for a stored one (a deleted commitment degrades a
 *  project rather than breaking it, exactly as the engine does). */
export async function resolvePairing(
  ctx: ToolCtx,
  pairing: ProjectCommitmentPairing,
): Promise<ResolvedPairing | undefined> {
  const profile = await freshProfile(ctx);
  const commitment = profile.commitments.find((c) => c.id === pairing.id);
  if (!commitment) return undefined;
  return {
    commitment,
    // The model only picks WHICH commitment; the timing default, and every
    // minute that follows from it, stay the engine's call.
    timing: pairing.timing ?? defaultPairTiming(commitment.type),
  };
}

/** The pairing as a card row reads it: the commitment the user named, plus
 *  where its sessions land. */
export function pairingLabel(
  resolved: ResolvedPairing | undefined,
): string | undefined {
  if (!resolved) return undefined;
  const where = resolved.timing === "during" ? "during its hours" : "around it";
  return `${resolved.commitment.label} (${where})`;
}
