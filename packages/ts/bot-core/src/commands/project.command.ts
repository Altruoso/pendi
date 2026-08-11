// `/project` — one step at a time, with the verbs a step actually has.
//
// The shape is the playlist carousel's, and for the playlist's reason: a page
// holding ONE step is what lets its buttons belong to it. A shared row over
// eight steps could only ever offer the verb most of them happen to share, and
// a step's button would sit on a different message from the step it belongs to
// the moment the list overflowed.
//
// ── What the buttons are, and why the amount is on the label ────────────────
//
// A step moves in three ways: time goes into it, it is finished, or a finish is
// taken back. So "Log 25m", "Mark done", and "Pick it back up" — the last drawn only on
// the reply that just finished something, because that is the only moment a
// finished step is reachable here at all (the carousel filters them out).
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
 * Grammar: `pj:<projectId>`, and the id is taken WHOLE rather than split again.
 *
 * **What that guards, stated accurately.** Ids reaching this package are BARE
 * keys with no table prefix — every repository read projects `meta::id(id) AS
 * id`, so what a client sees is the key alone and not `project:<key>`. So a
 * project id contains no colon today, and taking the tail whole is a property
 * this parser keeps rather than a problem it solves. It is still the right
 * shape: commands/paging.ts splits a cursor on its FIRST colon only and hands
 * the rest over intact, so an id that ever did carry one would survive, and a
 * parser that split again would be the thing that broke it.
 *
 * Three characters plus a key — comfortably inside the 47 a caller with no
 * platform in hand gets from `pageCursorBudget`, so a page button encodes
 * inline and keeps working rather than spilling into the pending store to
 * expire on a TTL. project.test.ts measures it against a real key length.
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
  description: "Log time on a project step, mark it done, or pick it back up",
  args: logArgs,
  async handler(ctx, a): Promise<Reply> {
    // ── What the person asked for, passed through as given ──────────────────
    //
    // `done` is read as a tri-state — true, false, absent — and NOT as
    // "true or nothing". Written the narrow way, `done:false` alone was
    // rejected outright and `minutes:10 done:false` logged the ten minutes
    // while silently dropping the correction, which is the worse half: the
    // person is told something happened and the thing they actually came to
    // fix did not. `LogProjectStepRequest` takes `done:false` and the service
    // explicitly unsets the completion stamp for it, so reopening a step is a
    // first-class act on the far side and there is nothing to protect them
    // from here.
    const input: StepLog = {
      ...(a.minutes != null ? { deltaMin: a.minutes } : {}),
      ...(a.done != null ? { done: a.done } : {}),
    };
    // The server says the same thing ("Log minutes, mark it done, or both.")
    // and saying it here saves a round trip to be rejected.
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
      // ── A picker where the verb fits in one, lines where it does not ───────
      //
      // A select row carries exactly one action, and an action carries a verb
      // but deliberately NOT an amount (see the file header). So the question
      // is whether what the person asked for IS a verb:
      //
      // - `done:true` / `done:false` alone → yes. `op: "done"` and
      //   `op: "reopen"` express those exactly, so a tap does precisely what
      //   was typed and the row can say so. Sending somebody back through
      //   Discord's slash UI to retype three options — one of them a title with
      //   spaces in it — when one honest tap was available is the bot being
      //   unhelpful to protect a rule that does not apply here.
      // - anything carrying MINUTES → no. No action can hold the amount, so
      //   every row would silently substitute the button's own constant. That
      //   was the reported bug in the other direction, and `minutes:25`
      //   happening to match `QUICK_LOG_MIN` today is a coincidence, not a
      //   licence — the two would drift the moment the constant moved.
      //
      // The second case falls back to lines carrying the person's own arguments
      // verbatim, the shape `/playlist pursue` reached for the same reason.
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
 * One page of a project: one step, with the two verbs THIS SURFACE offers it.
 *
 * Two, not three, and the twoness belongs to the carousel rather than to the
 * step: it shows only unfinished steps, so "Pick it back up" has nothing to act on here
 * and is drawn instead on the reply that just finished one. A step itself moves
 * in three ways — see the file header.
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
  // Caught, because this is a BUTTON path — the select row that opens a project
  // and every page control land here, and a project deleted since one was drawn
  // would otherwise throw a 404 out of `dispatchAction`. The pipeline rethrows
  // anything that is not an auth lapse and the adapter only logs it, so the
  // person sees Discord's own "This interaction failed" and no words from us.
  // Every sibling in this package already defends the same way.
  const detail = await ctx.api.getProject(projectId).catch(() => null);
  if (!detail) return { text: copy.project.stepGone() };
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

  // **A finished step still gets one affordance: the way back.**
  //
  // "Mark done" is a one-press primary button with no confirm, and on this
  // surface its effect is invisible the moment it lands — the carousel filters
  // finished steps out, so there is nothing left to page to and no card to
  // correct. Returning no verbs at all made that press terminal, which is what
  // PRODUCT.md's "soft, reversible" rules out. `/remind set` offers its undo the
  // same way, in the one moment the person is certain to still be looking.
  const verbs =
    updated.status === "done"
      ? [undoButton(updated, after.project.title, ctx.caps)]
      : stepVerbs(updated, after.project.title, ctx.caps);
  return { text, actions: verbs };
}

/**
 * The two verbs an UNFINISHED step is offered, in the order they are reached for.
 *
 * Two because a step that is not done cannot be reopened, not because a step has
 * two verbs — {@link undoButton} draws the third where it applies.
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

/**
 * The way back from a step just marked done.
 *
 * Drawn on the reply that finished it, which is the only moment it is reachable
 * — the carousel filters finished steps out, so nothing else on this surface
 * offers a route to a completed one. Its typed door is the same `/project log`
 * with `done:false`, which is what makes the button and the command one act
 * rather than two.
 */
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

/**
 * What one `/project log` writes.
 *
 * `done` is a TRI-STATE and the type says so: true finishes a step, false
 * reopens one, and absent leaves its status alone. Modelled as
 * `done?: boolean` rather than a flag precisely because the narrow reading —
 * "true or nothing" — is what dropped a correction on the floor.
 */
export interface StepLog {
  deltaMin?: number;
  done?: boolean;
}

/**
 * The single `ProjectStepOp` that expresses this request exactly, or null.
 *
 * Null the moment minutes are involved: an action carries no amount, so no
 * button could honour one. `done` alone maps to a verb precisely, in both
 * directions — which is what makes a picker honest for those two requests and
 * only those two.
 *
 * The return type EXCLUDES `"log"` rather than widening to `ProjectStepOp`, and
 * that is the point: `log` is the one verb that means nothing without an
 * amount, so a function whose whole job is "is this request expressible as a
 * bare verb" can never answer with it. Saying so in the type is what lets the
 * placeholder below take the two values it actually has words for.
 */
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
    // The row names its own verb, so nothing about the tap is a surprise —
    // the rule the file header sets for the buttons applies here too.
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
 *  asked for. The ambiguous branch retypes the person's own request against
 *  each candidate rather than substituting a default for it. */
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
