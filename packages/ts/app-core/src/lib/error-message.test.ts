import { describe, expect, it } from 'vitest';
import { AI_QUOTA_EXCEEDED, PendiAiError, PendiApiError } from '@pendi/client';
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
 * The other half is refusing to speak when there is nothing sayable, and that
 * half is the one worth testing hard: a Nest `BadRequestException(zodError
 * .issues)` arrives as a serialized array, a Cloudflare 5xx arrives as HTML and
 * its 429 as a line of plain text, a no-argument guard arrives as the bare word
 * "Forbidden", our own framework answers an unmatched route by reading the route
 * back, and a dropped connection never reaches the server at all. Each is
 * machine output, and each is worse in a toast than the sentence the surface
 * already wrote.
 *
 * Every server string quoted below is a real one, grepped out of
 * `apps/pendi/api/src` or produced verbatim by a named piece of infrastructure.
 * A fixture that invents warmer copy than the API actually sends is testing a
 * product that does not exist. The one deliberately invented fixture — the
 * count-leading reason, which the corpus has no example of yet — says so where
 * it stands, because pinning a rule against a shape nobody has written yet is
 * the whole reason that test exists.
 */
describe('errorMessage', () => {
	it('prefers the server reason over the wire message', () => {
		const e = new PendiApiError(
			403,
			'Pendi API 403 Forbidden for /messages/dm: You can only message accepted friends',
			{ detail: 'You can only message accepted friends' }
		);
		expect(errorMessage(e, 'fallback')).toBe('You can only message accepted friends');
	});

	it('never leaks the status line or the route', () => {
		const e = new PendiApiError(
			400,
			'Pendi API 400 Bad Request for /tracker-comparison/c1/tracker: Pick one of your own trackers for this.',
			{ detail: 'Pick one of your own trackers for this.' }
		);
		const out = errorMessage(e, 'fallback');
		expect(out).not.toMatch(/Pendi API/);
		expect(out).not.toMatch(/tracker-comparison/);
	});

	// ── The `.detail` branch, pinned where it DIVERGES from the message tail ──
	// Every fixture above would still pass with the `.detail` branch deleted,
	// because `detail` is the prefix-stripped tail of `message` in the happy
	// case and the `Error` branch reproduces it. These three cannot: the field
	// and the message say different things, or there is no message to fall
	// through to.

	it('reads the field on a plain object that is not an Error at all', () => {
		// Nothing to fall through to: no `.message`, no `Error` branch. Only the
		// duck-typed field can answer.
		expect(errorMessage({ detail: 'Accept the invitation to see the chart.' }, 'fallback')).toBe(
			'Accept the invitation to see the chart.'
		);
	});

	it('takes the field over the message when the two disagree', () => {
		const e = new PendiApiError(400, 'Pendi API 400 Bad Request for /x: stale wire text', {
			detail: 'A tree needs its recipe'
		});
		expect(errorMessage(e, 'fallback')).toBe('A tree needs its recipe');
	});

	it('falls back on an unreadable field even when the message tail reads fine', () => {
		// The reason the field is checked FIRST: a serialized `detail` must not
		// be rescued by a `message` that happens to look human. Deleting the
		// `.detail` branch returns the tail here instead.
		const e = new PendiApiError(400, 'Pendi API 400 Bad Request for /x: Give it a name', {
			detail: '[{"code":"too_small","path":["name"]}]'
		});
		expect(errorMessage(e, 'Give it a name.')).toBe('Give it a name.');
	});

	// ── What must never reach a person ───────────────────────────────────────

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

	it('falls back rather than showing a proxy interstitial', () => {
		// pendi.io sits behind Cloudflare: a 5xx can return HTML, which the
		// client cannot parse as JSON and so copies into the message 300
		// characters at a time. Without the shape rule this is what the toast
		// says.
		const html = '<!DOCTYPE html>\n<html><head><title>502 Bad Gateway</title></head><body>…';
		const e = new PendiApiError(502, `Pendi API 502 Bad Gateway for /tracker: ${html}`);
		const out = errorMessage(e, "Couldn't do that just now.");
		expect(out).toBe("Couldn't do that just now.");
		expect(out).not.toMatch(/</);
	});

	it('falls back on our own framework 404, which is the route read back', () => {
		// The one machine body that satisfies every other rule. This app installs
		// no exception filter, so an unmatched route is answered by Nest's built-in
		// `NotFoundException(`Cannot ${method} ${url}`)` — `url` is Express's
		// `originalUrl`, so the `/api` prefix and the query string come with it.
		// That body IS authored JSON, so it arrives as a `detail`: it opens with a
		// letter, is not a status phrase, and came with a 404.
		//
		// Version skew makes it ordinary rather than exotic — a web deploy or a
		// store binary one version ahead of the API calls routes that do not exist
		// yet, which is every rollout for a few minutes and a self-hosted API for
		// much longer.
		const e = new PendiApiError(
			404,
			'Pendi API 404 Not Found for /tracker-comparison/c1: Cannot GET /api/tracker-comparison/c1',
			{ detail: 'Cannot GET /api/tracker-comparison/c1' }
		);
		const out = errorMessage(e, "Couldn't do that just now.");
		expect(out).toBe("Couldn't do that just now.");
		expect(out).not.toMatch(/tracker-comparison/);
	});

	it('refuses the route even on an error that lost its class on the way', () => {
		// The carrier rule further down cannot reach this one: a rethrown Error
		// carries no `status`, so the tail is read. Which is what makes the path
		// rule load-bearing on its own rather than a second lock on one door.
		const e = new Error(
			'Pendi API 404 Not Found for /rhythms/r1: Cannot PATCH /api/rhythms/r1?day=2026-08-10'
		);
		const out = errorMessage(e, "Couldn't do that just now.");
		expect(out).toBe("Couldn't do that just now.");
		expect(out).not.toMatch(/rhythms/);
	});

	it('falls back on a plain-text 4xx body, whoever wrote it', () => {
		// Neither of these is JSON, so the client finds no `message` to read and
		// copies the body into the wire message instead — which means the tail is a
		// raw body slice by construction. Shape alone would not catch them:
		// Cloudflare's rate-limit body (pendi.io sits behind it) opens with a
		// letter, Go's default 404 opens with a digit, neither names a route, and
		// neither is a whole status phrase. Where it came from is the tell.
		const cloudflare = new PendiApiError(
			429,
			'Pendi API 429 Too Many Requests for /ai/chat: error code: 1015'
		);
		expect(errorMessage(cloudflare, 'Give it a moment and try again.')).toBe(
			'Give it a moment and try again.'
		);
		const upstream = new PendiApiError(
			404,
			'Pendi API 404 Not Found for /tracker: 404 page not found'
		);
		expect(errorMessage(upstream, "Couldn't do that just now.")).toBe("Couldn't do that just now.");
	});

	it('falls back on an AI-gate error rather than speaking over its surface', () => {
		// `PendiAiError` carries a status and no `detail`, so the rule above refuses
		// it too. Deliberate, not collateral: every surface branches on the class
		// first and writes copy that points at the manual path ("Add them by hand;
		// the schedule works the same"), which a generic toast of the server's
		// sentence would quietly bypass.
		const e = new PendiAiError(AI_QUOTA_EXCEEDED, 429, 'Monthly AI budget exhausted');
		expect(errorMessage(e, 'Add them by hand; the schedule works the same.')).toBe(
			'Add them by hand; the schedule works the same.'
		);
	});

	it('falls back on a no-argument guard, whose reason is the status read aloud', () => {
		// `auth.guard.ts` throws `new UnauthorizedException()`; `adult.guard.ts`
		// throws `new ForbiddenException()`. Nest fills the body with the status
		// phrase, which says less than the surface's own sentence and says it
		// colder.
		const unauthorized = new PendiApiError(401, 'Pendi API 401 Unauthorized for /x: Unauthorized', {
			detail: 'Unauthorized'
		});
		expect(errorMessage(unauthorized, 'Sign in to keep going.')).toBe('Sign in to keep going.');
		const forbidden = new PendiApiError(403, 'Pendi API 403 Forbidden for /x: Forbidden', {
			detail: 'Forbidden'
		});
		expect(errorMessage(forbidden, "That one's not yours.")).toBe("That one's not yours.");
	});

	it('falls back on a 5xx, whatever text came with it', () => {
		// Nest's own 500 body, and the API's own authored 503 — both refused. A
		// server-side failure has no reason a person can act on, and the caller's
		// sentence is the one written in Pendi's voice.
		const five00 = new PendiApiError(500, 'Pendi API 500 for /x', {
			detail: 'Internal server error'
		});
		expect(errorMessage(five00, "Couldn't do that just now.")).toBe("Couldn't do that just now.");
		const five03 = new PendiApiError(503, 'Pendi API 503 for /library/media', {
			detail: 'Could not store media'
		});
		expect(errorMessage(five03, "That didn't save — try again?")).toBe(
			"That didn't save — try again?"
		);
	});

	it('falls back on a browser network error, which describes the machine', () => {
		// A dropped connection never reaches a route: `fetch` rejects with a
		// `TypeError` the client does not wrap, and an abort with a DOMException.
		expect(errorMessage(new TypeError('Failed to fetch'), "You're offline right now.")).toBe(
			"You're offline right now."
		);
		const aborted = Object.assign(new Error('The operation was aborted.'), {
			name: 'AbortError'
		});
		expect(errorMessage(aborted, 'Cancelled.')).toBe('Cancelled.');
	});

	it('falls back when the response carried no reason at all', () => {
		const e = new PendiApiError(404, 'Pendi API 404 Not Found for /tracker');
		expect(errorMessage(e, "Couldn't do that just now.")).toBe("Couldn't do that just now.");
	});

	// ── What the refusals must not cost ──────────────────────────────────────
	// A whitelist earns its keep by what it still admits. These two pin the
	// deliberate edges of the shape rules, both checked against the API's 130
	// hand-written messages.

	it('keeps a slash that is part of a word', () => {
		// The path rule is anchored at a token boundary, not on the character.
		// Exactly one authored message in the API contains a slash and this is it;
		// a message tail can carry one too ("a working RSS/Atom feed").
		const e = new PendiApiError(
			400,
			'Pendi API 400 Bad Request for /trackers/x/series: from/to must be YYYY-MM-DD',
			{ detail: 'from/to must be YYYY-MM-DD' }
		);
		expect(errorMessage(e, 'fallback')).toBe('from/to must be YYYY-MM-DD');
	});

	it('keeps a reason that opens with a count', () => {
		// Invented on purpose — no message in the corpus opens with a digit yet,
		// which is exactly why the rule has to be DECIDED rather than observed. A
		// count is an ordinary way to open a refusal, and the digit-leading machine
		// text a letter-first rule would have bought is plain-text body text,
		// already refused above by where it came from.
		const e = new PendiApiError(
			400,
			'Pendi API 400 Bad Request for /library/media: 3 photos could not be saved',
			{ detail: '3 photos could not be saved' }
		);
		expect(errorMessage(e, 'fallback')).toBe('3 photos could not be saved');
	});

	// ── Ordinary errors ──────────────────────────────────────────────────────

	it('strips the prefix from a plain Error that lost its class', () => {
		// An error can cross a boundary (a rethrow, a worker, a second module
		// registry) and arrive as an ordinary Error still carrying wire text.
		const e = new Error(
			"Pendi API 400 Bad Request for /feeds/subscriptions: That doesn't look like a working RSS/Atom feed (Status code 404)."
		);
		expect(errorMessage(e, 'fallback')).toBe(
			"That doesn't look like a working RSS/Atom feed (Status code 404)."
		);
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
		const impostor = Object.assign(
			new Error('Pendi API 403 Forbidden for /x: Only the project owner can change this.'),
			{
				name: 'PendiApiError',
				status: 403,
				detail: 'Only the project owner can change this.'
			}
		);
		expect(errorMessage(impostor, 'fallback')).toBe('Only the project owner can change this.');
	});
});
