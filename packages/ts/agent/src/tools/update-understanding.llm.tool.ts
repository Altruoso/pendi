import { z } from "zod";
import type { UnderstandingNote } from "@pendi/types";
import { anchorCard, row } from "./cards";
import { freshProfile } from "./life-profile";
import type { LlmTool } from "./types";

/**
 * Pendi's OWN read of the user — the mirror of their `bio`, but authored by the
 * assistant from conversation. This is the SINGLE mutating tool with no confirm
 * gate: it changes no plan and no canonical field, it's Pendi personalizing
 * itself, and every line stays visible + editable to the user in Life > Me >
 * "Pendi's read on you". So there's nothing to preview — Pendi just notes what
 * it learns. Bare `profiles.save` (never `saveProfileAndRebuild`): the
 * understanding never touches the base schedule.
 */
const CATEGORIES = [
  "rhythm",
  "energy",
  "focus",
  "social",
  "preferences",
  "context",
] as const;

const Input = z.object({
  summary: z.union([z.string().max(1200), z.literal("unset")]).optional(),
  addNotes: z
    .array(
      z.object({
        text: z.string().min(1).max(200),
        category: z.enum(CATEGORIES).optional(),
      }),
    )
    .max(8)
    .optional(),
  removeNoteIds: z.array(z.string()).optional(),
});

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const updateUnderstandingTool: LlmTool = {
  declaration: {
    name: "update_understanding",
    description:
      "Record or revise Pendi's OWN evolving read of the user — a private note of who they ARE (their rhythm, what restores them, how they focus, what they care about): the mirror of their bio, but in your words. This is the ONE tool EXEMPT from the confirm gate — note freely as you learn, no preview, and mention notable ones warmly ('I'll remember that'). addNotes appends short observations (dedupe is automatic; keep each to ONE behaviour and NEVER a clinical label — 'loses whole evenings once absorbed', never a diagnosis). removeNoteIds drops notes by id. summary replaces the short narrative synthesis ('unset' clears it). Everything you write stays visible and fully editable to the user in Life > Me > 'Pendi's read on you'. Keep this DISTINCT from their bio (their own words) — and do NOT stash schedulable facts here (wake time, meals): offer to set those real fields instead.",
    input_schema: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description:
            "Replace the narrative synthesis (a few sentences of who they are), or 'unset' to clear it.",
        },
        addNotes: {
          type: "array",
          description:
            "Short observations to append — one behaviour each, never a clinical label.",
          items: {
            type: "object",
            properties: {
              text: { type: "string" },
              category: {
                type: "string",
                enum: [...CATEGORIES],
                description:
                  "Which facet: rhythm, energy, focus, social, preferences, context.",
              },
            },
            required: ["text"],
          },
        },
        removeNoteIds: {
          type: "array",
          items: { type: "string" },
          description: "Ids of notes to drop.",
        },
      },
      required: [],
    },
  },
  async run(ctx, input) {
    const req = Input.parse(input);
    const profile = await freshProfile(ctx);
    const cur = profile.understanding ?? { notes: [] };
    let notes: UnderstandingNote[] = [...(cur.notes ?? [])];

    if (req.removeNoteIds?.length) {
      const drop = new Set(req.removeNoteIds);
      notes = notes.filter((n) => !drop.has(n.id));
    }

    const now = new Date().toISOString();
    const added: UnderstandingNote[] = [];
    for (const n of req.addNotes ?? []) {
      const norm = n.text.trim().toLowerCase();
      if (notes.some((e) => e.text.trim().toLowerCase() === norm)) continue;
      const note: UnderstandingNote = {
        id: crypto.randomUUID().slice(0, 8),
        text: n.text.trim(),
        ...(n.category ? { category: n.category } : {}),
        at: now,
      };
      notes.push(note);
      added.push(note);
    }
    // The durable synthesis lives in `summary`; trimming the oldest discrete
    // notes past the cap is safe.
    if (notes.length > 40) notes = notes.slice(notes.length - 40);

    const summary =
      req.summary === "unset" ? undefined : (req.summary ?? cur.summary);
    const understanding = {
      ...(summary ? { summary } : {}),
      notes,
      updatedAt: now,
    };
    await ctx.profiles.save(ctx.userId, { ...profile, understanding });

    // Card shows what changed this turn — the new notes (and/or the summary).
    const fields = [
      ...added
        .slice(0, 4)
        .flatMap((n) => row(n.category ? cap(n.category) : "Note", n.text)),
      ...(req.summary && req.summary !== "unset"
        ? row("Summary", summary)
        : []),
      ...(req.removeNoteIds?.length && !added.length && !req.summary
        ? row("Notes", `${notes.length} kept`)
        : []),
    ];
    return {
      result: {
        ok: true,
        understanding: { summary: summary ?? null, noteCount: notes.length },
      },
      summary: added.length
        ? `Noted: "${added[0].text.slice(0, 60)}"`
        : req.summary
          ? "Refreshed my read of you"
          : "Updated my notes on you",
      card: anchorCard("profile", "updated", "What I've learned", fields),
    };
  },
};
