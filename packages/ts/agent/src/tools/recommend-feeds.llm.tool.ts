import { recommendFeeds, inferRegion } from "@pendi/presets";
import { ADULT_AGE } from "@pendi/types";
import type { LlmTool } from "./types";

export const recommendFeedsTool: LlmTool = {
  declaration: {
    name: "recommend_feeds",
    description:
      "Curated RSS feeds matching the user's interests; the user adds them from the Reader tab. Call when they ask what to read/follow.",
    input_schema: { type: "object", properties: {} },
  },
  async run(ctx) {
    // The RSS reader (and feed discovery) is 18+ only — Pendi never surfaces
    // external content to minors. Refuse for under-18 accounts.
    if (ctx.profile.age < ADULT_AGE) {
      return {
        result: [],
        summary: "The Reader is available to users 18 and over.",
      };
    }
    // Subscriptions live client-side now — no exclusion list server-side.
    const recs = recommendFeeds({
      interests: [
        ...ctx.profile.goals.flatMap((g) => [g.label, g.category]),
        ...ctx.profile.amenities.flatMap((a) => [a.label, ...a.tags]),
        "news",
      ],
      region: inferRegion(ctx.profile.location),
    }).slice(0, 8);
    return {
      result: recs.map((r) => ({ title: r.title, url: r.url, blurb: r.blurb })),
      summary: `Found ${recs.length} feed suggestion(s)`,
    };
  },
};
