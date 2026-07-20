import { describe, expect, it } from "vitest";
import {
  NotificationCategory,
  NotificationPrefs,
  PushNotificationData,
} from "./index.js";

describe("mediaReleases notification wiring", () => {
  it("is a suppressible category with an ON-by-default preference", () => {
    expect(NotificationCategory.options).toContain("mediaReleases");
    // Explicit-tracking consent justifies default ON; unset prefs → all-on.
    expect(NotificationPrefs.parse({}).mediaReleases).toBe(true);
    // ...and it is genuinely suppressible (unlike `billing`, which has no key).
    expect(
      NotificationPrefs.parse({ mediaReleases: false }).mediaReleases,
    ).toBe(false);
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
