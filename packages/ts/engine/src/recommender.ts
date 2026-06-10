/**
 * Warm copy for a generated day. The block structure now comes from the
 * recurring schedule (schedule.ts); this just holds the greeting. Weather is
 * surfaced separately (in the right tense), so it's intentionally not here.
 */
import type { OnboardingProfile } from "@pendi/types";

/** A warm one-line greeting referencing the person by name. */
export function buildIntro(profile: OnboardingProfile): string {
  const first = profile.name.split(/\s+/)[0] || profile.name;
  return `Here's a day shaped around your energy, ${first}. Take what helps and leave the rest.`;
}
