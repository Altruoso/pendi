/**
 * The sentences the projects page falls back to when a step write fails. The pair
 * worth pinning: each still says which write failed, and the wire never gets past
 * it to a person.
 *
 * Every server string quoted below is a real one, grepped out of
 * `apps/pendi/api/src/projects` or produced verbatim by a named piece of
 * infrastructure — a fixture that invents kinder copy than the API sends is testing
 * a product that does not exist.
 */
import { describe, expect, it } from 'vitest';
import { PendiApiError } from '@pendi/client';
import { errorMessage } from '../error-message.js';
import { STEP_ERROR } from './projects-copy.js';

type Write = keyof typeof STEP_ERROR;

const entries = Object.entries(STEP_ERROR) as [Write, string][];

/**
 * A word rather than the whole sentence, so rewording stays free while a fallback
 * that stops naming its write does not. Typed as a TOTAL record, so adding a write
 * without saying what it must name fails `check` rather than skipping the rule.
 */
const NAMES_ITS_WRITE: Record<Write, RegExp> = {
	moveStart: /\bstart\b/,
	finishDate: /\bfinish date\b/,
	dayMinutes: /\bminutes\b/,
	endBreak: /\bbreak\b/,
	effort: /\beffort\b/,
	moveStatus: /\bmove\b.*\bstep\b/
};

/** The machine's nouns and the alarm DESIGN.md rules out. `errorMessage` keeps the
 *  API's version of this out of a toast; nothing but a test keeps OURS out. */
const NOT_OUR_VOICE =
	/\b(error|fail|failed|failure|invalid|unable|exception|api|http|status|null|undefined|oops|sorry)\b|went wrong|!/i;

describe('STEP_ERROR', () => {
	it('names the write it stands in for', () => {
		for (const [write, sentence] of entries) {
			expect(sentence, write).toMatch(NAMES_ITS_WRITE[write]);
		}
	});

	it('speaks in Pendi’s voice, not the machine’s', () => {
		for (const [write, sentence] of entries) {
			expect(sentence, write).not.toMatch(NOT_OUR_VOICE);
			// A finished sentence, not a fragment or a shout.
			expect(sentence, write).toMatch(/^[A-Z].*\.$/s);
		}
	});

	it('gives every write its own sentence', () => {
		// Two writes sharing a sentence would tell a person the wrong thing failed.
		expect(new Set(entries.map(([, s]) => s)).size).toBe(entries.length);
	});
});

describe('what a failed step write says', () => {
	/** What `updateProjectStep` really sends a non-owner. */
	const notYours = new PendiApiError(
		403,
		'Pendi API 403 Forbidden for /projects/p1/steps/s1: Only the project owner can change this. Steps you have picked up can be moved and resized.',
		{
			detail:
				'Only the project owner can change this. Steps you have picked up can be moved and resized.'
		}
	);

	/** Nest answers a route it does not have by reading the route back, which is what
	 *  a client one version ahead of its API gets for a few minutes of a rollout. */
	const routeReadBack = new PendiApiError(
		404,
		'Pendi API 404 Not Found for /projects/p1/steps/s1: Cannot PATCH /api/projects/p1/steps/s1',
		{ detail: 'Cannot PATCH /api/projects/p1/steps/s1' }
	);

	/** Cloudflare's interstitial, which the client copies 300 characters of. */
	const interstitial = new PendiApiError(
		502,
		'Pendi API 502 Bad Gateway for /projects/p1/steps/s1: <!DOCTYPE html><html lang="en-US"><head><title>pendi.io | 502: Bad gateway</title>',
		{}
	);

	const offline = new TypeError('Failed to fetch');

	it('says which write failed when the failure has nothing to say', () => {
		for (const [write, sentence] of entries) {
			for (const e of [routeReadBack, interstitial, offline]) {
				expect(errorMessage(e, sentence), write).toBe(sentence);
			}
		}
	});

	it('stands aside for a reason the person can act on', () => {
		// The fallbacks are the FLOOR, not a gag.
		for (const [write, sentence] of entries) {
			expect(errorMessage(notYours, sentence), write).toBe(
				'Only the project owner can change this. Steps you have picked up can be moved and resized.'
			);
		}
	});
});
