// `/project` — one step at a time, with the two verbs a step actually has.
//
// The shape is the playlist carousel's, and for the playlist's reason: a page
// holding ONE step is what lets its buttons belong to it. A shared row over
// eight steps could only ever offer the verb most of them happen to share, and
// a step's button would sit on a different message from the step it belongs to
// the moment the list overflowed.
//
// ── What the buttons are, and why the amount is on the label ────────────────
//
// A step moves in exactly two ways: time goes into it, or it is finished. So
// "Log 25m" and "Mark done", and nothing else.
//
// Twenty-five is not a number picked here — it is the interval `/focus start`
// already defaults to, which makes one tap mean "I did a focus block on this".
// It is printed ON the button rather than left implicit, because a button that
// writes an amount it does not name is a button people stop trusting. Anything
// else is `/project log … minutes:<n>`, which is the typed door the button
// falls back to anyway.
//
// The amount deliberately does NOT ride in the action payload. A button drawn
// last week would then carry last week's constant, and the label somebody read
// would stop matching what the tap did — see actions/types.ts.
//
// ── Why there is no "open project" action ───────────────────────────────────
//
// `/project list` offers a select, and each row asks for `page.turn` with this
// command's own cursor and page 1. That is not a stretched use of paging: the
// row is asking for the first page of that project's step list, which is
// precisely what `page.turn` means. Adding a fifth action kind to say the same
// thing would have put two ways to reach one renderer into the vocabulary.
//
// ── Two reads, because there is no bulk endpoint ────────────────────────────
//
// `getProjects()` gives summaries without steps; `getProject(id)` gives one
// project's steps. There is no "every project with its steps" route, which is
// why the list page shows counts and the carousel is a second read. That is a
// better trade than `/progress`'s fan-out here — the person has named which
// project they mean by then, so one read answers instead of ten.

import { z } from "zod";
import type { ProjectDetail, ProjectStep, ProjectStepPlan } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import { elideMiddle, subjectLabel } from "./labels";
import { defineSubcommand } from "../spec";
import type { CommandSpec } from "../spec";
import { PAGE_CONTROL_SLOTS, buttonBudget, capLimit } from "../replies";
import type {
  BotButton,
  BotCard,
  BotCardField,
  BotChoiceOption,
  Reply,
  ReplyCapabilities,
} from "../replies";
import type { BotCtx } from "../ctx";

/**
 * What one tap of "Log 25m" is worth.
 *
 * The same interval `/focus start` defaults to, so a tap here means the thing a
 * person just did rather than a number this file invented. Named because the
 * button's label is generated from it — the two cannot drift.
 */
export const QUICK_LOG_MIN = 25;

/** The widest a typed log may be: a day. Past that it is a typo, and a bound on
 *  the argument is cheaper than a server round trip to be told so. */
const MAX_LOG_MIN = 1440;

/** How many projects one list message shows before deferring to the app. */
const LIST_CAP = 10;

/** One step a page. See the file header — this is the whole reason the verbs
 *  fit the thing they act on. */
const PAGE_SIZE = 1;

/** Four digits, matching the reserve `pageCursorBudget` measures against. */
const MAX_PAGE = 9999;

/**
 * The cursor prefix that says "this page belongs to `/project open`".
 *
 * Grammar: `pj:<projectId>`, and the id is taken WHOLE — a SurrealDB id is
 * `project:<ulid>` and contains a colon of its own. commands/paging.ts splits a
 * cursor on its FIRST colon only and hands the rest over intact, precisely so a
 * list whose grammar contains colons is not taken apart on the way in; this
 * parser must not undo that by splitting again.
 *
 * Three characters plus an id — about 37 at SurrealDB's real id length, against
 * the 47 a caller with no platform in hand gets from `pageCursorBudget`. Inside
 * it, so a page button encodes inline and keeps working rather than spilling
 * into the pending store to expire on a TTL. project.test.ts measures it.
 */
export const PROJECT_STEPS_CURSOR = "pj";

const listArgs = z.object({});

const list = defineSubcommand({
  name: "list",
  description: "See the projects you have on",
  args: listArgs,
  async handler(ctx): Promise<Reply> {
    const projects = await ctx.api.getProjects();
    const active = projects.filter((p) => p.project.status === "active");
    if (active.length === 0) return { text: copy.project.listEmpty() };

    const shown = active.slice(0, LIST_CAP);
    const lines = shown.map((p) =>
      copy.project.listLine(p.project.title, p.stepsDone, p.stepsTotal),
    );

    return {
      text: [copy.project.listHeader(active.length), ...lines].join("\n"),
      choices: {
        placeholder: copy.project.pickPlaceholder,
        options: shown.slice(0, capLimit(ctx.caps, "choiceOptions")).map(
          (p): BotChoiceOption => ({
            label: elideMiddle(
              p.project.title,
              capLimit(ctx.caps, "labelChars"),
            ),
            description: copy.project.progress(p.stepsDone, p.stepsTotal),
            // Page one of this project's steps — see the file header for why
            // that is `page.turn` rather than an action of its own.
            action: {
              kind: "page.turn",
              cursor: cursorFor(p.project.id),
              page: 1,
            },
            textFallback: `/project open ${p.project.title}`,
          }),
        ),
      },
    };
  },
});

const openArgs = z.object({
  project: arg.string({
    desc: "Which project — part of the name is enough",
    min: 1,
    max: 120,
  }),
  page: arg
    .integer({ desc: "Which step (default 1)", min: 1, max: MAX_PAGE })
    .optional(),
});

const open = defineSubcommand({
  name: "open",
  description: "Step through a project, one step at a time",
  args: openArgs,
  async handler(ctx, a): Promise<Reply> {
    const found = await resolveProject(ctx, a.project);
    if ("reply" in found) return found.reply;
    return renderProjectPage(ctx, found.id, a.page ?? 1);
  },
});

const logArgs = z.object({
  project: arg.string({
    desc: "Which project — part of the name is enough",
    min: 1,
    max: 120,
  }),
  step: arg.string({
    desc: "Which step — part of the name is enough",
    min: 1,
    max: 160,
  }),
  minutes: arg
    .integer({ desc: "How long you spent", min: 1, max: MAX_LOG_MIN })
    .optional(),
  done: arg.boolean({ desc: "Mark it finished" }).optional(),
});

/**
 * The typed door behind both buttons.
 *
 * Every affordance in this package needs one — a text-only surface has no
 * buttons, so a verb reachable only by tapping is a feature that silently does
 * not exist there. It runs the same {@link applyStep} the buttons do, so the
 * two paths cannot come to mean different things.
 */
const log = defineSubcommand({
  name: "log",
  description: "Log time on a project step, or mark it done",
  args: logArgs,
  async handler(ctx, a): Promise<Reply> {
    // Neither given. The server says the same thing ("Log minutes, mark it
    // done, or both.") and saying it here saves a round trip to be rejected.
    if (a.minutes == null && a.done !== true) {
      return { text: copy.project.needsSomething() };
    }

    const found = await resolveProject(ctx, a.project);
    if ("reply" in found) return found.reply;

    const detail = await ctx.api.getProject(found.id);
    const hit = matchByName(detail.steps, a.step, (s) => s.title);
    if (hit.kind === "none") {
      return {
        text: copy.project.stepNotFound(a.step, detail.project.title),
      };
    }
    if (hit.kind === "many") {
      return {
        text: copy.project.stepAmbiguous(a.step),
        choices: {
          placeholder: copy.project.pickPlaceholder,
          options: hit.items.map((s) =>
            stepOption(s, detail.project.title, ctx.caps),
          ),
        },
      };
    }

    return applyStep(
      ctx,
      found.id,
      hit.item.id,
      {
        ...(a.minutes != null ? { deltaMin: a.minutes } : {}),
        ...(a.done === true ? { done: true } : {}),
      },
      // Already read, one line up. Handing it over keeps this path to three
      // requests rather than four — the same reason `promoteMedia` takes the
      // pursuit its caller already has.
      detail,
    );
  },
});

/** A resolved project id, or the reply that explains why there isn't one. */
type Resolved = { id: string } | { reply: Reply };

/** Find one project by name, or say what to do instead. */
async function resolveProject(ctx: BotCtx, query: string): Promise<Resolved> {
  const projects = await ctx.api.getProjects();
  const active = projects.filter((p) => p.project.status === "active");
  if (active.length === 0) return { reply: { text: copy.project.listEmpty() } };

  const hit = matchByName(active, query, (p) => p.project.title);
  if (hit.kind === "one") return { id: hit.item.project.id };
  if (hit.kind === "many") {
    return {
      reply: {
        text: copy.project.ambiguous(query),
        choices: {
          placeholder: copy.project.pickPlaceholder,
          options: hit.items.map(
            (p): BotChoiceOption => ({
              label: elideMiddle(
                p.project.title,
                capLimit(ctx.caps, "labelChars"),
              ),
              description: copy.project.progress(p.stepsDone, p.stepsTotal),
              action: {
                kind: "page.turn",
                cursor: cursorFor(p.project.id),
                page: 1,
              },
              textFallback: `/project open ${p.project.title}`,
            }),
          ),
        },
      },
    };
  }
  return { reply: { text: copy.project.notFound(query) } };
}

/**
 * One page of a project: one step, with the two verbs it has.
 *
 * The single renderer behind three doors — the typed `/project open … page:2`,
 * the Next button, and the row of `/project list`'s select — so a step reached
 * by tapping and one reached by typing are the same page.
 */
export async function renderProjectPage(
  ctx: BotCtx,
  projectId: string,
  page: number,
): Promise<Reply> {
  const detail = await ctx.api.getProject(projectId);
  const steps = detail.steps;
  if (steps.length === 0) {
    return { text: copy.project.noSteps(detail.project.title) };
  }

  // Open steps only. A finished step has no verb left, so a carousel that
  // paged through them would be pages nobody can act on between the pages they
  // can — and the header says how many are open, so nothing is hidden.
  const openSteps = steps.filter((s) => s.status !== "done").sort(byOrder);
  if (openSteps.length === 0) {
    return { text: copy.project.allDone(detail.project.title) };
  }

  const pageCount = Math.max(1, Math.ceil(openSteps.length / PAGE_SIZE));
  // A page past the end is not an error: steps get finished, and a button drawn
  // last week points at a page that has since stopped existing. The last page
  // is the useful answer, and `pagePosition` says which one it is.
  const current = Math.min(Math.max(1, Math.floor(page)), pageCount);
  const step = openSteps[(current - 1) * PAGE_SIZE];

  const lines = [
    copy.project.stepHeader(detail.project.title, openSteps.length),
  ];

  const paging =
    pageCount > 1
      ? {
          page: current,
          pageCount,
          cursor: cursorFor(projectId),
          textFallback: `/project open ${detail.project.title} page:${
            current < pageCount ? current + 1 : current - 1
          }`,
        }
      : undefined;

  // Page controls come out of the same budget, and `degrade` reserves them only
  // where paging survives — so the verbs are asked for against what is LEFT. A
  // platform too small to hold both keeps the page controls and loses a button,
  // because a page you cannot act on is still better than one you cannot leave.
  // Nothing is lost either way: a dropped verb's typed form joins the words.
  const budget = Math.max(
    0,
    buttonBudget(ctx.caps) - (paging ? PAGE_CONTROL_SLOTS : 0),
  );
  const verbs = stepVerbs(step, detail.project.title, ctx.caps);
  for (const v of verbs.slice(budget)) lines.push(v.textFallback);

  return {
    text: lines.join("\n"),
    card: stepCard(step, detail),
    ...(budget > 0 ? { actions: verbs.slice(0, budget) } : {}),
    ...(paging ? { paging } : {}),
  };
}

/**
 * Move one step, then offer what is left to do to it.
 *
 * The one place a step is written, shared by both buttons and the typed
 * command. Reads the project first: a button outlives the message it was drawn
 * on, and a step finished on a phone in between should get a warm
 * acknowledgement rather than a second write.
 *
 * `known` is that read, where the caller has already done it. The typed command
 * resolves a step by name and therefore holds the detail already; the button
 * holds two ids and nothing else, so it passes nothing and this fetches. Same
 * freshness either way — the point is not to ask twice in one turn.
 */
export async function applyStep(
  ctx: BotCtx,
  projectId: string,
  stepId: string,
  input: { deltaMin?: number; done?: boolean },
  known?: ProjectDetail,
): Promise<Reply> {
  const before =
    known ?? (await ctx.api.getProject(projectId).catch(() => null));
  const current = before?.steps.find((s) => s.id === stepId);
  // Gone means deleted, or the project is. Same event to the person.
  if (!before || !current) return { text: copy.project.stepGone() };
  if (current.status === "done" && input.done && input.deltaMin == null) {
    return { text: copy.project.alreadyDone(current.title) };
  }

  const after = await ctx.api.logProjectStep(projectId, stepId, input);
  const updated = after.steps.find((s) => s.id === stepId) ?? current;

  const text = input.done
    ? copy.project.markedDone(updated.title)
    : copy.project.loggedStep(updated.title, input.deltaMin ?? 0);
  const verbs =
    updated.status === "done"
      ? []
      : stepVerbs(updated, after.project.title, ctx.caps);
  return { text, ...(verbs.length > 0 ? { actions: verbs } : {}) };
}

/**
 * The two verbs a step has, in the order they are reached for.
 *
 * Logging first: time going into a step is the everyday event, and finishing it
 * is the one that happens once. Where a platform can only draw one button, that
 * order decides which — and the other becomes a line somebody can type.
 */
function stepVerbs(
  step: ProjectStep,
  projectTitle: string,
  caps: ReplyCapabilities,
): BotButton[] {
  const label = capLimit(caps, "labelChars");
  return [
    {
      label: subjectLabel(
        copy.project.logButton(QUICK_LOG_MIN),
        step.title,
        label,
      ),
      style: "secondary",
      action: {
        kind: "project.step",
        projectId: step.projectId,
        stepId: step.id,
        op: "log",
      },
      textFallback: `/project log project:${projectTitle} step:${step.title} minutes:${QUICK_LOG_MIN}`,
    },
    {
      label: subjectLabel(copy.project.doneButton, step.title, label),
      style: "primary",
      action: {
        kind: "project.step",
        projectId: step.projectId,
        stepId: step.id,
        op: "done",
      },
      textFallback: `/project log project:${projectTitle} step:${step.title} done:true`,
    },
  ];
}

/** One step as the carousel's card. */
function stepCard(step: ProjectStep, detail: ProjectDetail): BotCard {
  const fields: BotCardField[] = [
    {
      label: copy.project.effortLabel,
      value:
        step.loggedMin > 0
          ? copy.project.logged(Math.round(step.loggedMin))
          : copy.project.loggedNone(),
    },
  ];
  if (step.targetDate) {
    fields.push({ label: copy.project.dueLabel, value: step.targetDate });
  }
  // Waiting on an earlier step, from the schedule the server recomputed on this
  // read. Stated plainly and drawn only when true — it explains why a step is
  // sitting still, which is information; dressing it up as a warning would be
  // the bot inventing a problem out of the ordinary order of things.
  if (planFor(detail, step.id)?.blocked) {
    fields.push({
      label: copy.project.stepLabel,
      value: copy.project.waiting(),
    });
  }
  return {
    title: step.title,
    ...(step.note ? { subtitle: step.note } : {}),
    fields,
    // A row of a list, said out loud rather than inferred. `text` is the heading
    // over the project, and folding it into the card would caption this step
    // with the project's own name and count.
    role: "entry",
  };
}

function planFor(
  detail: ProjectDetail,
  stepId: string,
): ProjectStepPlan | undefined {
  return detail.schedule.steps.find((p) => p.stepId === stepId);
}

function stepOption(
  step: ProjectStep,
  projectTitle: string,
  caps: ReplyCapabilities,
): BotChoiceOption {
  return {
    label: elideMiddle(step.title, capLimit(caps, "labelChars")),
    description: copy.project.logged(Math.round(step.loggedMin)),
    action: {
      kind: "project.step",
      projectId: step.projectId,
      stepId: step.id,
      op: "log",
    },
    textFallback: `/project log project:${projectTitle} step:${step.title} minutes:${QUICK_LOG_MIN}`,
  };
}

/** The order the project itself declares, then title — total and deterministic,
 *  so page four holds the same step today and tomorrow. */
function byOrder(a: ProjectStep, b: ProjectStep): number {
  if (a.order !== b.order) return a.order - b.order;
  return a.title.localeCompare(b.title);
}

/**
 * Resolve one `pj:` cursor back into a project id.
 *
 * The rest of the cursor is the id WHOLE — see {@link PROJECT_STEPS_CURSOR}.
 * Empty is the one rejection, because an empty id is not a project and the
 * caller turns null into "that button is from an older Pendi".
 */
export function parseProjectCursor(rest: string): string | null {
  return rest.trim() === "" ? null : rest;
}

/** The cursor a page button carries. Exported so a test can measure it against
 *  the budget rather than re-spelling the format. */
export function cursorFor(projectId: string): string {
  return `${PROJECT_STEPS_CURSOR}:${projectId}`;
}

export const projectCommand: CommandSpec = {
  name: "project",
  description: "Step through your projects and log what you did",
  subcommands: [list, open, log],
  defaultSubcommand: "list",
};
