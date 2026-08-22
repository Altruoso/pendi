// Out of the component so it can be tested: this package's vitest mounts
// nothing, so a rule inside a `.svelte` file is a rule no test can reach.
import { CreateReportRequest } from '@pendi/types';
// Relative, not `$lib/…`: this package's vitest resolves that alias for Svelte
// files only, so a plain module reaching for it here compiles and then fails at
// test time.
import { tooLong } from './form-copy.js';

/**
 * Why the details on a report can't be sent yet, or `null` when they can.
 *
 * The report dialog is not a superform, so nothing on it paints a field error
 * and the API's refusal arrives as one catch-all "try again" — advice that can
 * never come true for a note past the ceiling, told to somebody who has just
 * written out a harassment report. Asked here instead, while the words are still
 * in an editable field, and NOT with a `maxlength` on the textarea, which keeps
 * the first N characters and discards the rest without a word.
 *
 * The bound is READ off the schema the controller enforces, and asked of the
 * TRIMMED text, because that is what `submit` sends.
 */
export function reportNoteError(note: string): string | null {
	const max = CreateReportRequest.shape.note.unwrap().maxLength;
	return max !== null && note.trim().length > max ? tooLong('note', max) : null;
}
