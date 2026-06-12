import { today } from '../../plans/plans.service';
import { pursuitContextFor } from '../../pursuits/pursuit-context';
import type { LlmTool } from './types';

export const listPursuitsTool: LlmTool = {
  declaration: {
    name: 'list_pursuits',
    description:
      "The user's finite quests (finish a game/show/book, milestones) with progress, goal distance (remaining/total) and pace. Call before logging progress, discussing finishing anything, or planning a finish push — you need real pursuit ids.",
    input_schema: { type: 'object', properties: {} },
  },
  async run(ctx) {
    const list = await ctx.pursuits.list(ctx.userId);
    return {
      result: pursuitContextFor(list, today()) ?? [],
      summary: `Read ${list.filter((p) => p.status === 'active').length} active pursuit(s)`,
    };
  },
};
