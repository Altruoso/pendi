import { z } from 'zod';
import { DATE, type LlmTool } from './types';

export const clearWakeTimeTool: LlmTool = {
  declaration: {
    name: 'clear_wake_time',
    description:
      "Remove a previously set one-off wake time for a date (the plan returns to the profile wake). Call when the user cancels the early start ('marathon's off').",
    input_schema: {
      type: 'object',
      properties: { date: { type: 'string', description: 'YYYY-MM-DD' } },
      required: ['date'],
    },
  },
  async run(ctx, input) {
    const req = z.object({ date: z.string().regex(DATE) }).parse(input);
    await ctx.plans.removeOverride(ctx.userId, req.date, 'wake');
    return {
      result: { ok: true },
      summary: `Cleared the one-off wake time on ${req.date}`,
      mutatedDate: req.date,
    };
  },
};
