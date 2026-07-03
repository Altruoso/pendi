import { buildBaseSchedule, todayInTz } from "@pendi/engine";
import type { OnboardingProfile } from "@pendi/types";
import type { ToolCtx } from "./types";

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
): Promise<OnboardingProfile> {
  const saved = (await ctx.profiles.save(ctx.userId, profile)) ?? profile;
  await ctx.plans.appendVersion(ctx.userId, {
    blocks: buildBaseSchedule(saved),
    validFrom: todayInTz(),
    priority: 0,
    source: "profile",
  });
  return saved;
}

/** Fresh read-modify-write base — never trust the turn-start snapshot. */
export async function freshProfile(ctx: ToolCtx): Promise<OnboardingProfile> {
  return (await ctx.profiles.get(ctx.userId)) ?? ctx.profile;
}

/** Case-insensitive label match — the Life page's entities key on labels. */
export const sameLabel = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();
