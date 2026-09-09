import { buildBaseSchedule } from "@pendi/engine";
import type { ChatCard, OnboardingProfile } from "@pendi/types";
import type { ToolCtx, ToolOutcome } from "./types";
import { localDay } from "../clock.js";

/**
 * The Life page's profile-embedded entities (commitments, practices,
 * amenities) live on OnboardingProfile; the manual `POST /profile` upsert
 * appends a fresh base ScheduleVersion after every save so edits reach the
 * standing timeline (docs/SCHEDULING.md). The tool door must do the same —
 * a bare profiles.save leaves yesterday's base schedule standing and the
 * change invisible until some other rebuild.
 */
export async function saveProfileAndRebuild(
  ctx: ToolCtx,
  profile: OnboardingProfile,
): Promise<{ profile: OnboardingProfile; day: string }> {
  const saved = (await ctx.profiles.save(ctx.userId, profile)) ?? profile;
  // The caller reports this same day as the one whose plan changed. Reading it
  // again after the writes below would be a second clock, free to land on the
  // far side of midnight from the version it is naming.
  const day = localDay(ctx);
  await ctx.plans.appendVersion(ctx.userId, {
    blocks: buildBaseSchedule(saved),
    validFrom: day,
    priority: 0,
    source: "profile",
  });
  return { profile: saved, day };
}

/** Fresh read-modify-write base — never trust the turn-start snapshot. */
export async function freshProfile(ctx: ToolCtx): Promise<OnboardingProfile> {
  return (await ctx.profiles.get(ctx.userId)) ?? ctx.profile;
}

/** Case-insensitive label match — the Life page's entities key on labels. */
export const sameLabel = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The Life-anchor ask-first contract: creating an anchor with required fields
 * missing returns this instead of defaulting or failing opaquely. The model is
 * told to relay it as ONE warm batched question (required first, optional as a
 * light tail) and to create only once the required fields are answered. This
 * enforces the contract even when a forced tool_choice retry fires: the forced
 * call lands here and asks instead of mutating.
 */
export function needsFields(
  entity: string,
  label: string,
  required: string[],
  optional: string[],
): ToolOutcome {
  return {
    result: {
      ok: false,
      status: "needs_fields",
      entity,
      label,
      missing: { required, optional },
      note:
        "Ask the user for the required fields (offer the optional ones too) " +
        "in ONE warm message. Create once the required fields are answered. " +
        "Only fill defaults when the user explicitly says to (then pass " +
        "useDefaults:true).",
    },
    summary: `Needs a few details for "${label}"`,
  };
}

/**
 * The pre-commit confirmation contract, shared by every mutating tool. Called
 * when a change has NOT been confirmed: nothing is written, and the filled-out
 * `preview` card is handed back so the user can review + Confirm / Edit /
 * Cancel. Each preview card has its OWN Confirm button that the app commits
 * on its own (a single tool, confirm:true) — the model never sees or handles a
 * button click, so it must NOT re-commit a whole batch of previews at once.
 * `summary` reads as a question ("Add a walk at 15:00?") so the chip alone is
 * legible too.
 */
export function needsConfirmation(
  card: ChatCard,
  summary: string,
): ToolOutcome {
  return {
    result: {
      ok: false,
      status: "needs_confirmation",
      note:
        "PREVIEW only — nothing was saved. Add one warm line asking the user " +
        "to confirm. Each previewed item has its OWN Confirm button that " +
        "commits just that one, so if you previewed several, DON'T commit them " +
        "together. When the user confirms in WORDS, re-call this same tool with " +
        "confirm:true for ONLY the item(s) they named; a bare 'yes' while " +
        "several previews are pending means the most recent one (ask which if " +
        'unclear). If the user handed you an override ("just do it", "I\'m in a ' +
        'hurry", or asked you to stop confirming this session), pass ' +
        "confirm:true directly — except removals, which always confirm.",
    },
    summary,
    card,
  };
}
