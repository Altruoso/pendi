import { describe, expect, it } from "vitest";
import { resolveVideoEmbed, detectVideoEmbeds } from "./index.js";

const YT = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ";

describe("resolveVideoEmbed — provider allowlist", () => {
  it.each([
    // YouTube, every accepted form → the privacy-enhanced embed host.
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", YT],
    ["https://youtu.be/dQw4w9WgXcQ", YT],
    ["https://youtube.com/shorts/dQw4w9WgXcQ", YT],
    ["https://www.youtube.com/live/dQw4w9WgXcQ", YT],
    ["https://www.youtube.com/embed/dQw4w9WgXcQ", YT],
    // params before the id, and trailing params after, are handled.
    ["https://www.youtube.com/watch?list=x&v=dQw4w9WgXcQ", YT],
    ["https://youtu.be/dQw4w9WgXcQ?si=abc123&t=42", YT],
    // subdomains (m / music / gaming) all match the unanchored rule.
    ["https://m.youtube.com/watch?v=dQw4w9WgXcQ", YT],
    ["https://music.youtube.com/watch?v=dQw4w9WgXcQ", YT],
    // Other providers.
    ["https://vimeo.com/123456789", "https://player.vimeo.com/video/123456789"],
    [
      "https://vimeo.com/video/123456789",
      "https://player.vimeo.com/video/123456789",
    ],
    [
      "https://www.dailymotion.com/video/x8abcd",
      "https://www.dailymotion.com/embed/video/x8abcd",
    ],
    ["https://streamable.com/abcd12", "https://streamable.com/e/abcd12"],
    [
      "https://kick.com/somechannel/clips/clip_123-abc",
      "https://kick.com/embed/clip/clip_123-abc",
    ],
    [
      "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT",
      "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT",
    ],
    [
      "https://spotify.com/episode/512ojhOuo1ktJprKbVcKyQ",
      "https://open.spotify.com/embed/episode/512ojhOuo1ktJprKbVcKyQ",
    ],
  ])("%s → %s", (input, expected) => {
    expect(resolveVideoEmbed(input)).toBe(expected);
  });

  it("passes the page host into Twitch/Kick parent= (embed requirement)", () => {
    expect(
      resolveVideoEmbed("https://clips.twitch.tv/FunnyClip", "pendi.io"),
    ).toBe("https://clips.twitch.tv/embed?clip=FunnyClip&parent=pendi.io");
    expect(
      resolveVideoEmbed("https://www.twitch.tv/videos/12345", "pendi.io"),
    ).toBe("https://player.twitch.tv/?video=12345&parent=pendi.io");
  });

  it("returns undefined for a non-video URL", () => {
    expect(
      resolveVideoEmbed("https://example.com/article/123"),
    ).toBeUndefined();
    expect(
      resolveVideoEmbed("https://www.youtube.com/playlist?list=PLxyz"),
    ).toBeUndefined(); // no single video id
  });
});

describe("detectVideoEmbeds — unfurl links in free text", () => {
  it("pulls a video link out of markdown prose as one embed card", () => {
    const out = detectVideoEmbeds(
      "Sure — try this one [watch it](https://youtu.be/dQw4w9WgXcQ) tonight.",
    );
    expect(out).toEqual([
      { url: "https://youtu.be/dQw4w9WgXcQ", embedUrl: YT },
    ]);
  });

  it("dedupes by embed src (same video linked twice → one card)", () => {
    const out = detectVideoEmbeds(
      "https://youtu.be/dQw4w9WgXcQ and https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    expect(out).toHaveLength(1);
    expect(out[0].embedUrl).toBe(YT);
  });

  it("caps the number of embeds", () => {
    const text =
      "https://youtu.be/aaaaaaaaaaa https://youtu.be/bbbbbbbbbbb https://youtu.be/ccccccccccc";
    expect(detectVideoEmbeds(text, "localhost", 2)).toHaveLength(2);
  });

  it("ignores plain links with no embeddable provider", () => {
    expect(
      detectVideoEmbeds("see https://example.com and https://pendi.io"),
    ).toEqual([]);
  });
});
