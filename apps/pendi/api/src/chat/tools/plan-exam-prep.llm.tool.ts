import { z } from 'zod';
import { CLOCK, DATE, type LlmTool } from './types';

const Input = z
  .object({
    examId: z.string().optional(),
    label: z.string().min(1).max(80).optional(),
    examDate: z.string().regex(DATE).optional(),
    slotStart: z.string().regex(CLOCK).optional(),
    slotEnd: z.string().regex(CLOCK).optional(),
    durationMin: z.number().int().min(15).max(480).optional(),
    cadencePerWeek: z.number().int().min(1).max(7).optional(),
  })
  .refine((v) => v.examId != null || v.label != null, {
    message: 'pass examId or describe the exam (label)',
  });

/** Mirrors the exam form 1:1 — same fields, same endpoint. The user can
 *  edit everything later from the Pursuits tab. */
export const planExamPrepTool: LlmTool = {
  declaration: {
    name: 'plan_exam_prep',
    description:
      "Set up exam/deadline prep: creates an OBLIGATION pursuit plus a standing practice block pinned to the sitting window (kind work — under the ceiling, never out of leisure). ASK the user for the exam name, the date if known, and when it usually sits — never guess; catalog knowledge goes stale, the user's answer wins. Everything stays editable later from the Goals → Pursuits tab. Use durationMin/cadencePerWeek when the user states how they want to practice.",
    input_schema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: "Exam name ('CAT', 'AWS SAA')" },
        examDate: { type: 'string', description: 'YYYY-MM-DD, if known' },
        slotStart: {
          type: 'string',
          description: 'Sitting window start HH:MM',
        },
        slotEnd: { type: 'string', description: 'Sitting window end HH:MM' },
        durationMin: {
          type: 'integer',
          description: 'Practice session minutes (default 60)',
        },
        cadencePerWeek: {
          type: 'integer',
          description: 'Practice sessions per week (default 4)',
        },
      },
      required: ['label'],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const plan = await ctx.exams.create(ctx.userId, req);
    return {
      result: { ok: true, planId: plan.id, pursuitId: plan.pursuitId },
      summary: `${plan.label} prep is set — practice pinned to ${plan.config?.slots[0]?.start ?? 'the sitting time'}, editable from the Pursuits tab`,
    };
  },
};
