import { z } from 'zod';
import type { LlmTool } from './types';

const Input = z.object({
  message: z.string().min(1).max(300),
  dueAt: z.iso.datetime(),
  email: z.boolean().default(false),
});

export const createReminderTool: LlmTool = {
  declaration: {
    name: 'create_reminder',
    description:
      'Schedule a one-off nudge at a specific datetime ("remind me Friday 6pm to confirm the venue"). For tasks with substance prefer create_todo.',
    input_schema: {
      type: 'object',
      properties: {
        message: { type: 'string' },
        dueAt: { type: 'string', description: 'ISO datetime' },
        email: { type: 'boolean' },
      },
      required: ['message', 'dueAt'],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const r = await ctx.reminders.createFor(ctx.userId, {
      message: req.message,
      dueAt: req.dueAt,
      email: req.email,
      status: 'pending',
      createdAt: new Date().toISOString(),
    });
    return {
      result: { ok: true, id: r.id },
      summary: `Reminder set for ${req.dueAt.slice(0, 16).replace('T', ' ')}`,
    };
  },
};
