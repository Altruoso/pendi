import { describe, expect, it } from "vitest";
import {
  AppearancePrefs,
  CONCRETE_APPEARANCE_THEMES,
  DARK_APPEARANCE_THEMES,
  DEFAULT_APPEARANCE,
  UpdateAppearancePrefsRequest,
  isDarkAppearanceTheme,
  resolveAppearancePrefs,
  resolveConcreteTheme,
} from "./appearance.js";

describe("the patch request", () => {
  // The one property the derived shape in notifications.ts buys and this file
  // writes out by hand: a new axis added to the record must be patchable. If
  // these two ever disagree, one axis is silently unchangeable through the API.
  it("covers exactly the axes the record holds", () => {
    expect(Object.keys(UpdateAppearancePrefsRequest.shape).sort()).toEqual(
      Object.keys(AppearancePrefs.shape).sort(),
    );
  });

  // The whole reason it is not `.partial()`. A one-axis patch that parses back
  // into five keys would let a layering write answer for the four the person
  // did not touch, and a written value is indistinguishable from a chosen one.
  it("leaves absent axes absent", () => {
    const patch = UpdateAppearancePrefsRequest.parse({ accent: "sage" });
    expect(Object.keys(patch)).toEqual(["accent"]);
    expect(UpdateAppearancePrefsRequest.parse({})).toEqual({});
  });

  it("still rejects a value that is not on the axis", () => {
    expect(
      UpdateAppearancePrefsRequest.safeParse({ accent: "puce" }).success,
    ).toBe(false);
    // `system` is a theme a person can choose but not a palette that exists.
    expect(
      UpdateAppearancePrefsRequest.safeParse({ resolvedTheme: "system" })
        .success,
    ).toBe(false);
  });
});

describe("defaults", () => {
  // Absent must mean "the same as a new install", not a fifth look that only
  // people who never opened settings ever see.
  it("is Dawn and Clementine — app.css's own `:root`", () => {
    expect(DEFAULT_APPEARANCE).toEqual({
      theme: "dawn",
      accent: "clementine",
      style: "default",
      appFont: "default",
    });
  });

  it("reads a missing, null or malformed blob as the default", () => {
    expect(resolveAppearancePrefs(undefined)).toEqual(DEFAULT_APPEARANCE);
    expect(resolveAppearancePrefs(null)).toEqual(DEFAULT_APPEARANCE);
    expect(resolveAppearancePrefs("not an object")).toEqual(DEFAULT_APPEARANCE);
    expect(resolveAppearancePrefs({ theme: "chartreuse" })).toEqual(
      DEFAULT_APPEARANCE,
    );
  });

  it("keeps what a partial blob does say", () => {
    expect(resolveAppearancePrefs({ accent: "honey" })).toEqual({
      ...DEFAULT_APPEARANCE,
      accent: "honey",
    });
  });
});

describe("resolving `system`", () => {
  it("follows the synced mirror", () => {
    expect(
      resolveConcreteTheme(
        resolveAppearancePrefs({ theme: "system", resolvedTheme: "dark" }),
      ),
    ).toBe("dark");
  });

  // A server has no OS to ask, so an unsynced `system` is Dawn — the documented
  // absent case, not an error and not a guess.
  it("falls back to Dawn when nothing has synced", () => {
    expect(
      resolveConcreteTheme(resolveAppearancePrefs({ theme: "system" })),
    ).toBe("dawn");
  });

  // A stale mirror written by an older client must never override a theme the
  // person picked outright.
  it("lets an explicit choice beat the mirror", () => {
    expect(
      resolveConcreteTheme(
        resolveAppearancePrefs({ theme: "light", resolvedTheme: "dark" }),
      ),
    ).toBe("light");
  });

  it("always lands on a theme that has a palette", () => {
    for (const theme of [...CONCRETE_APPEARANCE_THEMES, "system"] as const) {
      const resolved = resolveConcreteTheme(resolveAppearancePrefs({ theme }));
      expect(CONCRETE_APPEARANCE_THEMES).toContain(resolved);
    }
  });
});

describe("the dark family", () => {
  it("is a subset of the concrete themes", () => {
    for (const theme of DARK_APPEARANCE_THEMES) {
      expect(CONCRETE_APPEARANCE_THEMES).toContain(theme);
    }
  });

  it("agrees with isDarkAppearanceTheme both ways", () => {
    for (const theme of CONCRETE_APPEARANCE_THEMES) {
      expect(isDarkAppearanceTheme(theme)).toBe(
        DARK_APPEARANCE_THEMES.includes(theme),
      );
    }
  });
});
