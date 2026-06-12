import { z } from 'zod';
import type { LlmTool } from './types';

const Input = z
  .object({
    pursuitId: z.string().min(1),
    delta: z.number().optional(),
    current: z.number().min(0).optional(),
    total: z.number().positive().optional(),
    note: z.string().max(200).optional(),
  })
  .refine((v) => v.delta != null || v.current != null, {
    message: 'delta or current required',
  });

export const logPursuitProgressTool: LlmTool = {
  declaration: {
    name: 'log_pursuit_progress',
    description:
      "ALWAYS call when the user reports pursuit progress ('played two hours of Silksong', 'finished chapter 40', 'I'm at 80% in RDR2', 'I just reached act 3'). Pass a signed `delta` or an absolute `current` in the pursuit's units; `total` re-aims the finish line in the same call ('going for 100%' → the completionist hours). For STORY positions on games, convert to hours yourself using the pursuit's hltb pace map + what you know of the game (act 3 of a 116h run ≈ the hours typically played by then), log the absolute `current`, and say the conversion out loud so the user can correct it. Auto-detected progress (new watched episodes) must be confirmed by the user before logging. Recording progress is half the magic — never just acknowledge it in words.",
    input_schema: {
      type: 'object',
      properties: {
        pursuitId: { type: 'string' },
        delta: { type: 'number', description: 'Signed change in units' },
        current: { type: 'number', description: 'Absolute progress in units' },
        note: { type: 'string' },
      },
      required: ['pursuitId'],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const p = await ctx.pursuits.logProgress(
      ctx.userId,
      req.pursuitId,
      {
        delta: req.delta,
        current: req.current,
        total: req.total,
        note: req.note,
      },
      'llm',
    );
    const pct =
      p.progress.total != null
        ? ` (${Math.round((p.progress.current / p.progress.total) * 100)}%)`
        : '';
    return {
      result: {
        ok: true,
        current: p.progress.current,
        total: p.progress.total,
        status: p.status,
      },
      summary:
        p.status === 'done'
          ? `"${p.title}" is finished — logged and celebrated`
          : `Logged progress on "${p.title}": ${p.progress.current}/${p.progress.total ?? '?'} ${p.progress.unit}${pct}`,
    };
  },
};
