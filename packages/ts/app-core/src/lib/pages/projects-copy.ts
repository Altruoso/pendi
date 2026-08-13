/**
 * What a failed write to a project step is allowed to say.
 *
 * Every sentence here is a FALLBACK in `errorMessage`'s sense: it is what a
 * person reads when the failure carried no reason worth reading — a 5xx, a
 * dropped connection, a proxy's interstitial, our own framework reading an
 * unmatched route back at us. When the API did author a reason ("Only the
 * project owner can change this."), that reason wins and none of this is shown.
 *
 * It replaces `e.message`, which is not a sentence anybody wrote for a person:
 * a `PendiApiError`'s message is `"Pendi API 409 Conflict for /projects/…: …"`,
 * status line and route included, and the projects page put it under six
 * different toasts.
 *
 * The sentences live in a map rather than inline because six of them spread
 * across six catch blocks is how a voice drifts — one becomes "Something went
 * wrong", nothing notices, and the surface now speaks two languages. A map is
 * something a test can read (`projects-copy.test.ts`), which is the only way
 * copy gets audited after the day it was written.
 *
 * Keyed by the WRITE, not by the widget that starts it: a step's start moves
 * from a timeline grip today and could move from a form tomorrow, and both
 * want the same sentence.
 *
 * Pure and dependency-free on purpose — `vitest.config.ts` runs without
 * SvelteKit's resolution, so the test imports this relatively.
 */
export const STEP_ERROR = {
	/**
	 * Dragging a bar's start grip: the step's not-before date, plus the queue
	 * jump that rides along when it moves earlier.
	 */
	moveStart: "Couldn't move that step's start just now.",
	/** The "Finish by" modal — setting a step's target date, or clearing it. */
	finishDate: "Couldn't change that finish date just now.",
	/** The "Minutes on …" modal — pinning one day's minutes, or unpinning them. */
	dayMinutes: "Couldn't change that day's minutes just now.",
	/** "Back on it" — dropping one of a step's declared break periods. */
	endBreak: "Couldn't end that break just now.",
	/** Dragging a bar's far edge, which declares new effort for the step. */
	effort: "Couldn't change that step's effort just now.",
	/** A board column move, "Mark it done", "Pick it back up". */
	moveStatus: "Couldn't move that step just now."
} as const;
