/**
 * What a failed journal attachment is allowed to say — fallbacks in
 * `errorMessage`'s sense, read only when the failure carried no reason of its own.
 *
 * TWO sentences, because the two acts are different: told "couldn't add", a person
 * who pressed Replace looks for a file that was never being added, while the block
 * they were replacing sits there unchanged and unmentioned.
 *
 * Dependency-free so the test can import it without SvelteKit.
 */
export const JOURNAL_ERROR = {
	/** The toolbar's Add — a new image or video into the entry. */
	attachFile: "Couldn't add that file to your entry just now.",
	/** Replace on an existing media chip — the block stays, its file swaps. */
	replaceFile: "Couldn't swap that file just now."
} as const;
