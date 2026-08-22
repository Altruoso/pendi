// One nudge, as a core `Reply` — which `render/renderer.ts` then draws. This
// file decides the SHAPE; that one owns every limit, so a nudge inherits the
// clamping, the embed packing, the action-id spill and the timestamp expansion
// for free.
//
// **The words are the API's, not this file's.** `title` and `body` arrive
// already written, with the same categories, preferences and quiet hours as the
// device push they are a further audience for. This file adds a door and, where
// one exists, a verb.
//
// **Nothing ticks**: there is no start instant on the wire to draw as a Discord
// timestamp, and nothing here would need editing later.
//
// **A nudge can only offer a verb the wire can address**, and the narrowing that
// keeps Pendi user ids off this queue takes most of them. Three that would be
// obvious to reach for do not exist, each a fact rather than an omission:
//
//   reminder "Done" — `todo.done` takes a TODO id, and a reminder's `entityId`
//     is a `reminder`-table id with its own route and no bot-core action
//     wrapping it. Feeding one to `todo.done` completes an unrelated to-do.
//   mediaRelease "+1 ep" — `playlist.ep` takes a `mediaId`, and a media-release
//     notice carries NO `entityId` at all. There is nothing to address.
//   planBlock "Start focus, on THIS block" — `POST /focus/live/start` accepts a
//     `blockUid` and `entityId` IS that uid, but `pomodoro.ctl` carries only an
//     op. So the button starts a timer, untethered to the block.

import { copy, type BotButton, type Reply } from '@pendi/bot-core';
import type { ChatNudgeEnvelope } from '@pendi/events';
import { nudgeUrl } from './nudge-links';

/** The one string this adapter authors, and the only one it should. `copy.focus`
 *  has pause, resume and stop but no START, because the core never needed one —
 *  a timer is always started by a typed command. **TODO: it wants to be
 *  `copy.focus.startButton`**, beside the three that exist. */
export const START_FOCUS_LABEL = 'Start focus';

/** The typed door, so nothing here is reachable only by clicking. The same
 *  command `pomodoro.ctl` dispatches. */
const START_FOCUS_COMMAND = '/focus start';

/** Start a focus timer, straight from the nudge that said a block was coming.
 *  `pomodoro.ctl` needs no id — the op IS the payload — which makes it the one
 *  core action a nudge can offer without a target the wire refuses to carry. */
function startFocusButton(): BotButton {
  return {
    label: START_FOCUS_LABEL,
    style: 'primary',
    action: { kind: 'pomodoro.ctl', op: 'start' },
    textFallback: START_FOCUS_COMMAND,
  };
}

/**
 * The way back into Pendi, which every nudge gets. A LINK button, so it carries
 * no custom id, needs no session and cannot go stale — it works for somebody
 * whose link lapsed months ago, which is the person most likely to be confused
 * by the message.
 *
 * **NOTE: every nudge's door reads the same regardless of where it leads**,
 * because the label is the core's. A `copy.nudge.*` section with a label per
 * destination is what this wants to be.
 */
function doorButton(url: string): BotButton {
  return {
    label: copy.track.createButton,
    style: 'secondary',
    url,
    // A link button has no command to type, so the fallback is the address —
    // the whole of what the button does.
    textFallback: `${copy.track.createButton}: ${url}`,
  };
}

/**
 * The nudge as a reply. `text` carries the complete notice, which is the floor
 * every surface can draw; the card re-says it, and the renderer drops the
 * body's first line where it repeats the card's title.
 *
 * **A titleless nudge gets no card at all**: an embed whose title is the empty
 * string is a message Discord may refuse outright, and a refused message shows
 * the person nothing.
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
