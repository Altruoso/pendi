import { recommendFeeds, inferRegion } from '@pendi/presets';
import type { LlmTool } from './types';

export const recommendFeedsTool: LlmTool = {
  declaration: {
    name: 'recommend_feeds',
    description:
      "Curated RSS feeds matching the user's interests; the user adds them from the Reader tab. Call when they ask what to read/follow.",
    input_schema: { type: 'object', properties: {} },
  },
  // eslint-disable-next-line @typescript-eslint/require-await -- registry shape
  async run(ctx) {
    // Subscriptions live client-side now — no exclusion list server-side.
    const recs = recommendFeeds({
      interests: [
        ...ctx.profile.goals.flatMap((g) => [g.label, g.category]),
        ...ctx.profile.amenities.flatMap((a) => [a.label, ...a.tags]),
        'news',
      ],
      region: inferRegion(ctx.profile.location),
    }).slice(0, 8);
    return {
      result: recs.map((r) => ({ title: r.title, url: r.url, blurb: r.blurb })),
      summary: `Found ${recs.length} feed suggestion(s)`,
    };
  },
};
