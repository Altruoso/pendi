// `/progress` — "that thing moved". Three kinds of thing can move and each has
// its own endpoint owning its own log: a pursuit, a project step, and something
// in the playlist.
//
// **Not `POST /ledger/progress` for all of them**, though it exists and would
// work: its implementation delegates pursuit and project-step straight back to
// the same services `logPursuitProgress` and `logProjectStep` reach, so calling
// both doors for one movement records it twice. The specific endpoints also
// spare the caller a `unit` that has to match the pursuit's own.

import { z } from "zod";
import { PendiApiError } from "@pendi/client";
import type { ProjectStep, Pursuit, TrackedMedia } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { EPISODIC, pursuitsByMedia } from "./media-status";
import type { ProgressPickSubject } from "../actions/types";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { BotChoiceOption, Reply } from "../replies";
import type { BotCtx } from "../ctx";

/** Bound the project fan-out: a step picker needs each project's detail, and an
 *  unbounded loop turns one command into thirty requests. */
const MAX_PROJECTS_SCANNED = 10;

/** One thing progress can be logged against, flattened across the three kinds
 *  so the picker and the name-matcher see a single list. */
interface Target {
  subject: ProgressPickSubject;
  id: string;
  /** The project id, for a step — the only subject addressed by two ids. */
  extra?: string;
  label: string;
  group: string;
  unitHint: string;
}

/** The widest amount any of the three doors can mean. Generous for hours, and a
 *  hard stop for EPISODES — where the number becomes the length of an array we
 *  build and POST, so unbounded, `/progress Frieren 5000000` allocates a
 *  five-million-element array before the server sees it. The episode branch
 *  clamps again against the row. */
const MAX_AMOUNT = 100_000;

const args = z.object({
  target: arg
    .string({ desc: "What moved — part of the name is enough" })
    .optional(),
  amount: arg
    .number({ desc: "How much", min: -MAX_AMOUNT, max: MAX_AMOUNT })
    .optional(),
  note: arg.string({ desc: "Anything worth remembering", max: 200 }).optional(),
});

async function handler(ctx: BotCtx, a: z.infer<typeof args>): Promise<Reply> {
  const targets = await collectTargets(ctx);
  if (targets.length === 0) return { text: copy.progress.nothingToLog() };

  // No target named → offer the list: the path somebody uses from a phone
  // without remembering what anything is called.
  if (!a.target) {
    return {
      text: copy.progress.pickPlaceholder,
      choices: {
        placeholder: copy.progress.pickPlaceholder,
        options: targets.map(toOption),
      },
    };
  }

  const hit = matchByName(targets, a.target, (t) => t.label);
  if (hit.kind === "none") {
    return {
      text: `I couldn't find "${a.target}" among your pursuits, projects or playlist.`,
      choices: {
        placeholder: copy.progress.pickPlaceholder,
        options: targets.map(toOption),
      },
    };
  }
  if (hit.kind === "many") {
    return {
      text: `A few things match "${a.target}" — which one?`,
      choices: {
        placeholder: copy.progress.pickPlaceholder,
        options: hit.items.map(toOption),
      },
    };
  }

  // Named a target but no amount: ASK rather than assuming 1. A pursuit
  // measured in hours is badly served by a silent default.
  if (a.amount == null) return askAmount(hit.item);

  return applyProgress(ctx, hit.item, a.amount, a.note);
}

/** The form an unresolved amount opens. Its id IS the encoded action, so the
 *  submission routes itself back here without a second lookup table. */
export function askAmount(target: Target): Reply {
  return {
    text: `How much progress on ${target.label}?`,
    form: {
      title: copy.progress.formTitle,
      fields: [
        {
          key: "amount",
          label: `${copy.progress.amountLabel} (${target.unitHint})`,
          kind: "number",
          required: true,
        },
        {
          key: "note",
          label: copy.progress.noteLabel,
          kind: "text",
          required: false,
        },
      ],
    },
  };
}

/** Walk through the right door for this subject. Shared by the command and the
 *  picker's form submission, so the entry points cannot drift into different
 *  meanings of "log 30 against this". */
export async function applyProgress(
  ctx: BotCtx,
  target: Target,
  amount: number,
  note?: string,
): Promise<Reply> {
  try {
    switch (target.subject) {
      case "pursuit":
        await ctx.api.logPursuitProgress(target.id, {
          delta: amount,
          ...(note ? { note } : {}),
        });
        break;
      case "project-step":
        // A step is addressed by both ids; `extra` carries the project.
        if (!target.extra) return { text: copy.general.failed() };
        await ctx.api.logProjectStep(target.extra, target.id, {
          deltaMin: amount,
          ...(note ? { note } : {}),
        });
        break;
      case "media": {
        // The ROW owns which episodes are marked, so re-read and append from
        // where it actually is.
        const current = (await ctx.api.getTrackedMedia()).find(
          (m) => m.id === target.id,
        );
        if (!current) return { text: copy.playlist.expired() };
        // Clamp against what the title actually HAS: a series of twelve cannot
        // absorb "50", and without this the loop invents episodes 13 to 50 and
        // posts them.
        const total = current.meta?.episodes ?? undefined;
        const remaining =
          total != null
            ? Math.max(0, total - current.watchedEpisodes.length)
            : MAX_AMOUNT;
        if (remaining === 0) {
          return { text: copy.playlist.allWatched(current.title) };
        }
        const add = Math.min(
          remaining,
          Math.max(1, Math.round(Math.min(amount, MAX_AMOUNT))),
        );
        const marked = new Set(current.watchedEpisodes);
        const next: number[] = [];
        let n = 1;
        // The upper guard is belt to `add`'s braces: a row whose watched list
        // is longer than its episode count would otherwise never fill `next`.
        while (next.length < add && n <= (total ?? MAX_AMOUNT) + add) {
          if (!marked.has(n)) next.push(n);
          n++;
        }
        await ctx.api.updateTrackedMedia(target.id, {
          watchedEpisodes: [...current.watchedEpisodes, ...next].sort(
            (x, y) => x - y,
          ),
          captureDay: ctx.zone.today(),
        });
        break;
      }
    }
    return { text: copy.progress.logged(target.label) };
  } catch (err) {
    // The server's reason is more specific than anything we could write and is
    // already written for a person. Frame it; do not paraphrase it.
    if (err instanceof PendiApiError && err.status === 400 && err.detail) {
      return { text: copy.progress.rejected(err.detail) };
    }
    throw err;
  }
}

/** Rebuild a target from a decoded pick, so the button's ids become the same
 *  shape the command path produced. */
export async function targetFromPick(
  ctx: BotCtx,
  subject: ProgressPickSubject,
  id: string,
  extra?: string,
): Promise<Target | null> {
  const all = await collectTargets(ctx);
  return (
    all.find(
      (t) => t.subject === subject && t.id === id && t.extra === extra,
    ) ?? null
  );
}

/** Everything the person could log against, in one list, freshly read. */
async function collectTargets(ctx: BotCtx): Promise<Target[]> {
  const [pursuits, projects, media] = await Promise.all([
    ctx.api.getPursuits().catch(() => [] as Pursuit[]),
    ctx.api.getProjects().catch(() => []),
    ctx.api.getTrackedMedia().catch(() => [] as TrackedMedia[]),
  ]);

  const out: Target[] = [];

  // **One target per title, and WHICH row wins depends on the kind.** A
  // promoted title is one thing with two rows behind it, and
  // `promoteMediaToPursuit` copies the title verbatim — so both match
  // `matchByName` exactly, the match resolves to `many`, and the picker offers
  // `/progress target:<title>` on every row, which is the command that just
  // ran. So exactly one of the two is listed.
  //
  // Which one is not a free choice, and getting it wrong is SILENT. The rule is
  // **whichever row owns the unit**, and the two kinds answer oppositely:
  //
  // - **Counted in time** (game, movie, book) — the PURSUIT owns it. Logging
  //   through the media door would write episode numbers onto a game.
  // - **Counted in numbered units** ({@link EPISODIC}) — the MEDIA row owns it.
  //   The API mirrors media → pursuit and NEVER back, so three episodes logged
  //   into a promoted anime's pursuit leave the playlist row untouched: the
  //   card still reads "3 of 28" and `+1 ep` still offers episode 4. The amount
  //   lands where the person is not looking, and the two rows disagree about
  //   one title.
  //
  // The mirror's DIRECTION is what makes this safe rather than symmetrical:
  // writing the media row updates both records, writing the pursuit updates
  // one.
  const promoted = pursuitsByMedia(pursuits);
  const supersededByMedia = new Set<string>();
  for (const m of media) {
    // A completed row is not listed below, so its pursuit must stay listed —
    // otherwise a finished series with an active pursuit has no target at all.
    if (m.completedAt) continue;
    if (!EPISODIC.has(m.kind)) continue;
    const p = promoted.get(m.id);
    if (p && p.status === "active") supersededByMedia.add(p.id);
  }

  for (const p of pursuits) {
    if (p.status !== "active") continue;
    if (supersededByMedia.has(p.id)) continue;
    out.push({
      subject: "pursuit",
      id: p.id,
      label: p.title,
      group: "Pursuit",
      unitHint: p.progress.unit,
    });
  }

  const details = await Promise.all(
    projects
      .slice(0, MAX_PROJECTS_SCANNED)
      .map((p) => ctx.api.getProject(p.project.id).catch(() => null)),
  );
  for (const detail of details) {
    if (!detail) continue;
    for (const step of detail.steps) {
      if (step.status === "done") continue;
      out.push({
        subject: "project-step",
        id: step.id,
        extra: detail.project.id,
        label: `${detail.project.title}: ${step.title}`,
        group: "Project",
        unitHint: "minutes",
      });
    }
  }

  // The other half of the rule above: a playlist row steps aside only for a
  // pursuit that owns the unit, which is the non-episodic case.
  for (const m of media) {
    if (m.completedAt) continue;
    const pursuit = promoted.get(m.id);
    if (pursuit && pursuit.status === "active" && !EPISODIC.has(m.kind)) {
      continue;
    }
    out.push({
      subject: "media",
      id: m.id,
      label: m.title,
      group: "Playlist",
      unitHint: "episodes",
    });
  }

  return out;
}

function toOption(t: Target): BotChoiceOption {
  return {
    label: t.label,
    description: `${t.group} · ${t.unitHint}`,
    action: {
      kind: "progress.pick",
      subject: t.subject,
      id: t.id,
      ...(t.extra ? { extra: t.extra } : {}),
    },
    textFallback: `/progress target:${t.label}`,
  };
}

/** Exposed for the action spec, which validates a form submission with the
 *  same rules the command's arguments use. */
export const progressFormValues = z.object({
  // Same bounds as the argument schema: a modal is a second door onto the same
  // write, and a bound enforced on one of two doors is not a bound.
  amount: z.coerce.number().finite().min(-MAX_AMOUNT).max(MAX_AMOUNT),
  note: z.string().max(200).optional(),
});

export type { Target as ProgressTarget };
export type { ProjectStep };

export const progressCommand: CommandSpec = defineCommand({
  name: "progress",
  description:
    "Log progress against a pursuit, a project step, or your playlist",
  args,
  handler,
});
