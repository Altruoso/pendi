// How a person's Pendi LOOKS, as a thing a server can read — so a card image,
// an email or a share picture can draw the app where localStorage does not
// exist. docs/CARD_IMAGES.md is how a renderer consumes it; DESIGN.md
// §Persistence is the cross-device sync this record unblocks.
//
// **The boundary is exactly the `<html>` attribute set app.css keys off:
// `data-theme`, `data-accent`, `data-style`, `data-app-font`, and nothing
// else.** A fifth field stops this being "what the app looks like" and starts a
// second, competing copy of the client `Prefs` store, which owns a dozen
// preferences no server will ever need. `bionic` and `background` are therefore
// excluded despite being visual — the first is a prose treatment and a card
// carries labels, the second would bake someone's private wallpaper into a
// picture they are about to post.

import { z } from "zod";

/** The themes that name an actual palette, in app.css's own order. `system` is
 *  deliberately NOT here: "a palette I can look up" is a different type from
 *  "what the person chose" ({@link AppearanceTheme}). */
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

/** The themes that carry the `dark` class on `<html>`. **A fact about app.css,
 *  not a preference** — it decides which `--primary` a card resolves and whether
 *  a caller letterboxes on light or dark chrome. The generated token table's
 *  test asserts this list against the stylesheet. */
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
 * `data-app-font` — the app-wide typeface. `atkinson` and `opendyslexic` are
 * ACCESSIBILITY choices, which is why this axis is in the record at all.
 *
 * **A renderer that cannot honour a value falls back to `default`** rather than
 * substituting a different opinion. `apple` is the built-in case: SF Pro is a
 * licensed system face that exists on the reader's device and not on a server.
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
 * A person's appearance, as stored server-side under
 * `type::record('appearance_prefs', $uid)` — its own record rather than a field
 * on `OnboardingProfile`, which is read on nearly every request and handed to
 * the model as chat context. It follows `notification_prefs`, the house pattern
 * for preferences that belong to a settings screen rather than to the person.
 *
 * Every field defaults to what a first-run browser shows, so an absent record
 * and a freshly written one describe the same picture.
 */
export const AppearancePrefs = z.object({
  /** What the person chose — may be `system`. */
  theme: AppearanceTheme.default("dawn"),
  /** The concrete palette `theme` was showing on the device that last synced —
   *  a DERIVED MIRROR holding no choice of its own, recomputable only on the
   *  client. `system` means "ask the OS" and a server has none, so without this
   *  every person on the default setting is drawn in Dawn whatever they are
   *  actually looking at. ABSENT is valid (an older client, or one that only
   *  knows the choice) and sends {@link resolveConcreteTheme} to its fallback. */
  resolvedTheme: ConcreteAppearanceTheme.optional(),
  accent: AppearanceAccent.default("clementine"),
  style: AppearanceStyle.default("default"),
  appFont: AppearanceFont.default("default"),
});
export type AppearancePrefs = z.infer<typeof AppearancePrefs>;

/**
 * What a renderer with NOTHING TO GO ON draws — Dawn + Clementine, app.css's own
 * `:root` block. **Not a claim about what a fresh browser shows:** one with no
 * stored prefs lands on `defaults()` in `prefs.svelte.ts`, which picks Dusk on a
 * dark OS.
 *
 * **Frozen**, because {@link resolveAppearancePrefs} hands it out BY REFERENCE
 * on the unparseable-blob path — a caller mutating what it got back would change
 * what every later failed parse returns, process-wide.
 */
export const DEFAULT_APPEARANCE: AppearancePrefs = Object.freeze(
  AppearancePrefs.parse({}),
);

/**
 * Change one axis and leave the rest alone.
 *
 * **Deliberately not `AppearancePrefs.partial()`:** that leaves each
 * `.default()` firing, so a one-axis patch parses back into a FULL record and
 * the write answers for every other axis on the person's behalf. A written value
 * is indistinguishable from a chosen one, so it is unrepairable.
 *
 * Written out rather than derived from `AppearancePrefs.shape` because
 * `resolvedTheme` is already optional and has no default to peel. The safety the
 * derivation would buy is bought instead by `appearance.test.ts`, which pins the
 * two key sets equal.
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
 * The palette a person is actually looking at, as far as we can know it. A
 * concrete choice always beats the mirror, so someone who picked Light is drawn
 * in Light even if an older client wrote a stale mirror.
 *
 * **An unmirrored `system` falls back to `light`, not to `dawn`**, because
 * `system` resolves client-side to exactly `light` or `dark` and nothing else —
 * Dawn is a theme this person's own browser will never show them under the
 * setting they chose. {@link DEFAULT_APPEARANCE} is still Dawn and is a
 * different question: no record at all, so no `system` setting to honour.
 */
export function resolveConcreteTheme(
  prefs: AppearancePrefs,
): ConcreteAppearanceTheme {
  if (prefs.theme !== "system") return prefs.theme;
  return prefs.resolvedTheme ?? "light";
}
