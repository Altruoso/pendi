import { describe, expect, it } from "vitest";
import {
  NotificationCategory,
  NotificationPrefs,
  PushNotificationData,
} from "./index.js";

describe("mediaReleases notification wiring", () => {
  it("is opt-IN: absent prefs must never enrol an existing user", () => {
    expect(NotificationCategory.options).toContain("mediaReleases");
    // A prefs row written before this category existed lacks the key, so the
    // schema default IS the retroactive-consent decision. It must be false:
    // unlike the person-to-person categories, this is a content broadcast.
    expect(NotificationPrefs.parse({}).mediaReleases).toBe(false);
    // The person-to-person categories keep their default-on behaviour.
    expect(NotificationPrefs.parse({}).messages).toBe(true);
    // Opting in is an explicit, stored choice.
    expect(NotificationPrefs.parse({ mediaReleases: true }).mediaReleases).toBe(
      true,
    );
  });

  it("accepts the mediaRelease push kind with a collapseKey", () => {
    const parsed = PushNotificationData.parse({
      kind: "mediaRelease",
      collapseKey: "media-releases",
    });
    expect(parsed.kind).toBe("mediaRelease");
    expect(parsed.collapseKey).toBe("media-releases");
  });
});
