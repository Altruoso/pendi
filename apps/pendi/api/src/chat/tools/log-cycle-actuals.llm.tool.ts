import { z } from 'zod';
import { today } from '../../plans/plans.service';
import type { LlmTool } from './types';

const Input = z
  .object({
    date: z.iso.date().optional(),
    socialMin: z.number().int().min(0).max(1440).optional(),
    youTimeMin: z.number().int().min(0).max(1440).optional(),
  })
  .refine((v) => v.socialMin != null || v.youTimeMin != null, {
    message: 'log at least one of socialMin / youTimeMin',
  });

/** Mirrors the Balance page's "log what happened" popover. */
export const logCycleActualsTool: LlmTool = {
  declaration: {
    name: 'log_cycle_actuals',
    description:
      "Record how many minutes of social time and/or solo you-time ACTUALLY happened in a cycle — reality the plan can't see. Call when the user reports it ('had dinner with friends for two hours' → socialMin:120; 'finally got an afternoon to myself, ~3h' → youTimeMin:180). Convert hours to minutes; date defaults to today. Merge semantics: only the fields you pass change.",
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD (default today)' },
        socialMin: {
          type: 'integer',
          description: 'Social/connection minutes that actually happened',
        },
        youTimeMin: {
          type: 'integer',
          description: 'Solo you-time minutes that actually happened',
        },
      },
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const saved = await ctx.plans.logCycleActuals(ctx.userId, {
      date: req.date ?? today(),
      ...(req.socialMin != null ? { socialMin: req.socialMin } : {}),
      ...(req.youTimeMin != null ? { youTimeMin: req.youTimeMin } : {}),
    });
    const bits = [
      saved.socialMin != null &&
        `social ${Math.round(saved.socialMin / 6) / 10}h`,
      saved.youTimeMin != null &&
        `you-time ${Math.round(saved.youTimeMin / 6) / 10}h`,
    ].filter(Boolean);
    return {
      result: { ok: true, actuals: saved },
      summary: `Logged for ${saved.date}: ${bits.join(', ')}`,
    };
  },
};
