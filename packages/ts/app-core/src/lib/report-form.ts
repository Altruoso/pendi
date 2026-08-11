// The report dialog's one judgement, kept out of the component so it can be
// tested — this package's vitest mounts nothing, so a rule written inside a
// `.svelte` file is a rule no test can hold to account.
import { CreateReportRequest } from '@pendi/types';
// Relative, not `$lib/…`: this package's vitest resolves that alias for Svelte
// files only, so a plain module reaching for it here compiles and then fails at
// test time.
import { tooLong } from './form-copy.js';

/**
 * Why the details on a report can't be sent yet, or `null` when they can.
 *
 * The report dialog is not a superform — it holds a reason and a note in plain
 * state and posts them — so nothing on it paints a field error, and the API's
 * refusal arrives as one catch-all "Couldn't send the report. Please try again."
 * For a note past the ceiling that sentence is advice that can never come true:
 * the same words fail the same way every time, and someone who has just written
 * out a harassment report is told to retry until they give up and lose it.
 *
 * So the ceiling is asked here instead, while the words are still in a field
 * they can edit. Taking the whole paste and saying it is long leaves those words
 * intact and lets the PERSON choose which of them matter — which a `maxlength`
 * on the textarea could not do, because it keeps the first N and discards the
 * rest without a word.
 *
 * The bound is READ off `CreateReportRequest.note`, the schema the controller
 * enforces, so this cannot come to disagree with the server; and it is asked of
 * the TRIMMED text because that is what `submit` actually sends.
 */
export function reportNoteError(note: string): string | null {
	const max = CreateReportRequest.shape.note.unwrap().maxLength;
	return max !== null && note.trim().length > max ? tooLong('note', max) : null;
}
