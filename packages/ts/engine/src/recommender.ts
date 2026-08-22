/**
 * The generated day's greeting. Weather is surfaced separately, in the right
 * tense, so it deliberately does not appear here.
 */
import type { OnboardingProfile } from "@pendi/types";

export function buildIntro(profile: OnboardingProfile): string {
  const first = profile.name.split(/\s+/)[0] || profile.name;
  return `Here's a day shaped around your energy, ${first}. Take what helps and leave the rest.`;
}
