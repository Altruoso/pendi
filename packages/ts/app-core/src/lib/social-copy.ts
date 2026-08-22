/**
 * The `fallback` argument every chat, circles and stories call passes to
 * `errorMessage()` — what is said on the failures that carry no reason of their
 * own, which is most of them.
 *
 * A module rather than literals in nine components because `vitest.config.ts`
 * mounts nothing, so a sentence inside a `.svelte` file is a sentence no test
 * can reach. NOT for sharing: every entry has exactly one call site, because
 * naming the act it interrupted is the whole job. `social-copy.test.ts` pins
 * that, the absence of blame, and that each would pass `errorMessage`'s own
 * whitelist.
 */
export const SOCIAL_FALLBACK = {
	/** The composer tile's only control is the ✕, so the invitation names THAT:
	 *  "try again" is good advice under a button that retries and empty words
	 *  under one that removes. Same for the voice note below. */
	attachmentUpload: "That file didn't upload — take it off and pick it again?",
	/** Nothing to re-pick: a note is recorded, not chosen. */
	voiceNoteUpload: "That voice note didn't upload — take it off and record another?",
	openHours: "Your open hours didn't save — give it another go?",
	freeTimeVisibility: "Couldn't update who sees your free time — try again?",
	circlePhoto: "That photo didn't upload — try again?",
	circleCreate: "Couldn't create that circle — try again?",
	/** The photo half of "create a circle with a photo": the circle already
	 *  exists, so this is the description under a headline that says so, never the
	 *  whole message, or the good news goes missing with the bad. */
	circlePhotoLater: "You can add it from the circle's settings any time.",
	/** Resolving WHICH circle a standalone hangout gets planned in (step one). */
	hangoutCircle: "Couldn't set up the circle for this hangout — try again?",
	/** Creating the hangout itself (step two, and the circle's own Plan dialog). */
	hangoutCreate: "Couldn't put that hangout on the calendar — try again?",
	storyPost: "Your story didn't go out — try sharing it again?"
} as const;

/** Takes the shortcode so it reads as the same sentence the success toast does
 *  (`Added :grin: to your library`). */
export const emojiAddFallback = (shortcode: string) =>
	`Couldn't add :${shortcode}: to your library just now.`;
