import { z } from 'zod';
import { today } from '../../plans/plans.service';
import type { LlmTool } from './types';

export const cancelFinishPushTool: LlmTool = {
  declaration: {
    name: 'cancel_finish_push',
    description:
      "Cancel a pursuit's active finish push — paused blocks return immediately. Call when the user changes their mind ('cancel the RDR2 push').",
    input_schema: {
      type: 'object',
      properties: { pursuitId: { type: 'string' } },
      required: ['pursuitId'],
    },
  },
  async run(ctx, input) {
    const req = z.object({ pursuitId: z.string().min(1) }).parse(input);
    await ctx.pursuits.cancelFinishPush(ctx.userId, req.pursuitId);
    return {
      result: { ok: true },
      summary: 'Cancelled the finish push — paused blocks are back',
      mutatedDate: today(),
    };
  },
};
