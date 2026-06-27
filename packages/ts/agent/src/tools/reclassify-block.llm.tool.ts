import { z } from "zod";
import { DATE, type LlmTool } from "./types";

const ACTS = ["movement", "focus", "leisure", "rest", "meal", "other"] as const;
const NATURES = ["personal", "social", "obligation", "leisure"] as const;

const Input = z
  .object({
    date: z.string().regex(DATE),
    uid: z.string().min(1),
    activityType: z.enum(ACTS).optional(),
    natures: z.array(z.enum(NATURES)).optional(),
  })
  .refine((v) => v.activityType != null || v.natures != null, {
    message: "set activityType and/or natures",
  });

/**
 * Relabel a block's CHARACTER for a day — the manual counterpart is the
 * "Its character" select + nature-tag chips on the event editor form, so the
 * assistant can finally repair a misclassification the form could already fix
 * (restores the AI↔form symmetry; the user's word is final).
 */
export const reclassifyBlockTool: LlmTool = {
  declaration: {
    name: "reclassify_block",
    description:
      "Relabel what a block IS for a day: its activityType (movement|focus|leisure|rest|meal|other — drives the energy curve and the time-of-day science) and/or its nature tags (personal|social|obligation|leisure — drive which budget the minutes count toward, e.g. obligation→work, social→connection). Call this when the user CORRECTS a block's character ('that study block is leisure for me', 'mark the run as movement', 'the team dinner counts as social+obligation'). The user's word is final — never auto-relabel without being asked. Same operation as editing the character/nature on the event editor form.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string" },
        uid: { type: "string" },
        activityType: { type: "string", enum: [...ACTS] },
        natures: {
          type: "array",
          items: { type: "string", enum: [...NATURES] },
        },
      },
      required: ["date", "uid"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const patch: {
      activityType?: (typeof ACTS)[number];
      natures?: (typeof NATURES)[number][];
    } = {};
    if (req.activityType != null) patch.activityType = req.activityType;
    if (req.natures != null) patch.natures = req.natures;
    await ctx.plans.applyOverride(
      ctx.userId,
      { date: req.date, uid: req.uid, op: "modify", patch },
      "llm",
    );
    return {
      result: { ok: true },
      summary: `Reclassified ${req.uid} on ${req.date}`,
      mutatedDate: req.date,
    };
  },
};
