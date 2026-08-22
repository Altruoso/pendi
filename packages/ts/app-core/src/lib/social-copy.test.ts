import { describe, expect, it } from 'vitest';
import { PendiApiError } from '@pendi/client';
import { errorMessage } from './error-message.js';
import { SOCIAL_FALLBACK, emojiAddFallback } from './social-copy.js';

/**
 * The sentences chat, circles and stories say when a failed call says nothing.
 * `error-message.test.ts` pins the other half — WHICH server text is allowed
 * through — and every one of its refusals ends here, where the fallback is the
 * ENTIRE message.
 *
 * The fixtures are real: the API strings are grepped out of `apps/pendi/api/src`,
 * and the machine ones are produced verbatim by Nest's 404 handler, Cloudflare in
 * front of pendi.io, and `fetch` itself.
 */

/** The word that proves each entry names its own site. */
const NAMES_ITS_SUBJECT: Record<keyof typeof SOCIAL_FALLBACK, RegExp> = {
	attachmentUpload: /file/i,
	voiceNoteUpload: /voice note/i,
	openHours: /open hours/i,
	freeTimeVisibility: /free time/i,
	circlePhoto: /photo/i,
	circleCreate: /circle/i,
	circlePhotoLater: /circle's settings/i,
	hangoutCircle: /hangout/i,
	hangoutCreate: /hangout/i,
	storyPost: /story/i
};

const entries = Object.entries(SOCIAL_FALLBACK) as [keyof typeof SOCIAL_FALLBACK, string][];

describe('the social fallbacks themselves', () => {
	it('each names the act it interrupted', () => {
		// The map is keyed on the record's own type, so a new fallback cannot be
		// added without deciding what it is about: that is a type error, not a
		// silent gap in a test that iterates whatever it finds.
		for (const [key, sentence] of entries) {
			expect(sentence, key).toMatch(NAMES_ITS_SUBJECT[key]);
		}
	});

	it('says it once, per site, and never twice', () => {
		expect(new Set(Object.values(SOCIAL_FALLBACK)).size).toBe(entries.length);
	});

	it('never blames and never raises its voice', () => {
		// "Failed" / "Error" / "Invalid" are the machine's words for the machine's
		// trouble, and an exclamation mark on a refusal is the app shouting at
		// somebody whose only mistake was tapping a button (DESIGN.md).
		for (const [key, sentence] of entries) {
			expect(sentence, key).not.toMatch(/\b(error|failed|failure|invalid|denied|forbidden)\b/i);
			expect(sentence, key).not.toContain('!');
		}
	});

	it('would pass the whitelist it points at the server', () => {
		// A fallback that failed `readable()` would be a surface writing the very thing
		// it refuses to relay.
		for (const [key, sentence] of entries) {
			expect(errorMessage({ detail: sentence, status: 400 }, 'SENTINEL'), key).toBe(sentence);
		}
	});
});

describe('what a social surface says when the wire has nothing sayable', () => {
	it('answers our own framework 404 — the route read back — with the act', () => {
		// Version skew: a deploy ahead of the API calls a route that does not exist
		// yet, and Nest's built-in handler answers with `Cannot ${method} ${url}`.
		const e = new PendiApiError(
			404,
			'Pendi API 404 Not Found for /circles/c1/icon: Cannot POST /api/circles/c1/icon',
			{ detail: 'Cannot POST /api/circles/c1/icon' }
		);
		const out = errorMessage(e, SOCIAL_FALLBACK.circlePhoto);
		expect(out).toBe(SOCIAL_FALLBACK.circlePhoto);
		expect(out).not.toMatch(/circles\/c1/);
	});

	it('answers a proxy interstitial with the act', () => {
		// pendi.io sits behind Cloudflare, which answers a 5xx with HTML; the client
		// cannot parse it as JSON and copies 300 characters of it into the message.
		const html = '<!DOCTYPE html>\n<html><head><title>502 Bad Gateway</title></head><body>…';
		const e = new PendiApiError(502, `Pendi API 502 Bad Gateway for /messages: ${html}`);
		const out = errorMessage(e, SOCIAL_FALLBACK.attachmentUpload);
		expect(out).toBe(SOCIAL_FALLBACK.attachmentUpload);
		expect(out).not.toMatch(/</);
	});

	it('answers a dropped connection with the act', () => {
		expect(errorMessage(new TypeError('Failed to fetch'), SOCIAL_FALLBACK.storyPost)).toBe(
			SOCIAL_FALLBACK.storyPost
		);
	});

	it('answers a serialized validation array with the act', () => {
		// `BadRequestException(parsed.error.issues)` — the shape every zod-guarded
		// route throws. The client stringifies the array into `detail`.
		const issues = JSON.stringify([
			{ code: 'too_big', path: ['caption'], message: 'Too big: expected string' }
		]);
		const e = new PendiApiError(400, `Pendi API 400 Bad Request for /stories/finalize: ${issues}`, {
			detail: issues
		});
		const out = errorMessage(e, SOCIAL_FALLBACK.storyPost);
		expect(out).toBe(SOCIAL_FALLBACK.storyPost);
		expect(out).not.toMatch(/[[{]/);
	});

	it('answers a 5xx with the act, whatever text came with it', () => {
		const e = new PendiApiError(500, 'Pendi API 500 for /hangouts', {
			detail: 'Internal server error'
		});
		expect(errorMessage(e, SOCIAL_FALLBACK.hangoutCreate)).toBe(SOCIAL_FALLBACK.hangoutCreate);
	});
});

describe('what the fallback must not displace', () => {
	// A fallback that won every time would talk over the one part of the server
	// worth hearing: the handful of reasons the API writes by hand. Each string
	// below is grepped from `apps/pendi/api/src`.

	it('keeps the size limit the circle photo upload actually enforces', () => {
		// circles.service.ts: `throw new BadRequestException('Image must be 2 MB or smaller')`
		const e = new PendiApiError(
			400,
			'Pendi API 400 Bad Request for /circles/c1/icon: Image must be 2 MB or smaller',
			{ detail: 'Image must be 2 MB or smaller' }
		);
		expect(errorMessage(e, SOCIAL_FALLBACK.circlePhoto)).toBe('Image must be 2 MB or smaller');
	});

	it('keeps the story service reasons', () => {
		// stories.service.ts: 'Story media is too large' / 'Choose at least one valid audience'
		const big = new PendiApiError(400, 'Pendi API 400 Bad Request for /stories: too big', {
			detail: 'Story media is too large'
		});
		expect(errorMessage(big, SOCIAL_FALLBACK.storyPost)).toBe('Story media is too large');
		const audience = new PendiApiError(400, 'Pendi API 400 Bad Request for /stories: audience', {
			detail: 'Choose at least one valid audience'
		});
		expect(errorMessage(audience, SOCIAL_FALLBACK.storyPost)).toBe(
			'Choose at least one valid audience'
		);
	});

	it("keeps the composer's own client-side refusals", () => {
		// `uploadAttachment` throws these before any request is made, as plain
		// Errors carrying no status — routing the catch through the helper must not
		// cost the most useful thing a failed attachment can say.
		expect(
			errorMessage(
				new Error('That file is too large (max 25 MB).'),
				SOCIAL_FALLBACK.attachmentUpload
			)
		).toBe('That file is too large (max 25 MB).');
		expect(
			errorMessage(new Error('That file type isn’t supported.'), SOCIAL_FALLBACK.attachmentUpload)
		).toBe('That file type isn’t supported.');
	});
});

describe('emojiAddFallback', () => {
	it('names the emoji, the way the success toast names it', () => {
		// The tap succeeds with "Added :blobcat: to your library" and must not fail
		// with a sentence that has forgotten which emoji it was.
		expect(emojiAddFallback('blobcat')).toContain(':blobcat:');
	});

	it('is a sentence the helper would relay, and beats a leaked status line', () => {
		const fallback = emojiAddFallback('blobcat');
		expect(errorMessage({ detail: fallback, status: 400 }, 'SENTINEL')).toBe(fallback);
		const e = new PendiApiError(401, 'Pendi API 401 Unauthorized for /emoji/save: Unauthorized', {
			detail: 'Unauthorized'
		});
		expect(errorMessage(e, fallback)).toBe(fallback);
	});
});
