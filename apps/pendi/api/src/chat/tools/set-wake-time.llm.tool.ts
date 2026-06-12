import { z } from 'zod';
import { needMinFor } from '@pendi/engine';
import { CLOCK, DATE, type LlmTool } from './types';

const Input = z.object({
  date: z.string().regex(DATE),
  wakeLocal: z.string().regex(CLOCK),
});

export const setWakeTimeTool: LlmTool = {
  declaration: {
    name: 'set_wake_time',
    description:
      "Set a ONE-OFF wake time for a date — 'I need to be up at 05:00 tomorrow, marathon/flight/early meeting'. The day's energy curve, grogginess window and wake marker re-anchor to it, and the PREVIOUS night's recommended bedtime automatically back-plans to wake − sleep need. The result includes impliedBedtime: tell the user, and offer to move any late-evening blocks that now collide with it. This does NOT change the standing schedule.",
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD the user wakes up' },
        wakeLocal: { type: 'string', description: 'HH:MM 24h' },
      },
      required: ['date', 'wakeLocal'],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    await ctx.plans.applyOverride(
      ctx.userId,
      {
        date: req.date,
        uid: 'wake',
        op: 'modify',
        patch: { startLocal: req.wakeLocal },
      },
      'llm',
    );
    const [h, m] = req.wakeLocal.split(':').map(Number);
    const bed = (h * 60 + m - needMinFor(ctx.profile) + 1440) % 1440;
    const impliedBedtime = `${String(Math.floor(bed / 60)).padStart(2, '0')}:${String(bed % 60).padStart(2, '0')}`;
    return {
      result: { ok: true, wake: req.wakeLocal, impliedBedtime },
      summary: `Wake set to ${req.wakeLocal} on ${req.date} (lights out ~${impliedBedtime} the night before)`,
      mutatedDate: req.date,
    };
  },
};
