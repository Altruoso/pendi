// What a button press MEANS, independent of how the platform delivered it.
//
// A pressed button arrives as an opaque string the platform handed back — we
// chose that string when we drew the button (see codec.ts). This union is what
// it decodes to, and it is the whole vocabulary: if a button can't be said in
// these terms, it doesn't exist yet.
//
// Two properties every member here has to keep:
//
// **Stable ids, never snapshots.** A button carries the id of the thing it acts
// on, and the handler re-reads that thing before acting. Buttons outlive the
// message they were drawn on — somebody scrolls back three days and taps — so
// anything cached in the payload is a lie waiting to be told. The exceptions are
// the `nonce` members, and they point at a store entry with a TTL rather than
// at remembered domain state.
//
// **Small.** The payload has to survive a platform's id budget (96 chars here,
// under Discord's 100). Anything that can't is put in the pending store and
// referenced by nonce instead — see `ref` below.

/** Which door `/progress` should walk through. The three are genuinely
 *  different endpoints, not one endpoint with a type tag, so the pick has to
 *  carry which one it meant. */
export type ProgressPickSubject = "pursuit" | "project-step" | "media";

/** How the live timer should move. `start` is here so a card that has gone
 *  quiet can be restarted from the card itself. */
export type PomodoroOp = "start" | "pause" | "resume" | "stop";

/**
 * What a project step's button does.
 *
 * Three verbs on one kind rather than three kinds, because they act on the same
 * pair of ids and differ only in what they say to the same endpoint — a step is
 * addressed by `(projectId, stepId)` in every case, and splitting them would
 * mean three payloads carrying identical fields and three specs re-reading the
 * same row.
 *
 * `reopen` is the way back from `done`, and it exists because marking a step
 * finished is otherwise terminal on this surface: the carousel filters finished
 * steps out, so a one-press button with no confirm would have no card left to
 * correct. The endpoint treats it as a first-class act rather than an
 * exception — `LogProjectStepRequest` takes `done: false` and the service
 * unsets the completion stamp for it.
 */
export type ProjectStepOp = "log" | "done" | "reopen";

export type BotAction =
  /** Complete a to-do. The handler re-reads it first — an already-done to-do
   *  gets a warm acknowledgement, not an error. */
  | { kind: "todo.done"; todoId: string }
  /** Move one tracker by a signed amount — the atomic tap (docs/BOT.md
   *  § "Logging a tracker"). */
  | { kind: "tracker.log"; trackerId: string; delta: number }
  /** Track a media item the user picked out of a search. The search result
   *  itself is too big for a button id, so it lives in the pending store. */
  | { kind: "media.track"; nonce: string }
  /** Mark the next unwatched episode of a tracked title. */
  | { kind: "playlist.ep"; mediaId: string }
  /**
   * Start counting time on a tracked title — promote it to a pursuit.
   *
   * The id, never the promoted shape: the endpoint derives kind, unit and total
   * from the row's own provider metadata, so anything cached here would be this
   * package guessing at an answer the server is about to compute. It is also
   * idempotent on the far side, which is what makes it safe on a button that
   * outlives the message it was drawn on.
   */
  | { kind: "playlist.pursue"; mediaId: string }
  /** A `/progress` target the user chose; opens the amount form. `extra`
   *  carries the project id when `subject` is `project-step`, because a step
   *  is addressed by both. */
  | {
      kind: "progress.pick";
      subject: ProgressPickSubject;
      id: string;
      extra?: string;
    }
  | { kind: "pomodoro.ctl"; op: PomodoroOp }
  /**
   * Clear one reminder off the bell.
   *
   * The id, and a re-read on the far side: a reminder dismissed on a phone
   * between the card being drawn and the button being pressed answers "already
   * cleared" rather than posting a second dismissal at a row that has gone.
   */
  | { kind: "reminder.dismiss"; reminderId: string }
  /**
   * Move one step of a project — log a stretch of time on it, or finish it.
   *
   * Both ids ride along because that is how the endpoint addresses a step
   * (`logProjectStep(projectId, stepId, …)`), and neither can be derived from
   * the other without a second read. How MUCH a `log` is worth is deliberately
   * not here: it is the button's own constant, stated on the button's face, so
   * a payload drawn last week cannot carry a different amount from the one the
   * label promised.
   */
  | {
      kind: "project.step";
      projectId: string;
      stepId: string;
      op: ProjectStepOp;
    }
  /**
   * Answer a hangout — in, or not.
   *
   * A boolean rather than the wire's `"going" | "declined"`, for the same
   * reason `link.unlink` carries `confirmed`: the payload is ours and a
   * two-valued answer costs one character, while a string would put the API's
   * vocabulary inside a button id where a rename becomes a stale-button event.
   */
  | { kind: "hangout.rsvp"; hangoutId: string; going: boolean }
  /**
   * Show another page of a list that didn't fit in one message.
   *
   * `cursor` is OPAQUE to this package — the command that drew the page is the
   * only thing that knows what it says, and core never parses it. That is why
   * there is one `page.turn` rather than one per list: the vocabulary is core's,
   * the grammar inside the cursor belongs to whoever emitted it.
   *
   * `page` is the 1-based page being ASKED FOR, not the one being left. Bound
   * both directions when you draw them: "previous" is `page - 1` only where
   * `page > 1`, and "next" is `page + 1` only where `page < pageCount`.
   *
   * The floor `degrade` applies guarantees the `page` it hands you is a number
   * this codec accepts. It guarantees nothing about a number you derive from
   * it — and page 1 is exactly where every nonsensical input lands, so an
   * unbounded `page - 1` is 0 in the COMMON case, which `decodeAction` refuses.
   * That is the same failure the floor exists to prevent, one step downstream:
   * a button that says it is stale the instant it is drawn.
   *
   * Small, like everything here: the encoding is `1|page.turn|<cursor>|<page>`
   * and the cursor gets whatever the id budget has left. Ask
   * `pageCursorBudget()` for that figure rather than subtracting the fixed part
   * by hand — it measures the real encoding, whereas a number written into
   * prose is one wire-format change away from being wrong, and being wrong here
   * means a cursor one character over budget that silently spills to the store.
   */
  | { kind: "page.turn"; cursor: string; page: number }
  /**
   * Ask to see the positions a "watching together" reading is holding back.
   *
   * **This is the ONE tap the spoiler rule is written around.** A member's
   * position past the viewer's own is "revealed on ask, not at rest"
   * (docs/WATCHING-TOGETHER.md), and this is the ask — nothing is withheld from
   * somebody who wants it, and nothing is volunteered to somebody who does not.
   *
   * The id, and a re-read on the far side, like every button here: the reading
   * is recomputed against the viewer's own frontier as it is NOW, so a tap three
   * days later reveals what is past their spot today rather than what was past
   * it when the button was drawn.
   *
   * **It reveals for one reading and never for a picture.** There is
   * deliberately no field that could carry it into `/compare card`: a card gets
   * published, and a revealed one would put somebody else's number in front of
   * every reader in the room.
   *
   * Not `page.turn` with a flag in the cursor, though the shelf's rows do use
   * that action to OPEN one of these. Turning a page means the same view of a
   * different slice; this is a different view of the same slice, and spelling
   * the second as the first would make the vocabulary lie about what a tap does.
   */
  | { kind: "compare.reveal"; comparisonId: string }
  /** Confirm one previewed change from an AI turn. */
  | { kind: "ai.commit"; nonce: string }
  /** Settle one previewed change without applying it. */
  | { kind: "ai.dismiss"; nonce: string }
  /** Disconnect this platform account. Two steps: the first button asks, the
   *  second (`confirmed`) does it. Nothing destructive is ever one tap. */
  | { kind: "link.unlink"; confirmed: boolean }
  /**
   * An envelope, not a verb.
   *
   * When a real action's encoding would blow the id budget, the action is put
   * in the pending store and this reference is drawn instead. The runtime
   * resolves it back into the real action BEFORE any spec sees it, so no
   * handler ever has to know it happened. An adapter never constructs one.
   */
  | { kind: "ref"; of: BotAction["kind"]; nonce: string };

/** Every action kind, for exhaustiveness checks and the codec's tables. */
export type BotActionKind = BotAction["kind"];
