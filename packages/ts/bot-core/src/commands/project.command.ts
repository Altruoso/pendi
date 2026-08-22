// `/project` — one step at a time, with the verbs a step actually has. The
// carousel shape and its reason are docs/BOT.md § "The reply model": a page
// holding ONE step is what lets its buttons belong to it.
//
// **A step moves in three ways** — time goes into it, it is finished, or a
// finish is taken back — so "Log 25m", "Mark done" and "Pick it back up", the
// last drawn only on the reply that just finished something, because the
// carousel filters finished steps out.
//
// **The amount is on the LABEL and never in the action payload.** A button
// drawn last week would otherwise carry last week's constant, and the label
// somebody read would stop matching what the tap did (actions/types.ts).
//
// **There is no "open project" action.** `/project list`'s rows ask for
// `page.turn` with this command's cursor and page 1, which is precisely what a
// page turn means; a fifth action kind would put two ways to reach one renderer
// into the vocabulary.
//
// **Two reads, because there is no bulk endpoint**: `getProjects()` gives
// summaries without steps and `getProject(id)` gives one project's steps.

import { z } from "zod";
import type { ProjectDetail, ProjectStep, ProjectStepPlan } from "@pendi/types";
import { arg } from "../args";
import { copy } from "../copy";
import { matchByName } from "../match";
import type { ProjectStepOp } from "../actions/types";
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

/** What one tap of "Log 25m" is worth — the same interval `/focus start`
 *  defaults to, so a tap means the thing a person just did. Named because the
 *  button's label is generated from it, so the two cannot drift. */
export const QUICK_LOG_MIN = 25;

/** The widest a typed log may be. Past a day it is a typo, and bounding the
 *  argument is cheaper than a round trip to be told so. */
const MAX_LOG_MIN = 1440;

/** How many projects one list message shows before deferring to the app. */
const LIST_CAP = 10;

/** One step a page — the whole reason the verbs fit the thing they act on. */
const PAGE_SIZE = 1;

/** Four digits, matching the reserve `pageCursorBudget` measures against. */
const MAX_PAGE = 9999;

/**
 * The cursor prefix that says "this page belongs to `/project open`". Grammar
 * `pj:<projectId>`, the id taken WHOLE rather than split again — ids reaching
 * this package are bare keys today (repositories project `meta::id(id) AS id`),
 * and commands/paging.ts splits on the FIRST colon only, so an id that ever did
 * carry one survives and a parser that split again is what would break it.
 *
 * Three characters plus a key, comfortably inside the 47 a caller with no
 * platform in hand gets from `pageCursorBudget`, so a page button encodes
 * inline rather than spilling to a store entry with a TTL.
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

/** The typed door behind both buttons — every affordance in this package needs
 *  one, a verb reachable only by tapping being a feature that silently does not
 *  exist on a text-only surface. Runs the same {@link applyStep}. */
const log = defineSubcommand({
  name: "log",
  description: "Log time on a project step, mark it done, or pick it back up",
  args: logArgs,
  async handler(ctx, a): Promise<Reply> {
    // `done` is a TRI-STATE — true, false, absent — never "true or nothing".
    // Read narrowly, `minutes:10 done:false` logs the ten minutes and silently
    // drops the correction: the person is told something happened and the thing
    // they came to fix did not. Reopening is first-class on the far side
    // (`LogProjectStepRequest` takes `done:false`).
    const input: StepLog = {
      ...(a.minutes != null ? { deltaMin: a.minutes } : {}),
      ...(a.done != null ? { done: a.done } : {}),
    };
    // The server says the same thing, and saying it here saves a round trip to
    // be rejected.
    if (input.deltaMin == null && input.done == null) {
      return { text: copy.project.needsSomething() };
    }

    const found = await resolveProject(ctx, a.project);
    if ("reply" in found) return found.reply;

    const detail = await ctx.api.getProject(found.id).catch(() => null);
    if (!detail) return { text: copy.project.stepGone() };
    // Re-opening acts on a FINISHED step, so the carousel's open-steps-only
    // rule cannot apply to the match — otherwise the one command that undoes a
    // completion can never find anything to undo.
    const hit = matchByName(detail.steps, a.step, (s) => s.title);
    if (hit.kind === "none") {
      return {
        text: copy.project.stepNotFound(a.step, detail.project.title),
      };
    }
    if (hit.kind === "many") {
      // A picker where the verb fits in one row, lines where it does not. An
      // action carries a verb but deliberately NOT an amount, so:
      //
      // - `done:true` / `done:false` alone → a picker. `op: "done"` and
      //   `op: "reopen"` express those exactly, so a tap does what was typed.
      // - anything carrying MINUTES → lines. No action can hold the amount, so
      //   every row would silently substitute the button's own constant, and
      //   `minutes:25` matching `QUICK_LOG_MIN` today is a coincidence that
      //   ends the moment the constant moves.
      const verb = soleVerb(input);
      if (verb) {
        return {
          text: copy.project.stepAmbiguousPick(a.step),
          choices: {
            // Names the verb, not the shelf's. These rows write.
            placeholder: copy.project.stepPickPlaceholder(verb),
            options: hit.items.map((s) =>
              stepOption(s, detail.project.title, verb, input, ctx.caps),
            ),
          },
        };
      }
      return {
        text: copy.project.stepAmbiguous(
          a.step,
          hit.items.map(
            (s) =>
              `/project log ${logArgsFor(detail.project.title, s.title, input)}`,
          ),
        ),
      };
    }

    return applyStep(
      ctx,
      found.id,
      hit.item.id,
      input,
      // Already read, one line up: handing it over keeps this path to three
      // requests rather than four.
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

/** One page of a project: one step, with the two verbs THIS SURFACE offers it.
 *  The twoness belongs to the carousel rather than to the step — it shows only
 *  unfinished steps, so "Pick it back up" has nothing here to act on. The
 *  single renderer behind three doors (typed, Next, shelf row). */
export async function renderProjectPage(
  ctx: BotCtx,
  projectId: string,
  page: number,
): Promise<Reply> {
  // Caught, because this is a BUTTON path: a project deleted since a button was
  // drawn otherwise throws a 404 out of `dispatchAction`, which the pipeline
  // rethrows and the adapter only logs — so the person sees the platform's own
  // "This interaction failed" and no words from us.
  const detail = await ctx.api.getProject(projectId).catch(() => null);
  if (!detail) return { text: copy.project.stepGone() };
  const steps = detail.steps;
  if (steps.length === 0) {
    return { text: copy.project.noSteps(detail.project.title) };
  }

  // Open steps only: a finished step has no verb left, so paging through them
  // is pages nobody can act on between the pages they can. The header says how
  // many are open, so nothing is hidden.
  const openSteps = steps.filter((s) => s.status !== "done").sort(byOrder);
  if (openSteps.length === 0) {
    return { text: copy.project.allDone(detail.project.title) };
  }

  const pageCount = Math.max(1, Math.ceil(openSteps.length / PAGE_SIZE));
  // A page past the end is not an error: steps get finished, and a button drawn
  // last week points at a page that has stopped existing. The last page is the
  // useful answer, and `pagePosition` says which one it is.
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

  // Page controls come out of the same budget, so the verbs are asked for
  // against what is LEFT: a platform too small for both keeps the controls,
  // because a page you cannot act on beats one you cannot leave. A dropped
  // verb's typed form joins the words.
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

/** Move one step, then offer what is left to do to it — the one place a step is
 *  written, shared by both buttons and the typed command. Reads the project
 *  first, because a button outlives its message and a step finished on a phone
 *  in between should be acknowledged rather than written twice. `known` is that
 *  read where the caller already holds it. */
export async function applyStep(
  ctx: BotCtx,
  projectId: string,
  stepId: string,
  input: StepLog,
  known?: ProjectDetail,
): Promise<Reply> {
  const before =
    known ?? (await ctx.api.getProject(projectId).catch(() => null));
  const current = before?.steps.find((s) => s.id === stepId);
  // Gone means deleted, or the project is. Same event to the person.
  if (!before || !current) return { text: copy.project.stepGone() };
  if (
    current.status === "done" &&
    input.done === true &&
    input.deltaMin == null
  ) {
    return { text: copy.project.alreadyDone(current.title) };
  }

  const after = await ctx.api.logProjectStep(projectId, stepId, input);
  const updated = after.steps.find((s) => s.id === stepId) ?? current;

  const text =
    input.done === true
      ? copy.project.markedDone(updated.title)
      : input.done === false
        ? copy.project.reopened(updated.title)
        : copy.project.loggedStep(updated.title, input.deltaMin ?? 0);

  // **A finished step still gets one affordance: the way back.** "Mark done" is
  // a one-press primary button with no confirm whose effect is invisible the
  // moment it lands, so returning no verbs makes that press terminal — which
  // PRODUCT.md's "soft, reversible" rules out. Offered in the one moment the
  // person is certain to still be looking.
  const verbs =
    updated.status === "done"
      ? [undoButton(updated, after.project.title, ctx.caps)]
      : stepVerbs(updated, after.project.title, ctx.caps);
  return { text, actions: verbs };
}

/** The two verbs an UNFINISHED step is offered — {@link undoButton} draws the
 *  third where it applies. **The ORDER decides which survives** on a platform
 *  that draws one button: logging first, because time going into a step is the
 *  everyday event and finishing happens once. */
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

/** The way back from a step just marked done, drawn on the reply that finished
 *  it — the only moment it is reachable, since the carousel filters finished
 *  steps out. Its typed door is the same `/project log … done:false`. */
function undoButton(
  step: ProjectStep,
  projectTitle: string,
  caps: ReplyCapabilities,
): BotButton {
  return {
    label: subjectLabel(
      copy.project.undoButton,
      step.title,
      capLimit(caps, "labelChars"),
    ),
    style: "secondary",
    action: {
      kind: "project.step",
      projectId: step.projectId,
      stepId: step.id,
      op: "reopen",
    },
    textFallback: `/project log project:${projectTitle} step:${step.title} done:false`,
  };
}

/** What one `/project log` writes. **`done` is a TRI-STATE and the type says
 *  so:** true finishes, false reopens, absent leaves the status alone. */
export interface StepLog {
  deltaMin?: number;
  done?: boolean;
}

/** The single `ProjectStepOp` that expresses this request exactly, or null the
 *  moment minutes are involved — an action carries no amount, so no button
 *  could honour one. **The return type EXCLUDES `"log"`**, which means nothing
 *  without an amount, and saying so in the type is what lets the placeholder
 *  take the two values it has words for. */
function soleVerb(input: StepLog): Exclude<ProjectStepOp, "log"> | null {
  if (input.deltaMin != null || input.done == null) return null;
  return input.done ? "done" : "reopen";
}

/** One candidate step, as a row that does exactly what was asked. */
function stepOption(
  step: ProjectStep,
  projectTitle: string,
  op: ProjectStepOp,
  input: StepLog,
  caps: ReplyCapabilities,
): BotChoiceOption {
  return {
    label: elideMiddle(step.title, capLimit(caps, "labelChars")),
    // The row names its own verb, so nothing about the tap is a surprise.
    description:
      op === "done" ? copy.project.doneButton : copy.project.undoButton,
    action: {
      kind: "project.step",
      projectId: step.projectId,
      stepId: step.id,
      op,
    },
    textFallback: `/project log ${logArgsFor(projectTitle, step.title, input)}`,
  };
}

/** One `/project log` invocation's arguments, carrying back exactly what was
 *  asked for rather than substituting a default for it. */
function logArgsFor(
  projectTitle: string,
  stepTitle: string,
  input: StepLog,
): string {
  const parts = [`project:${projectTitle}`, `step:${stepTitle}`];
  if (input.deltaMin != null) parts.push(`minutes:${input.deltaMin}`);
  if (input.done != null) parts.push(`done:${input.done}`);
  return parts.join(" ");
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
  // From the schedule the server recomputed on this read. Drawn only when true:
  // it explains why a step is sitting still, and dressing that up as a warning
  // invents a problem out of the ordinary order of things.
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
    // Said out loud rather than inferred: `text` is the heading over the
    // project, and folding it in would caption this step with the project's own
    // name and count.
    role: "entry",
  };
}

function planFor(
  detail: ProjectDetail,
  stepId: string,
): ProjectStepPlan | undefined {
  return detail.schedule.steps.find((p) => p.stepId === stepId);
}

/** The order the project itself declares, then title — total and deterministic,
 *  so page four holds the same step today and tomorrow. */
function byOrder(a: ProjectStep, b: ProjectStep): number {
  if (a.order !== b.order) return a.order - b.order;
  return a.title.localeCompare(b.title);
}

/** Resolve one `pj:` cursor back into a project id — the rest taken WHOLE
 *  ({@link PROJECT_STEPS_CURSOR}). Empty is the one rejection. */
export function parseProjectCursor(rest: string): string | null {
  return rest.trim() === "" ? null : rest;
}

/** The cursor a page button carries. Exported so a test measures what this
 *  produces rather than re-spelling the format. */
export function cursorFor(projectId: string): string {
  return `${PROJECT_STEPS_CURSOR}:${projectId}`;
}

export const projectCommand: CommandSpec = {
  name: "project",
  description: "Step through your projects and log what you did",
  subcommands: [list, open, log],
  defaultSubcommand: "list",
};
