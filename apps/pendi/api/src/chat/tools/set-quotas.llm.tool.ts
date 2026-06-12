import { z } from 'zod';
import { today } from '../../plans/plans.service';
import type { LlmTool } from './types';

const Input = z.object({
  sleepMin: z.number().int().min(360).max(720).optional(),
  youTimeMin: z.number().int().min(60).max(480).optional(),
  socialMin: z.number().int().min(0).max(480).optional(),
  obligatedMaxMin: z.number().int().min(0).max(960).optional(),
  weekAnchor: z.enum(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']).optional(),
});

/** Mirrors the quotas form 1:1. */
export const setQuotasTool: LlmTool = {
  declaration: {
    name: 'set_quotas',
    description:
      "Set the user's per-cycle time quotas (minutes per wake→sleep cycle): sleep target, 'you time' target, optional ceiling on obligated time, and the weekly review anchor day. Call when the user states a budget ('I want 8 hours of sleep', 'cap my work at 9 hours a day'). Omitted fields keep their current value semantics — pass only what changed plus what's already set.",
    input_schema: {
      type: 'object',
      properties: {
        sleepMin: {
          type: 'integer',
          description: 'Sleep target, minutes/cycle (360–720)',
        },
        youTimeMin: {
          type: 'integer',
          description:
            'Solo you-time target, minutes/cycle (60–480) — social is its own field',
        },
        socialMin: {
          type: 'integer',
          description:
            'Social/connection target, minutes/cycle (0–480; 0 is a valid choice)',
        },
        obligatedMaxMin: {
          type: 'integer',
          description: 'Obligated ceiling, minutes/cycle',
        },
        weekAnchor: {
          type: 'string',
          enum: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'],
          description: 'Weekly review/reset landmark',
        },
      },
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const fresh = await ctx.profiles.get(ctx.userId);
    if (!fresh) throw new Error('No profile yet');
    const quotas = {
      weekAnchor: 'MO' as const,
      ...(fresh.quotas ?? {}),
      ...Object.fromEntries(
        Object.entries(req).filter(([, v]) => v !== undefined),
      ),
    };
    await ctx.profiles.save(ctx.userId, { ...fresh, quotas });
    const bits = [
      quotas.sleepMin != null &&
        `sleep ${Math.round(quotas.sleepMin / 6) / 10}h`,
      quotas.youTimeMin != null &&
        `you-time ${Math.round(quotas.youTimeMin / 6) / 10}h`,
      quotas.socialMin != null &&
        `social ${Math.round(quotas.socialMin / 6) / 10}h`,
      quotas.obligatedMaxMin != null &&
        `obligated ≤${Math.round(quotas.obligatedMaxMin / 6) / 10}h`,
    ].filter(Boolean);
    return {
      result: { ok: true, quotas },
      summary: `Quotas set: ${bits.join(', ') || `review day ${quotas.weekAnchor}`} (per cycle)`,
      mutatedDate: today(),
    };
  },
};
