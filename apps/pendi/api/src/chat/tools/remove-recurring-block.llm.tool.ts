import { z } from 'zod';
import { today } from '../../plans/plans.service';
import type { LlmTool } from './types';

export const removeRecurringBlockTool: LlmTool = {
  declaration: {
    name: 'remove_recurring_block',
    description:
      "Remove a recurring block from the standing schedule ENTIRELY — every upcoming day. Use when the user quit/finished something ('my CAT classes ended', 'I dropped the gym class'). If the block came from a commitment, goal or meal, its profile entry is cleaned up too. For a single day use remove_block_for_day instead; for a missed day report use set_block_outcome.",
    input_schema: {
      type: 'object',
      properties: { uid: { type: 'string' } },
      required: ['uid'],
    },
  },
  async run(ctx, input) {
    const req = z.object({ uid: z.string().min(1) }).parse(input);
    const version = await ctx.plans.getSchedule(ctx.userId, today());
    if (!version) throw new Error('No standing schedule yet');
    const exists = version.blocks.some((b) => b.uid === req.uid);
    if (!exists) throw new Error(`No recurring block with uid ${req.uid}`);
    // appendVersion also prunes the profile source (commitment/goal/meal).
    await ctx.plans.appendVersion(ctx.userId, {
      blocks: version.blocks.filter((b) => b.uid !== req.uid),
      validFrom: today(),
      validUntil: null,
      source: 'llm',
    });
    return {
      result: { ok: true },
      summary: `Removed ${req.uid} from the standing schedule`,
      mutatedDate: today(),
    };
  },
};
