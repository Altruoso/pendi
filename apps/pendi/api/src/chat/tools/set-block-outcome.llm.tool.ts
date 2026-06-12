import { z } from 'zod';
import { DATE, type LlmTool } from './types';

const Input = z.object({
  date: z.string().regex(DATE),
  uid: z.string().min(1),
  outcome: z.enum(['success', 'fail']),
});

/** The manual path is the Done / Didn't-happen buttons on the event itself —
 *  this is the same operation, spoken. */
export const setBlockOutcomeTool: LlmTool = {
  declaration: {
    name: 'set_block_outcome',
    description:
      "Record how a block ACTUALLY went: 'success' when the user says they did it, 'fail' when they missed/skipped it. ALWAYS call this when the user reports reality ('I couldn't do piano today', 'got my run in'). It shows on the timeline (done/skipped) and feeds the energy re-prediction — never silently delete a missed block instead.",
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        uid: { type: 'string' },
        outcome: { type: 'string', enum: ['success', 'fail'] },
      },
      required: ['date', 'uid', 'outcome'],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const overrides = await ctx.overrides.byDate(ctx.userId, req.date);
    const existingAdd = overrides.find(
      (o) => o.uid === req.uid && o.op === 'add',
    );
    const existingModify = overrides.find(
      (o) => o.uid === req.uid && o.op === 'modify',
    );
    await ctx.plans.applyOverride(
      ctx.userId,
      {
        date: req.date,
        uid: req.uid,
        op: existingAdd ? 'add' : 'modify',
        patch: {
          ...(existingAdd?.patch ?? existingModify?.patch ?? {}),
          outcome: req.outcome,
        },
      },
      'llm',
    );
    return {
      result: { ok: true },
      summary:
        req.outcome === 'success'
          ? `Marked ${req.uid} as done on ${req.date}`
          : `Marked ${req.uid} as skipped on ${req.date}`,
      mutatedDate: req.date,
    };
  },
};
