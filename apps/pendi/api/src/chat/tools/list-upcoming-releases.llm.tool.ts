import { z } from 'zod';
import { addDays, today } from '../../plans/plans.service';
import type { LlmTool } from './types';

export const listUpcomingReleasesTool: LlmTool = {
  declaration: {
    name: 'list_upcoming_releases',
    description:
      "Upcoming releases (episodes/chapters/games) for the user's tracked media. Call when discussing what to watch/play or planning leisure time.",
    input_schema: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: 'Look-ahead window, default 7' },
      },
    },
  },
  async run(ctx, input) {
    const { days } = z
      .object({ days: z.number().int().min(1).max(30).default(7) })
      .parse(input ?? {});
    const releases = await ctx.releases.forUser(
      ctx.userId,
      today(),
      addDays(today(), days),
    );
    return {
      result: releases,
      summary: `Looked up releases (${releases.length} in the next ${days}d)`,
    };
  },
};
