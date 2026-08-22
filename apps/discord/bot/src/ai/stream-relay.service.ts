// The `ReplyPort` this adapter hands the runtime: one Discord message that
// becomes the answer. Every command uses it; only the AI turn exercises it,
// producing a run of `update`s and then a `finish`.
//
// **A rate guard, not a second throttle.** `@pendi/bot-core` already coalesces
// the turn's frames for readability; this is about **Discord's budget of five
// requests per five seconds on an interaction webhook**, and it stays even so,
// because the core can flush an extra frame the moment a tool finishes and a
// guard living where the limit lives cannot be lost if the core's interval
// changes. It coalesces — a superseded frame is dropped, never queued — and
// never delays `finish`.
//
// **A rollover, never a truncation.** A turn can outgrow 2000 characters
// mid-sentence, and the current message is then sealed at a SENTENCE BOUNDARY
// with the answer continuing in a new one, so the reader sees a paragraph break
// rather than a cliff. What has been sealed is remembered exactly, so the next
// frame edits only the tail.

import type {
  PendingActionStore,
  Reply,
  ReplyCapabilities,
  ReplyPort,
} from '@pendi/bot-core';
import { cutAtBoundary, repairFences } from '../render/chunk';
import { renderReply, type DiscordMessage } from '../render/renderer';

/** Discord allows five webhook requests per five seconds. One a second is the
 *  fast end of comfortable, and leaves room for the follow-ups a finish
 *  sends. */
export const EDIT_INTERVAL_MS = 1000;

/** Seal a message at 1900 rather than at Discord's 2000. The headroom is for
 *  the frame arriving AFTER the decision: the core hands over a complete
 *  rendering each time, and a limit at the maximum would seal, then immediately
 *  seal again for the few characters that pushed it over. */
export const ROLLOVER_LIMIT = 1900;

/** A blank message still has to say something to exist. */
const ZERO_WIDTH_SPACE = '​';

/** Where a relay's messages go. Three verbs, because a streamed answer is not
 *  one message: the one being edited, moving to a new one when it fills, and
 *  the extras a finished reply brings with it. */
export interface RelayTarget {
  /** Replace the message this response currently owns. */
  edit(message: DiscordMessage): Promise<void>;
  /** Send a new message and make it the one `edit` targets from now on. */
  continueWith(message: DiscordMessage): Promise<void>;
  /** Send a message that belongs to the answer and is never edited again. */
  send(message: DiscordMessage): Promise<void>;
}

export interface StreamRelayOptions {
  target: RelayTarget;
  caps: ReplyCapabilities;
  store: PendingActionStore;
  /** Set ONLY when the caller can still open a modal — Discord requires one to
   *  be the first acknowledgement. Present, the relay stays SILENT for a reply
   *  asking for a form, since sending the text would put the same question on
   *  screen twice. Absent, the reply is sent as a message and nothing is lost,
   *  `Reply.text` always carrying the complete answer. */
  modalId?: string;
  /** Passed through to the renderer for the case where a form has to become
   *  words — see `RenderOptions.formNote`. */
  formNote?: string;
  now?: () => number;
}

export class StreamRelay implements ReplyPort {
  private readonly target: RelayTarget;
  private readonly caps: ReplyCapabilities;
  private readonly store: PendingActionStore;
  private readonly modalId: string | undefined;
  private readonly formNote: string | undefined;
  private readonly now: () => number;

  /** The exact prefix already sealed into earlier messages. A STRING rather
   *  than an index, because it is also the check that the text still starts the
   *  way we remember. */
  private committed = '';
  /** Whether the sealed prefix ends inside a code fence. Carried BETWEEN
   *  frames, so a block spanning a rollover keeps its opening line. */
  private fenceOpen = false;
  private pending: Reply | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastEditMs = Number.NEGATIVE_INFINITY;
  /** Serialises emissions: renders are async (a button may spill to the store),
   *  so without a chain an older frame can land after a newer one. */
  private chain: Promise<void> = Promise.resolve();
  private finished = false;

  constructor(opts: StreamRelayOptions) {
    this.target = opts.target;
    this.caps = opts.caps;
    this.store = opts.store;
    this.modalId = opts.modalId;
    this.formNote = opts.formNote;
    this.now = opts.now ?? Date.now;
  }

  /** Offer an intermediate frame. Resolves as soon as it is ACCEPTED, not when
   *  it lands: the caller is consuming a token stream, and blocking on an HTTP
   *  round trip makes the model wait for Discord. */
  update(reply: Reply): Promise<void> {
    if (this.finished) return Promise.resolve();
    this.pending = reply;
    const since = this.now() - this.lastEditMs;
    if (since >= EDIT_INTERVAL_MS) {
      this.flush(false);
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.flush(false);
      }, EDIT_INTERVAL_MS - since);
    }
    return Promise.resolve();
  }

  /** The answer. Terminal and awaited — the frame that has to LAND, so unlike
   *  an update it is never coalesced, delayed or swallowed. */
  async finish(reply: Reply): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    this.clearTimer();
    this.pending = undefined;
    await this.chain;
    await this.emit(reply, true);
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private flush(final: boolean): void {
    this.clearTimer();
    const reply = this.pending;
    if (!reply) return;
    this.pending = undefined;
    this.lastEditMs = this.now();
    this.chain = this.chain
      .then(() => this.emit(reply, final))
      .catch(() => {
        // A dropped intermediate frame costs nothing — every frame is a
        // complete rendering of the turn so far, and `finish` carries the same
        // content. Failing the turn over one is how a transient edit error
        // becomes a person staring at "Thinking…" forever.
      });
  }

  /** Draw one frame, sealing and continuing as many times as it has outgrown a
   *  single message. */
  private async emit(reply: Reply, final: boolean): Promise<void> {
    const { sealedParts, tail, sealed } = this.split(reply.text);

    // Close a code fence a rollover landed inside, and reopen it on the next
    // message. The state has to survive BETWEEN frames: sealed text is never
    // re-rendered, so a frame beginning outside a fence and one beginning
    // inside produce different correct answers for the same tail.
    const sealedRepair = repairFences(sealedParts, this.fenceOpen);
    const tailRepair = repairFences([tail], sealedRepair.open);

    // Render only the TAIL, so the text is split in exactly one place: the
    // card, the buttons and the follow-ups belong to the message the answer
    // ENDS in, not to a paragraph three messages back.
    const rendered = await renderReply(
      { ...reply, text: tailRepair.repaired[0] ?? tail },
      this.caps,
      this.store,
      {
        ...(final && this.modalId ? { modalId: this.modalId } : {}),
        ...(this.formNote ? { formNote: this.formNote } : {}),
      },
    );

    // A modal is not a message. The caller opens it instead.
    if (rendered.modal) return;

    const messages: DiscordMessage[] = [
      ...sealedRepair.repaired.map((content) => ({
        content,
        embeds: [],
        components: [],
      })),
      rendered.primary,
    ];

    for (const [i, message] of messages.entries()) {
      // The first edits the one we already own; each after it is a
      // continuation, and becomes the message the next frame will edit.
      if (i === 0) await this.target.edit(message);
      else await this.target.continueWith(message);
    }

    // Only once every send has LANDED: a seal recorded through a failed edit is
    // text no message shows and no later frame will send again. The fence state
    // moves with it, and only past the sealed text — the tail is redrawn from
    // scratch on every frame.
    this.committed += sealed;
    this.fenceOpen = sealedRepair.open;

    if (!final) return;
    for (const followUp of rendered.followUps) {
      await this.target.send(followUp);
    }
  }

  /** Split the running text into the messages this frame occupies.
   *  `sealedParts` are finished and never edited again; `tail` stays editable.
   *  `sealed` is the RAW prefix newly finished, so `committed` remains an exact
   *  prefix rather than a trimmed approximation drifting a space per cut. */
  private split(text: string): {
    sealedParts: string[];
    tail: string;
    sealed: string;
  } {
    // Text that no longer starts the way we remember means the turn rewrote
    // itself — an error frame replacing the prose. Showing all of it again is a
    // repetition; a slice of the wrong string would be nonsense.
    let rest = text.startsWith(this.committed)
      ? text.slice(this.committed.length)
      : text;

    const sealedParts: string[] = [];
    let sealed = '';
    for (;;) {
      const cut = cutAtBoundary(rest, ROLLOVER_LIMIT);
      if (!cut) break;
      sealedParts.push(cut.head);
      sealed += rest.slice(0, cut.consumed);
      rest = rest.slice(cut.consumed);
    }

    const trimmed = rest.trim();
    // The editable message always exists, even where the text ended exactly on
    // a seam — the next frame has to have something to edit.
    const tail =
      trimmed || (sealedParts.length > 0 ? ZERO_WIDTH_SPACE : trimmed);
    return { sealedParts, tail, sealed };
  }
}
