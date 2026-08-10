/**
 * What chat, circles and stories say when a failed call has nothing sayable of
 * its own.
 *
 * Every string here is the `fallback` argument to `errorMessage()`. That helper
 * decides WHETHER the wire may speak — it refuses a proxy's HTML, our own
 * framework reading a route back, a dropped connection, a serialized validation
 * array — and this decides what is said when it may not. Which is most of the
 * time: the reasons a person can act on are the handful the API writes by hand,
 * and everything else is machinery. So this half is the half a person actually
 * meets, and the sites it covers used to answer with `err.message`, i.e. with
 * the machinery.
 *
 * Three rules hold across the record, and the tests beside it pin all three:
 *
 *  1. **Each names the act it interrupted.** "Something went wrong" tells a
 *     person only that they are not imagining it. Which upload, which hangout,
 *     which circle is the difference between a dead end and a next move — so no
 *     two entries here are the same sentence, and a site that cannot say what it
 *     was doing has not finished being written.
 *  2. **No blame and no alarm.** Nothing here tells a person they broke
 *     something, and nothing raises its voice: the thing that did not happen,
 *     said plainly, then the way back to it.
 *  3. **Each would pass the helper's own whitelist** — no route, no status
 *     phrase, opening on a letter. Pendi's voice clearing the filter Pendi
 *     points at the server is not a coincidence worth leaving untested: the
 *     filter is a description of what a sentence for a person looks like, and a
 *     fallback that fails it was written for a machine.
 *
 * A module rather than ten literals in nine components, for one blunt reason:
 * `vitest.config.ts` deliberately runs without the SvelteKit plugin and mounts
 * nothing, so a sentence inside a `.svelte` file is a sentence no test can
 * reach, and these sentences ARE the behaviour on every failure that carries no
 * reason. Not for sharing: every entry below has exactly one call site, which
 * is what rule 1 asks for and what the test next door pins. Sibling surfaces
 * that never met are why `form-copy.ts` is shared; this one is a module so it
 * can be read by a test, and nothing more.
 */
export const SOCIAL_FALLBACK = {
	/**
	 * A paperclip attachment that failed to upload, shown on its composer tile.
	 *
	 * The tile's only control is the ✕, so the invitation names THAT: "try again"
	 * is good advice under a button that retries and empty words under one that
	 * removes. (This is also why the two tiles do not end the way the rest of the
	 * record does — a sentence should not offer a move the surface can't make.)
	 */
	attachmentUpload: "That file didn't upload — take it off and pick it again?",
	/** A recorded voice note that failed to upload, shown on its composer tile.
	 *  Same ✕, but nothing to re-pick: a note is recorded, not chosen. */
	voiceNoteUpload: "That voice note didn't upload — take it off and record another?",
	/** Saving the weekly / one-time windows in the open-hours editor. */
	openHours: "Your open hours didn't save — give it another go?",
	/** Any change to who sees your free time: everyone, a person, an expiry. */
	freeTimeVisibility: "Couldn't update who sees your free time — try again?",
	/** Uploading a circle's photo from the circle's own settings. */
	circlePhoto: "That photo didn't upload — try again?",
	/** Creating a circle from the create-circle form. */
	circleCreate: "Couldn't create that circle — try again?",
	/**
	 * The photo half of "create a circle with a photo". The circle already
	 * exists by then, so this is the description under a headline that says so —
	 * never the whole message, or the good news goes missing with the bad.
	 */
	circlePhotoLater: "You can add it from the circle's settings any time.",
	/** Resolving WHICH circle a standalone hangout gets planned in (step one). */
	hangoutCircle: "Couldn't set up the circle for this hangout — try again?",
	/** Creating the hangout itself (step two, and the circle's own Plan dialog). */
	hangoutCreate: "Couldn't put that hangout on the calendar — try again?",
	/** Publishing a story: the media upload and the finalize behind it. */
	storyPost: "Your story didn't go out — try sharing it again?"
} as const;

/**
 * Failing to copy someone else's custom emoji into your own library.
 *
 * Named the way the success toast names it (`Added :grin: to your library`), so
 * both endings of one tap read as the same sentence answered two ways. It takes
 * the shortcode rather than sitting in the record above for that reason alone —
 * "that emoji" would have done, and would have said less than the tap already
 * showed.
 */
export const emojiAddFallback = (shortcode: string) =>
	`Couldn't add :${shortcode}: to your library just now.`;
