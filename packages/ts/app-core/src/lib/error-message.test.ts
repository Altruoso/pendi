import { describe, expect, it } from 'vitest';
import { PendiApiError } from '@pendi/client';
import { errorMessage } from './error-message.js';
import { ServerRequiredError } from './api.js';

/**
 * What a failed call is allowed to say to a person.
 *
 * The helper exists because the obvious idiom leaks wire text: a
 * `PendiApiError`'s `.message` is `"Pendi API 403 Forbidden for /x: <reason>"`,
 * so `e instanceof Error ? e.message : fallback` puts a status code and a route
 * in front of the user. Two surfaces had already grown the same hand-rolled
 * regex to dig the reason back out, which is what a missing helper looks like.
 *
 * The other half is refusing to speak when there is nothing sayable. A Nest
 * `BadRequestException(zodError.issues)` arrives as a serialized array; showing
 * it is worse than showing the surface's own sentence.
 */
describe('errorMessage', () => {
	it('prefers the server reason over the wire message', () => {
		const e = new PendiApiError(
			403,
			'Pendi API 403 Forbidden for /tracker-comparison/c1: not an accepted friend',
			{ detail: 'not an accepted friend' }
		);
		expect(errorMessage(e, 'fallback')).toBe('not an accepted friend');
	});

	it('never leaks the status line or the route', () => {
		const e = new PendiApiError(
			409,
			'Pendi API 409 Conflict for /tracker/t1: that tracker belongs to someone else',
			{ detail: 'that tracker belongs to someone else' }
		);
		const out = errorMessage(e, 'fallback');
		expect(out).not.toMatch(/Pendi API/);
		expect(out).not.toMatch(/\/tracker/);
	});

	it('falls back rather than showing serialized validation issues', () => {
		// `BadRequestException(parsed.error.issues)` — the shape every zod-guarded
		// route in the API throws. The client stringifies the array into `detail`.
		const issues = JSON.stringify([{ code: 'too_small', path: ['name'], message: 'Too small' }]);
		const e = new PendiApiError(400, `Pendi API 400 Bad Request for /x: ${issues}`, {
			detail: issues
		});
		expect(errorMessage(e, 'Give it a name.')).toBe('Give it a name.');
	});

	it('falls back rather than showing a serialized object body', () => {
		const e = new PendiApiError(500, 'Pendi API 500 for /x', {
			detail: '{"statusCode":500}'
		});
		expect(errorMessage(e, 'Something went wrong.')).toBe('Something went wrong.');
	});

	it('falls back when the response carried no reason at all', () => {
		const e = new PendiApiError(502, 'Pendi API 502 Bad Gateway for /tracker');
		expect(errorMessage(e, "Couldn't do that just now.")).toBe("Couldn't do that just now.");
	});

	it('strips the prefix from a plain Error that lost its class', () => {
		// An error can cross a boundary (a rethrow, a worker, a second module
		// registry) and arrive as an ordinary Error still carrying wire text.
		const e = new Error('Pendi API 403 Forbidden for /feeds/subscriptions: feed is unreachable');
		expect(errorMessage(e, 'fallback')).toBe('feed is unreachable');
	});

	it('keeps an ordinary Error message that was already human', () => {
		expect(errorMessage(new ServerRequiredError('Reader'), 'fallback')).toBe(
			'Reader needs a server connection'
		);
	});

	it('falls back for a non-Error throw', () => {
		expect(errorMessage('boom', 'fallback')).toBe('fallback');
		expect(errorMessage(null, 'fallback')).toBe('fallback');
		expect(errorMessage(undefined, 'fallback')).toBe('fallback');
	});

	it('falls back for an Error with a blank message', () => {
		expect(errorMessage(new Error('   '), 'fallback')).toBe('fallback');
	});

	it('matches on the field, not the class, so a second registry still works', () => {
		// `store-purchase.test.ts` documents this hazard: an error built from a
		// freshly-imported @pendi/client fails `instanceof` against the one this
		// module closed over. The reason must survive that.
		const impostor = Object.assign(new Error('Pendi API 403 Forbidden for /x: nope'), {
			name: 'PendiApiError',
			status: 403,
			detail: 'nope'
		});
		expect(errorMessage(impostor, 'fallback')).toBe('nope');
	});
});
