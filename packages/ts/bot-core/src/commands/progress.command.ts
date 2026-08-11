// `/progress` — "that thing moved".
//
// Three kinds of thing can move, and each has its own endpoint that owns its
// own log: a pursuit, a step of a project, and something in the playlist. The
// command's job is to find out which one the person means and then walk through
// the right door.
//
// **Why not `POST /ledger/progress` for all of them.** That route exists and
// would work — but its own implementation delegates pursuit and project-step
// straight back to `PursuitsService` / `ProjectsService`, the same services
// `logPursuitProgress` and `logProjectStep` reach (see the API's
// `progress-recorder.service.ts`). Calling both doors for one movement would
// record it twice. So we use the specific endpoints, which additionally spares
// the caller from supplying a `unit` that has to match the pursuit's own — a
// mismatch this command has no business inventing.
//
// **Server rejections are quoted verbatim.** The API's validation messages
// ("Log minutes, mark it done, or both.") are written for people and say
// exactly what to change. Replacing them with "that didn't work" would throw
// away the only part of the failure worth reading.

import { z } from "zod";
import { PendiApiError } from "@pendi/client";
import type { ProjectStep, Pursuit, TrackedMedia } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { pursuitsByMedia } from "./media-status";
import type { ProgressPickSubject } from "../actions/types";
import { defineCommand } from "../spec";
import type { CommandSpec } from "../spec";
import type { BotChoiceOption, Reply } from "../replies";
import type { BotCtx } from "../ctx";

/** Bound the project fan-out: a step picker needs each project's detail, and
 *  an unbounded loop would turn one command into thirty requests. */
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

/**
 * The widest amount any of the three doors can mean.
 *
 * Generous for hours or minutes, and a hard stop for episodes — where the
 * number becomes the LENGTH of an array we build and POST. Unbounded, `/progress
 * Frieren 5000000` allocated a five-million-element array and a forty-megabyte
 * request body before the server ever saw it. Bounds on the argument are the
 * cheap half of that fix; the episode branch clamps again against the row.
 */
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

  // No target named → offer the list. This is the zero-argument path, and the
  // one somebody uses from a phone without remembering what anything is called.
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

  // Named a target but no amount: ask for it rather than assuming 1. "Some
  // progress" is not a quantity, and a pursuit measured in hours would be badly
  // served by a silent default.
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

/**
 * Walk through the right door for this subject.
 *
 * Shared by the command, the picker's form submission, and nothing else — so
 * the three entry points cannot drift into three slightly different meanings of
 * "log 30 against this".
 */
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
        // Media progress is episodes, and the row owns which ones are marked —
        // so re-read and append from where it actually is.
        const current = (await ctx.api.getTrackedMedia()).find(
          (m) => m.id === target.id,
        );
        if (!current) return { text: copy.playlist.expired() };
        // Clamp against what the title actually HAS, the way markNextEpisode
        // does. A series of twelve cannot absorb "50": without this the loop
        // happily invents episodes 13 to 50 and posts them.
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
    // The server's reason is more specific than anything we could write, and it
    // is already written for a person. Frame it warmly; don't paraphrase it.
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

  for (const p of pursuits) {
    if (p.status !== "active") continue;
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

  // A promoted title is ONE thing with two rows behind it, so it gets one
  // target. `promoteMediaToPursuit` copies the title verbatim, which means the
  // pursuit and the playlist row are indistinguishable to `matchByName`: both
  // match exactly, the match resolves to `many`, and the picker that opens
  // offers `/progress target:<title>` on every row — the same command that just
  // ran. That is an infinite loop at the text tier and a coin toss at the rich
  // one, and it is reachable from the carousel's own "Log hours" fallback.
  //
  // The pursuit is the row that wins, because it is the one that can take an
  // AMOUNT in the unit the thing is actually counted in: logging hours against
  // a game through the media door would write episode numbers onto it.
  const promoted = pursuitsByMedia(pursuits);
  for (const m of media) {
    if (m.completedAt) continue;
    const pursuit = promoted.get(m.id);
    if (pursuit && pursuit.status === "active") continue;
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
  // Same bounds as the argument schema. A modal is a second door onto the same
  // write, and a bound enforced on only one of two doors is not a bound.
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
