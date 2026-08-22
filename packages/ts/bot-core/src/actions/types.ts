// What a button press MEANS, independent of how the platform delivered it —
// what codec.ts's opaque string decodes to, and the whole vocabulary: a button
// that cannot be said in these terms does not exist yet.
//
// Two properties every member has to keep:
//
// **Stable ids, never snapshots.** Buttons outlive the message they were drawn
// on — somebody scrolls back three days and taps — so anything cached in the
// payload is a lie waiting to be told. The `nonce` members are the exception,
// and they point at a store entry with a TTL rather than at domain state.
//
// **Small**, because the payload has to survive a platform's id budget (96
// chars here, under Discord's 100). Anything that cannot goes in the pending
// store and is referenced by `ref` below.

/** Which door `/progress` walks through. Three genuinely different endpoints,
 *  not one with a type tag, so the pick carries which it meant. */
export type ProgressPickSubject = "pursuit" | "project-step" | "media";

/** How the live timer should move. `start` is here so a card that has gone
 *  quiet can be restarted from the card itself. */
export type PomodoroOp = "start" | "pause" | "resume" | "stop";

/** What a project step's button does. Three verbs on ONE kind, because all
 *  three address a step by `(projectId, stepId)` and differ only in what they
 *  say to the same endpoint. `reopen` is the way back from `done`, which is
 *  otherwise terminal on this surface — the carousel filters finished steps
 *  out, leaving a one-press button no card to correct. */
export type ProjectStepOp = "log" | "done" | "reopen";

export type BotAction =
  /** Complete a to-do. The handler re-reads first, so an already-done to-do
   *  gets an acknowledgement rather than an error. */
  | { kind: "todo.done"; todoId: string }
  /** Move one tracker by a signed amount — the atomic tap (docs/BOT.md
   *  § "Logging a tracker"). */
  | { kind: "tracker.log"; trackerId: string; delta: number }
  /** Track a media item picked out of a search. The hit is too big for a button
   *  id, so it lives in the pending store. */
  | { kind: "media.track"; nonce: string }
  /** Mark the next unwatched episode of a tracked title. */
  | { kind: "playlist.ep"; mediaId: string }
  /** Start counting time on a tracked title. The id, never the promoted shape:
   *  the endpoint DERIVES kind, unit and total from the row's provider
   *  metadata. Idempotent on the far side, which is what makes it safe on a
   *  button that outlives its message. */
  | { kind: "playlist.pursue"; mediaId: string }
  /** A `/progress` target, opening the amount form. `extra` carries the project
   *  id when `subject` is `project-step`, a step being addressed by both. */
  | {
      kind: "progress.pick";
      subject: ProgressPickSubject;
      id: string;
      extra?: string;
    }
  | { kind: "pomodoro.ctl"; op: PomodoroOp }
  /** Clear one reminder off the bell. Re-read on the far side, so one dismissed
   *  on a phone since the card was drawn answers "already cleared" rather than
   *  posting a second dismissal at a row that has gone. */
  | { kind: "reminder.dismiss"; reminderId: string }
  /** Move one step of a project. Both ids ride along because that is how the
   *  endpoint addresses a step and neither derives from the other without a
   *  second read. **How MUCH a `log` is worth is deliberately not here** — it
   *  is the button's own constant, stated on its face, so a payload drawn last
   *  week cannot carry a different amount from the one the label promised. */
  | {
      kind: "project.step";
      projectId: string;
      stepId: string;
      op: ProjectStepOp;
    }
  /** Answer a hangout. A boolean rather than the wire's `"going" | "declined"`:
   *  a string puts the API's vocabulary inside a button id, where a rename
   *  becomes a stale-button event. */
  | { kind: "hangout.rsvp"; hangoutId: string; going: boolean }
  /**
   * Show another page of a list that didn't fit in one message.
   *
   * `cursor` is OPAQUE to this package — the command that drew the page is the
   * only thing that knows what it says. That is why there is one `page.turn`
   * rather than one per list.
   *
   * `page` is the 1-based page being ASKED FOR, not the one being left, and it
   * is the DRAWER's job to bound it both directions: `degrade`'s floor
   * guarantees the `page` you are handed and nothing about one you derive, so
   * an unbounded `page - 1` is 0 in the common case — which `decodeAction`
   * refuses, giving a button that is stale the instant it is drawn.
   *
   * Ask `pageCursorBudget()` for how much room a cursor has rather than
   * subtracting the fixed part of `1|page.turn|<cursor>|<page>` by hand: it
   * measures the real encoding, and one character over silently spills to the
   * store.
   */
  | { kind: "page.turn"; cursor: string; page: number }
  /**
   * Ask to see the positions a "watching together" reading is holding back —
   * **the ONE tap the spoiler rule is written around.** Past the viewer's own
   * frontier, a position is "revealed on ask, not at rest"
   * (docs/WATCHING-TOGETHER.md), and this is the ask.
   *
   * Recomputed against the viewer's frontier as it is NOW, so a tap three days
   * later reveals what is past their spot today.
   *
   * **It reveals for one reading and never for a picture.** There is
   * deliberately no field that could carry it into `/compare card`: a card gets
   * published, and a revealed one puts somebody else's number in front of every
   * reader in the room.
   *
   * Not `page.turn` with a flag in the cursor: turning a page is the same view
   * of a different slice, and this is a different view of the same slice.
   */
  | { kind: "compare.reveal"; comparisonId: string }
  /** Confirm one previewed change from an AI turn. */
  | { kind: "ai.commit"; nonce: string }
  /** Settle one previewed change without applying it. */
  | { kind: "ai.dismiss"; nonce: string }
  /** Disconnect this platform account. Two steps: the first button asks, the
   *  second (`confirmed`) does it. Nothing destructive is ever one tap. */
  | { kind: "link.unlink"; confirmed: boolean }
  /** An envelope, not a verb: an action whose encoding would blow the id budget
   *  goes in the pending store and this is drawn instead. The runtime resolves
   *  it back BEFORE any spec sees it, so no handler knows it happened, and an
   *  adapter never constructs one. */
  | { kind: "ref"; of: BotAction["kind"]; nonce: string };

/** Every action kind, for exhaustiveness checks and the codec's tables. */
export type BotActionKind = BotAction["kind"];
