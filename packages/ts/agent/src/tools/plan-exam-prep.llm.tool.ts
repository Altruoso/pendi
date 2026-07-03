import { z } from "zod";
import { CLOCK, DATE, type LlmTool } from "./types";

const Input = z
  .object({
    examId: z.string().optional(),
    label: z.string().min(1).max(80).optional(),
    examDate: z.string().regex(DATE).optional(),
    /** Multiple candidate sitting windows — practice rotates across them until
     *  the slot is confirmed. Use when the exam offers several shifts/sessions. */
    windows: z
      .array(
        z.object({
          label: z.string().default(""),
          start: z.string().regex(CLOCK),
          end: z.string().regex(CLOCK),
        }),
      )
      .min(1)
      .optional(),
    /** Single sitting window (when there's just one). */
    slotStart: z.string().regex(CLOCK).optional(),
    slotEnd: z.string().regex(CLOCK).optional(),
    durationMin: z.number().int().min(15).max(480).optional(),
    cadencePerWeek: z.number().int().min(1).max(7).optional(),
    /** Explicit weekdays to self-study; overrides the cadence spread. */
    days: z
      .array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"]))
      .min(1)
      .max(7)
      .optional(),
    coaching: z
      .object({
        days: z
          .array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"]))
          .min(1)
          .max(7),
        start: z.string().regex(CLOCK),
        end: z.string().regex(CLOCK),
      })
      .optional(),
  })
  .refine((v) => v.examId != null || v.label != null, {
    message: "pass examId or describe the exam (label)",
  });

/** Mirrors the exam form 1:1 — same fields, same endpoint. The user can
 *  edit everything later from the Pursuits tab. */
export const planExamPrepTool: LlmTool = {
  declaration: {
    name: "plan_exam_prep",
    description:
      "Set up exam/deadline prep: creates an OBLIGATION pursuit whose self-study practice the engine places automatically (kind work — under the ceiling, never out of leisure). ASK the user for the exam name, the date if known, and when it sits — never guess; catalog knowledge goes stale, the user's answer wins. If the exam offers SEVERAL sitting windows/shifts that aren't fixed until close to the date, pass them all in `windows` — practice then ROTATES across them so the user is trained for whichever turns out real, until they confirm a slot. ALSO ask whether they're taking coaching/tuition classes: if so, capture the class days and time window (`coaching`) — fixed obligation anchors that self-study flows around. Everything stays editable later from the Life page's Cultivate tab (or via update_exam_plan). Use durationMin for session length and EITHER cadencePerWeek (how many days/week, Pendi spreads them) OR explicit `days` (the exact weekdays to study) — the user picks the days, never assume them.",
    input_schema: {
      type: "object",
      properties: {
        label: { type: "string", description: "Exam name ('CAT', 'AWS SAA')" },
        examDate: { type: "string", description: "YYYY-MM-DD, if known" },
        windows: {
          type: "array",
          description:
            "Multiple candidate sitting windows when the exam runs several shifts — practice rotates across them until a slot is confirmed. Prefer this over slotStart/slotEnd when more than one window exists.",
          items: {
            type: "object",
            properties: {
              label: {
                type: "string",
                description: "e.g. 'Morning', 'Slot 2'",
              },
              start: { type: "string", description: "HH:MM" },
              end: { type: "string", description: "HH:MM" },
            },
            required: ["start", "end"],
          },
        },
        slotStart: {
          type: "string",
          description: "Single sitting window start HH:MM (when there is one)",
        },
        slotEnd: {
          type: "string",
          description: "Single sitting window end HH:MM",
        },
        durationMin: {
          type: "integer",
          description: "Self-study session minutes (default 60)",
        },
        cadencePerWeek: {
          type: "integer",
          description:
            "Self-study sessions per week, spread automatically (default 4). Omit if passing explicit `days`.",
        },
        days: {
          type: "array",
          items: {
            type: "string",
            enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
          },
          description:
            "Exact weekdays to self-study (e.g. ['SA','SU']) — overrides cadencePerWeek. Only set when the user names the days.",
        },
        coaching: {
          type: "object",
          description:
            "Fixed coaching/tuition classes, if the user takes them — becomes obligation anchors on the timeline. Omit for self-study only.",
          properties: {
            days: {
              type: "array",
              items: {
                type: "string",
                enum: ["MO", "TU", "WE", "TH", "FR", "SA", "SU"],
              },
              description: "Class weekdays",
            },
            start: { type: "string", description: "Class start HH:MM" },
            end: { type: "string", description: "Class end HH:MM" },
          },
          required: ["days", "start", "end"],
        },
      },
      required: ["label"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const plan = await ctx.exams.create(ctx.userId, req);
    return {
      result: { ok: true, planId: plan.id, pursuitId: plan.pursuitId },
      summary: `${plan.label} prep is set — practice pinned to ${plan.config?.slots[0]?.start ?? "the sitting time"}, editable from the Pursuits tab`,
    };
  },
};
