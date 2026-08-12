// One nudge, as a core `Reply` — which the shared renderer then draws.
//
// The split matters. This file decides the SHAPE of a nudge (an embed in Pendi's
// voice, with the affordance that fits what it is about); `render/renderer.ts`
// decides what that shape looks like in Discord, folds it with `degrade`, and
// owns every limit. So a nudge inherits the clamping, the embed packing, the
// action-id spill and the timestamp expansion for free, and there is still
// exactly one file in this app with an opinion about what Pendi looks like.
//
// **The words are the API's, not this file's.** `title` and `body` arrive
// already written — same categories, same preferences, same quiet hours as the
// device push they are a further audience for — so nothing here rewrites them.
// What this file adds is a door and, where one exists, a verb.
//
// **Nothing ticks.** A plan-block nudge says "in ten minutes" because the API
// wrote that sentence; there is no start instant on the wire to draw as a
// Discord timestamp, and there is nothing here that would need editing later.
//
// ── Why so few buttons ─────────────────────────────────────────────────────
// A nudge can only offer a verb that the wire can actually address, and the
// narrowing that keeps Pendi user ids off this queue takes most of them with it.
// What was checked, and what survived:
//
//   planBlock    → "Start focus" (`pomodoro.ctl` / start) + a door. REAL.
//   comparison   → a door that opens the comparison itself, when an id came.
//                  A tracker comparison sends one; a media comparison still
//                  ships under THIS kind and deliberately does not, so it lands
//                  on `/social`.
//   mediaComparison → a door of its own, on `/social/watch/:id`. Nothing
//                  publishes it yet; the kind and route exist so that publisher
//                  can be switched over. See `nudge-links.ts`, which owns both
//                  routes and the guard that makes the id-less case land.
//   everything else → a door.
//
// Three affordances that would be obvious to reach for do not exist, and each
// is a fact rather than an omission:
//
//   reminder "Done" — `todo.done` takes a TODO id. A reminder's `entityId` is a
//     `reminder`-table id, a different id space with its own route
//     (`PATCH /reminders/:id/dismiss`) and no bot-core action wrapping it. Feeding
//     one to `todo.done` would complete an unrelated to-do or fail; both are
//     worse than no button.
//   mediaRelease "+1 ep" — `playlist.ep` takes a `mediaId`, and a media-release
//     notice carries NO `entityId` at all (its publisher sets only `kind` and a
//     collapse key). There is nothing to address.
//   planBlock "Start focus, on THIS block" — the API's `POST /focus/live/start`
//     accepts a `blockUid`, and `entityId` IS that uid, but bot-core's
//     `pomodoro.ctl` action carries only an op. So the button starts a timer,
//     which is honest and useful, just not tethered to the block.

import { copy, type BotButton, type Reply } from '@pendi/bot-core';
import type { ChatNudgeEnvelope } from '@pendi/events';
import { nudgeUrl } from './nudge-links';

/**
 * The one string this adapter authors, and the only one it should.
 *
 * Every other word in a nudge is either the API's (`title`, `body`) or
 * bot-core's (`copy.track.createButton`). `copy.focus` has labels for pause,
 * resume and stop but none for start — the core never needed one, because a
 * timer is always started by a typed command. A nudge is the first surface that
 * asks for it, so it is written here rather than dropping the single most useful
 * affordance in the feature over one word.
 *
 * **It wants to be `copy.focus.startButton`**, beside the three that already
 * exist, and should move there the moment bot-core can be edited.
 */
export const START_FOCUS_LABEL = 'Start focus';

/** The typed door to every button below, so nothing here is reachable only by
 *  clicking. `/focus start` is the same command `pomodoro.ctl` dispatches. */
const START_FOCUS_COMMAND = '/focus start';

/**
 * Start a focus timer, straight from the nudge that said a block was coming.
 *
 * `pomodoro.ctl` needs no id — the op IS the payload — which is what makes it
 * the one core action a nudge can offer without a target the wire refuses to
 * carry. Primary: it is the thing the message is asking you to do.
 */
function startFocusButton(): BotButton {
  return {
    label: START_FOCUS_LABEL,
    style: 'primary',
    action: { kind: 'pomodoro.ctl', op: 'start' },
    textFallback: START_FOCUS_COMMAND,
  };
}

/**
 * The way back into Pendi, which every nudge gets.
 *
 * A LINK button, so it carries no custom id, needs no session and cannot go
 * stale — it works for somebody whose link lapsed months ago, which is exactly
 * the person most likely to be confused by the message.
 *
 * The label is `copy.track.createButton` ("Open Pendi") rather than something
 * written here, per the rule that copy belongs to the core. That does mean every
 * nudge's door reads the same regardless of where it leads; a `copy.nudge.*`
 * section with a label per destination ("See the comparison", "Open your day")
 * is what this would rather be, and is worth adding when bot-core is open.
 */
function doorButton(url: string): BotButton {
  return {
    label: copy.track.createButton,
    style: 'secondary',
    url,
    // The URL itself: a link button has no command to type, so the fallback is
    // the address, which is the whole of what the button does.
    textFallback: `${copy.track.createButton}: ${url}`,
  };
}

/**
 * The nudge as a reply.
 *
 * `text` carries the complete notice — title and body — because that is the
 * floor every surface can draw and the contract `Reply.text` states. The card
 * then re-says it as an embed, and the renderer folds the two together: it drops
 * the body's first line when it repeats the card's title, so the embed reads as
 * a heading over the notice rather than the heading twice.
 *
 * A titleless nudge gets no card at all. An embed whose title is the empty
 * string is a message Discord may refuse outright, and a refused message shows
 * the person nothing — the same trade `render/renderer.ts` makes everywhere,
 * where a plainer draw always beats no draw.
 */
export function nudgeReply(
  envelope: ChatNudgeEnvelope,
  webOrigin: string,
): Reply {
  const title = envelope.title?.trim() ?? '';
  const body = envelope.body?.trim() ?? '';
  const kind = envelope.data?.kind ?? '';

  const url = nudgeUrl(
    webOrigin,
    kind,
    envelope.data?.entityId,
    envelope.data?.date,
  );

  const actions: BotButton[] = [];
  // The verb first, the door second: a button that DOES something outranks one
  // that merely goes somewhere.
  if (kind === 'planBlock') actions.push(startFocusButton());
  actions.push(doorButton(url));

  const text = [title, body].filter(Boolean).join('\n');
  return {
    text,
    ...(title ? { card: { title } } : {}),
    actions,
  };
}
