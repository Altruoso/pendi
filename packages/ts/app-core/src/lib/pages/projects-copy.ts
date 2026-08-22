/**
 * What a failed write to a project step is allowed to say. Every sentence is a
 * FALLBACK in `errorMessage`'s sense — read only when the failure carried no
 * reason of its own, because an API-authored reason wins over all of it.
 *
 * A map rather than six inline strings, because a test can read a map
 * (`projects-copy.test.ts`); keyed by the WRITE rather than by the widget that
 * starts it, since a step's start moves from a timeline grip today and could move
 * from a form tomorrow. Dependency-free so that test can import it without
 * SvelteKit.
 */
export const STEP_ERROR = {
	/** A bar's start grip: the step's not-before date, plus the queue jump that
	 *  rides along when it moves earlier. */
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
