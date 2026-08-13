import { z } from "zod";
import { anchorCard, fmtList, previewCard, row } from "./cards";
import { needsConfirmation } from "./life-profile";
import { CLOCK, DATE, type LlmTool } from "./types";

const KINDS = [
  "work",
  "rest",
  "movement",
  "break",
  "connection",
  "personal",
] as const;
const ACTS = [
  "movement",
  "focus",
  "leisure",
  "rest",
  "break",
  "other",
] as const;

/** The two enums overlap on movement/rest/break, so a model that mixes them up
 *  writes an activityType into `kind` — `kind:'focus'` was the whole reason a
 *  tester's "add my DSA prep" turn failed three times over. The value is not
 *  nonsense, just in the wrong field: route it to `activityType` (where it IS
 *  valid) and let `kind` fall back to its default, exactly as it would have if
 *  the model had omitted `kind` altogether. Nothing is invented — no budget the
 *  model never asked for — and the preview card still shows the user what they
 *  are confirming. */
function normalize(input: unknown): unknown {
  if (input == null || typeof input !== "object") return input;
  const raw = input as Record<string, unknown>;
  const kind = raw.kind;
  if (typeof kind !== "string") return input;
  if ((KINDS as readonly string[]).includes(kind)) return input;
  if (!(ACTS as readonly string[]).includes(kind)) return input;
  const { kind: _dropped, ...rest } = raw;
  return { ...rest, activityType: raw.activityType ?? kind };
}

const Input = z.object({
  date: z.string().regex(DATE),
  title: z.string().min(1).max(120),
  startLocal: z.string().regex(CLOCK),
  durationMin: z.number().int().min(5).max(720),
  kind: z.enum(KINDS).default("personal"),
  activityType: z.enum(ACTS).default("other"),
  natures: z
    .array(z.enum(["personal", "social", "obligation", "leisure"]))
    .optional(),
  appeal: z.enum(["dread", "neutral", "love"]).optional(),
  confirm: z.boolean().optional(),
});

/** Mirrors the event editor form 1:1 — same fields, same semantics. */
export const addEventTool: LlmTool = {
  declaration: {
    name: "add_event",
    description:
      "Add a NEW one-off event to a specific date (a meeting, an errand, a workout, a funeral, a watch party). Call after get_day_plan confirms the slot makes sense. NOT for putting back something that was removed — that is restore_block_for_day, which returns the block at its own time and length; recreating it here invents both. NOT for a practice the user already keeps (their `goals` carry the real durationMin/preferredWindow) — change the practice with upsert_practice and let the engine place it. Overlaps with existing blocks are allowed when the user asks. `natures` are COMBINABLE tags the balance lenses read (funeral → ['social','obligation']; watch party → ['personal','social','leisure']) — set them when the nature is clear, ask when it isn't.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string" },
        title: { type: "string" },
        startLocal: { type: "string", description: "HH:MM 24h" },
        durationMin: { type: "integer" },
        kind: {
          type: "string",
          enum: [...KINDS],
          description:
            "Which SLICE OF LIFE the time belongs to, the same select the event form offers: work = work & obligations, personal = personal time, connection = with people, movement, rest, break. NOT the activity's character — 'focus' and 'leisure' are activityType values, never kinds. Defaults to personal.",
        },
        activityType: {
          type: "string",
          enum: [...ACTS],
          description:
            "The time's CHARACTER, a separate axis from kind: 'focus' = the mind at work, 'movement' = the body, 'leisure' = restorative play. Study/deep work is kind 'work' or 'personal' WITH activityType 'focus'.",
        },
        appeal: {
          type: "string",
          enum: ["dread", "neutral", "love"],
          description:
            "How THIS task sits with the user, ONLY when they said so ('I hate doing taxes' -> dread; 'I could paint all night' -> love). Their words, never your guess: dread gets a first step and honest padding, love gets landing room. Omit otherwise.",
        },
        natures: {
          type: "array",
          items: {
            type: "string",
            enum: ["personal", "social", "obligation", "leisure"],
          },
        },
        confirm: {
          type: "boolean",
          description:
            "Leave unset to PREVIEW (nothing is saved — the user reviews a card and confirms). Pass true to COMMIT, only after the user said yes or gave an override.",
        },
      },
      required: ["date", "title", "startLocal", "durationMin"],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(normalize(input));
    // Built once, shown in both the preview and the committed card.
    const fields = [
      ...row("When", `${req.date} · ${req.startLocal}`),
      ...row("Length", `${req.durationMin} min`),
      ...row("Type", req.activityType),
      ...row("Nature", fmtList(req.natures)),
      ...row("Appeal", req.appeal),
    ];
    if (!req.confirm) {
      return needsConfirmation(
        previewCard("block", "create", req.title, fields),
        `Add "${req.title}" at ${req.startLocal} on ${req.date}?`,
      );
    }
    const uid = `evt-llm-${Math.random().toString(36).slice(2, 8)}`;
    await ctx.plans.applyOverride(
      ctx.userId,
      {
        date: req.date,
        uid,
        op: "add",
        patch: {
          title: req.title,
          startLocal: req.startLocal,
          durationMin: req.durationMin,
          kind: req.kind,
          activityType: req.activityType,
          ...(req.natures?.length ? { natures: req.natures } : {}),
          ...(req.appeal ? { appeal: req.appeal } : {}),
        },
      },
      "llm",
    );
    return {
      result: { ok: true, uid },
      summary: `Added "${req.title}" at ${req.startLocal} on ${req.date}`,
      mutatedDate: req.date,
      card: anchorCard("block", "created", req.title, fields, uid),
    };
  },
};
