// How a person's Pendi LOOKS, as a thing a server can read.
//
// Until now appearance was purely a client fact: `pendi_prefs` in localStorage,
// applied to `<html>` as data-attributes by `prefs.svelte.ts`. That was fine
// while the only thing that ever drew Pendi was the browser the preference
// lived in. It stops being fine the moment something ELSE draws Pendi for the
// same person — a card image rendered in the API, an email, a share picture —
// because those run where localStorage does not exist.
//
// **The boundary of this record is exactly the `<html>` attribute set, and that
// is the whole design.** app.css keys off four attributes and only four:
// `data-theme`, `data-accent`, `data-style`, `data-app-font`. Give this record
// those four and a renderer can reproduce any surface the app can draw. Give it
// a fifth thing and it stops being "what the app looks like" and starts being a
// second, competing copy of {@link https://github.com/ Prefs} — which is the
// failure to avoid, because the client store owns a dozen preferences that have
// nothing to do with drawing (voice bitrate, clock format, nudge opt-outs) and
// no server will ever need them.
//
// Three prefs are therefore deliberately EXCLUDED even though they are visual:
//
//  - `bionic` bolds the leading fixation of each word in PROSE. A card carries
//    labels and numbers, not paragraphs; bolding half of "5 days" is noise.
//  - `background` points at the user's own media library. Baking someone's
//    wallpaper into a picture they are about to post to a channel publishes a
//    private image nobody asked to publish, and multiplies the byte size of
//    every card for a decoration nothing reads.
//  - `density` (DESIGN.md's sketch) does not exist in the store yet. It goes
//    here when it does, as a new field, not as a reason to widen the rule now.
//
// See docs/CARD_IMAGES.md for how a renderer consumes this, and DESIGN.md
// §Persistence — this record is the "backend prefs field" that section says
// cross-device sync is waiting on.

import { z } from "zod";

/**
 * The themes that name an actual palette, in app.css's own order.
 *
 * `system` is NOT here on purpose — see {@link AppearanceTheme}. Everything a
 * renderer resolves colours against is one of these seven, so the type that
 * describes "a palette I can look up" is separate from the type that describes
 * "what the person chose".
 */
export const CONCRETE_APPEARANCE_THEMES = [
  "dawn",
  "dusk",
  "light",
  "dark",
  "contrast",
  "sand",
  "umber",
] as const;
export const ConcreteAppearanceTheme = z.enum(CONCRETE_APPEARANCE_THEMES);
export type ConcreteAppearanceTheme = z.infer<typeof ConcreteAppearanceTheme>;

/**
 * What the person actually picked, which may be "whatever my OS is doing".
 *
 * Derived from {@link CONCRETE_APPEARANCE_THEMES} rather than written out
 * again, so a new theme is one edit and the two lists cannot drift into
 * disagreeing about what a theme is.
 */
export const AppearanceTheme = z.enum([
  ...CONCRETE_APPEARANCE_THEMES,
  "system",
]);
export type AppearanceTheme = z.infer<typeof AppearanceTheme>;

/**
 * The themes that carry the `dark` class on `<html>`, and therefore the ones
 * whose accent tokens take the dark-family lift in app.css.
 *
 * This is a FACT ABOUT app.css, not a preference, and it is load-bearing twice:
 * it decides which `--primary` a card resolves, and it decides whether a
 * caller should letterbox the picture on a light or a dark chrome. The
 * generated token table's test asserts this list against the stylesheet, so it
 * cannot quietly fall out of date when a theme is added.
 */
export const DARK_APPEARANCE_THEMES: readonly ConcreteAppearanceTheme[] = [
  "dusk",
  "dark",
  "umber",
];

/** Whether a resolved theme sits in the dark family. */
export function isDarkAppearanceTheme(theme: ConcreteAppearanceTheme): boolean {
  return DARK_APPEARANCE_THEMES.includes(theme);
}

/** `data-accent` — the one axis that is purely chromatic. */
export const AppearanceAccent = z.enum([
  "clementine",
  "sage",
  "terracotta",
  "sky",
  "lavender",
  "honey",
  "slate",
]);
export type AppearanceAccent = z.infer<typeof AppearanceAccent>;

/** `data-style` — edge and elevation language; colourless by construction, so
 *  it composes with every theme and every accent. */
export const AppearanceStyle = z.enum(["default", "neobrutalist"]);
export type AppearanceStyle = z.infer<typeof AppearanceStyle>;

/**
 * `data-app-font` — the app-wide typeface.
 *
 * `atkinson` and `opendyslexic` are ACCESSIBILITY choices, and that is why this
 * axis is in the record at all: a person who set OpenDyslexic and receives a
 * picture set in Inter has been overruled on the one axis where being overruled
 * actually costs them something. A renderer that cannot honour a value falls
 * back to `default` rather than substituting a different opinion — `apple` is
 * the built-in case, since SF Pro is a licensed system face that exists on the
 * reader's device and not on a server.
 */
export const AppearanceFont = z.enum([
  "default",
  "atkinson",
  "opendyslexic",
  "apple",
  "grotesk",
]);
export type AppearanceFont = z.infer<typeof AppearanceFont>;

/**
 * A person's appearance, as stored server-side.
 *
 * A NEW entity in its own record, so `.default()` is correct here (the
 * additive-by-default rule in AI.md constrains new fields on EXISTING entities;
 * this is neither). Every field defaults to what a first-run browser shows,
 * which makes a completely absent record and a freshly written one describe the
 * same picture.
 *
 * **Why its own record rather than a field on `OnboardingProfile`.** The
 * profile row is read on nearly every request and is handed to the model as
 * chat context; it describes a PERSON — their hours, their obligations, their
 * body. Chrome is not part of that description, and adding it would tax every
 * read forever and put "theme: dusk" in front of an LLM that has no use for it.
 * The house already has the pattern for this exact shape of thing:
 * `notification_prefs` is a small, separately-keyed record for preferences that
 * belong to a settings screen rather than to the person. This follows it, down
 * to the `type::record('appearance_prefs', $uid)` key and the patch-request
 * shape below.
 */
export const AppearancePrefs = z.object({
  /** What the person chose — may be `system`. */
  theme: AppearanceTheme.default("dawn"),
  /**
   * The concrete palette `theme` was showing on the device that last synced.
   *
   * A DERIVED MIRROR, in the same sense as `OnboardingProfile.age` mirrors
   * `dob`: it holds no choice of its own and is always recomputable on the
   * client, which is the only place that can compute it. `system` means "ask
   * the OS", and a server has no OS to ask — so without this field every
   * person on the default `system` setting would be drawn in Dawn regardless of
   * the dark mode they are actually looking at, which is the single most
   * visible way a card can look wrong.
   *
   * Optional because a record written before this field existed, or by a client
   * that only knows the choice, is still valid; absent means
   * {@link resolveConcreteTheme} falls back to the documented default.
   */
  resolvedTheme: ConcreteAppearanceTheme.optional(),
  accent: AppearanceAccent.default("clementine"),
  style: AppearanceStyle.default("default"),
  appFont: AppearanceFont.default("default"),
});
export type AppearancePrefs = z.infer<typeof AppearancePrefs>;

/**
 * What every renderer draws when a person has never synced an appearance.
 *
 * Dawn + Clementine, which is app.css's `:root` — the palette a first paint
 * uses before any preference has been read. Note what this is NOT a claim
 * about: a browser with no stored prefs does not land here, it lands on
 * `defaults()` in `prefs.svelte.ts`, which picks **Dusk** on a dark OS. This is
 * the no-record fallback for a renderer that has nothing to go on, chosen
 * because it is the stylesheet's own base block, not because it is what any
 * particular browser shows.
 *
 * **Frozen.** It is handed out by reference on the unparseable-blob path in
 * {@link resolveAppearancePrefs}, so a caller that mutated what it got back
 * would silently change what every later failed parse returns, process-wide.
 */
export const DEFAULT_APPEARANCE: AppearancePrefs = Object.freeze(
  AppearancePrefs.parse({}),
);

/**
 * Change one axis and leave the rest alone.
 *
 * Not `AppearancePrefs.partial()`, for the same reason `UpdateNotificationPrefs`
 * is not: `.partial()` leaves each `.default()` firing, so a one-axis patch
 * parses back into a FULL record, and a write that layers what it is handed over
 * what is stored would answer for every other axis on the person's behalf. A
 * written value is indistinguishable from a chosen one, so that is unrepairable.
 *
 * Written out rather than derived from `AppearancePrefs.shape` the way
 * `UpdateNotificationPrefsRequest` is. That derivation works there because every
 * field of that shape is uniformly a `.default()`-wrapped boolean; here
 * `resolvedTheme` is already optional and has no default to peel, so the
 * mapped type would need a cast that TypeScript rightly refuses. The safety the
 * derivation buys — the two key sets can never diverge — is bought instead by
 * `appearance.test.ts`, which pins them equal.
 */
export const UpdateAppearancePrefsRequest = z.object({
  theme: AppearanceTheme.optional(),
  resolvedTheme: ConcreteAppearanceTheme.optional(),
  accent: AppearanceAccent.optional(),
  style: AppearanceStyle.optional(),
  appFont: AppearanceFont.optional(),
});
export type UpdateAppearancePrefsRequest = z.infer<
  typeof UpdateAppearancePrefsRequest
>;

/**
 * Parse a stored appearance blob. The only correct way to read one.
 *
 * Tolerates `null`/`undefined`/garbage by falling back to the defaults rather
 * than throwing: an unreadable preference must never be the reason a card fails
 * to render, because the card is still perfectly useful in Dawn.
 */
export function resolveAppearancePrefs(raw: unknown): AppearancePrefs {
  const parsed = AppearancePrefs.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_APPEARANCE;
}

/**
 * The palette a person is actually looking at, as far as we can know it.
 *
 * A concrete choice always wins over the mirror, so someone who explicitly
 * picked Light is drawn in Light even if their OS is dark and an older client
 * wrote a stale mirror.
 *
 * **An unmirrored `system` falls back to `light`, not to `dawn`**, and the
 * difference matters. On the client, `system` resolves to exactly two values —
 * `prefs.svelte.ts` maps it to `light` or `dark` and to nothing else. Answering
 * `dawn` would hand back a theme that this person's own browser will never show
 * them under the setting they chose, which is a worse answer than the wrong half
 * of the right pair. `light` is that half; a client that syncs
 * {@link AppearancePrefs.resolvedTheme} removes the guess entirely.
 *
 * {@link DEFAULT_APPEARANCE} is separate and still Dawn: that is the fallback
 * for having no record at all, where there is no `system` setting to honour.
 */
export function resolveConcreteTheme(
  prefs: AppearancePrefs,
): ConcreteAppearanceTheme {
  if (prefs.theme !== "system") return prefs.theme;
  return prefs.resolvedTheme ?? "light";
}
