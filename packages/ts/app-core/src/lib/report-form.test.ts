import { describe, expect, it } from 'vitest';
import { CreateReportRequest } from '@pendi/types';
import { reportNoteError } from './report-form.js';
import { tooLong } from './form-copy.js';

const A_REPORT = { kind: 'message', targetId: 'msg1', reason: 'harassment' } as const;
const MAX = CreateReportRequest.shape.note.unwrap().maxLength;

describe('reportNoteError', () => {
	it('takes any note the request would take, including none at all', () => {
		expect(reportNoteError('')).toBeNull();
		expect(reportNoteError('   ')).toBeNull();
		expect(reportNoteError('They keep messaging me after I asked them to stop.')).toBeNull();
	});

	// The report dialog holds its note in plain state and posts it — no superform,
	// so no field errors, and the API's 400 reaches the person as one catch-all
	// "Couldn't send the report. Please try again." A note past the ceiling would
	// fail that way every time, so "try again" is advice that can never come true
	// and the whole report is lost to a retry loop. Removing the `maxlength`
	// without this guard would have created exactly that.
	it('refuses a note past the ceiling, while the words can still be edited', () => {
		expect(MAX).not.toBeNull();
		const over = 'x'.repeat(MAX! + 1);
		expect(reportNoteError(over)).toBe(tooLong('note', MAX!));
		// And the request really would have been refused — this is the post that
		// would have come back 400 with nothing on screen to explain it.
		expect(CreateReportRequest.safeParse({ ...A_REPORT, note: over }).success).toBe(false);
	});

	it('accepts a note exactly at the ceiling', () => {
		const exact = 'x'.repeat(MAX!);
		expect(reportNoteError(exact)).toBeNull();
		expect(CreateReportRequest.safeParse({ ...A_REPORT, note: exact }).success).toBe(true);
	});

	// `submit` sends `note.trim()`, so the guard has to judge the trimmed text:
	// judging the raw string would refuse a note the API would have taken, over
	// whitespace nobody typed on purpose — and judging past the trim would let one
	// through that it would not.
	it('judges the text that is actually sent, not the raw string', () => {
		const exact = 'x'.repeat(MAX!);
		expect(reportNoteError(`  ${exact}\n`)).toBeNull();
		expect(
			CreateReportRequest.safeParse({ ...A_REPORT, note: `  ${exact}\n`.trim() }).success
		).toBe(true);
		// One character over is still over, however much whitespace surrounds it.
		expect(reportNoteError(`  ${'x'.repeat(MAX! + 1)}  `)).toBe(tooLong('note', MAX!));
	});

	// The number is read off the schema the controller enforces, never typed here.
	// A ceiling copied into the UI is a ceiling that will one day be two different
	// numbers, and the copy is always the one the person is standing on.
	it('states the ceiling the wire states', () => {
		expect(reportNoteError('x'.repeat(MAX! + 1))).toContain(String(MAX));
	});
});
