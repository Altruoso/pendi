import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PendiApiError } from '@pendi/client';
import { isGone } from './api-errors.js';
import { errorMessage } from './error-message.js';
import { NOT_HERE_ANYMORE } from './comparison-view.js';
import { NOT_HERE_ANY_MORE } from './media-comparison-view.js';

/**
 * The comparison surfaces, held to the same promises: two features, each with a
 * compact CARD and a full PAGE, plus the requests INBOX (where a tracker offer is
 * answered before any of them), `open-to-company`, and the two components that
 * draw a window.
 *
 * **The list itself is the thing most likely to go wrong.** A rule enforced over a
 * universe that omits the surface still breaking it reads green and proves nothing,
 * so a surface added to this feature belongs here the same day.
 *
 * **Scans, for the reason `plate-section-unlink.test.ts` is one**: these are `catch`
 * clauses, branch ORDER and an `{#if}` guard inside `.svelte` files, and this
 * package has no component-rendering harness. Every scan is paired with the real
 * predicate underneath it wherever there is one — a scan alone says nothing about
 * whether the thing it looks for works.
 */
const SURFACES = {
	trackerPage: 'src/lib/pages/comparison.svelte',
	trackerCard: 'src/lib/components/comparisons/comparison-card.svelte',
	trackerInbox: 'src/lib/pages/social.svelte',
	mediaPage: 'src/lib/pages/media-comparison.svelte',
	mediaCard: 'src/lib/components/media-comparisons/media-comparison-card.svelte',
	openToCompany: 'src/lib/components/media-comparisons/open-to-company.svelte',
	trackerToday: 'src/lib/components/comparisons/comparison-today.svelte',
	trouble: 'src/lib/components/comparisons/series-trouble.svelte'
} as const;

const src = (f: string) => readFileSync(f, 'utf8');

/**
 * The comparison answers inside the inbox, and nothing else in that file.
 * `social.svelte` is the whole Social tab, and its circle invites, friend requests
 * and meetups are other features with their own rules. Scoping to the region keeps
 * the rule honest instead of failing on somebody else's `catch`.
 */
function inboxComparisonActions(): string {
	const s = src(SURFACES.trackerInbox);
	const from = s.indexOf('async function acceptComparison');
	const to = s.indexOf('// ── Compose', from);
	expect(from, 'the inbox still answers comparison offers here').toBeGreaterThan(-1);
	expect(to).toBeGreaterThan(from);
	return s.slice(from, to);
}

describe('a server refusal reaches the person it was written for', () => {
	/**
	 * The predicate underneath the scans, on the real error the client throws: an
	 * instructive 400 is a sentence somebody wrote for this refusal, and the
	 * surface's own fallback is what a person gets when there isn't one. Both
	 * refusals below are live on these paths.
	 */
	it('is the reason, not the surface’s guess', () => {
		const bind = new PendiApiError(
			400,
			'Pendi API 400 Bad Request for /media-comparisons/c1/media',
			{
				detail: 'Accept the invitation first — your copy can come with it.'
			}
		);
		expect(errorMessage(bind, "Couldn't save that just now.")).toBe(
			'Accept the invitation first — your copy can come with it.'
		);

		const exit = new PendiApiError(
			400,
			'Pendi API 400 Bad Request for /media-comparisons/c1/leave',
			{
				detail: 'You started this one — delete it rather than leaving it behind.'
			}
		);
		expect(errorMessage(exit, "Couldn't step out just now.")).toBe(
			'You started this one — delete it rather than leaving it behind.'
		);

		// The half that makes the above safe: a failure with nothing a person can act
		// on still gets the surface's own sentence rather than wire text.
		expect(errorMessage(new TypeError('Failed to fetch'), "Couldn't save that just now.")).toBe(
			"Couldn't save that just now."
		);
	});

	/**
	 * **The one refusal `errorMessage` cannot be trusted with.** Both services answer
	 * a 404 from `loadForMember` with `NotFoundException('No such comparison')`, and
	 * that string passes every test `errorMessage` applies — it opens with a letter,
	 * names no route, is not a status phrase, and arrives with a 4xx. Nothing about
	 * its SHAPE says it was never written for a reader, but "comparison" is a word
	 * this product never says out loud, so the surface says its own sentence instead.
	 */
	it('answers a 404 in the page’s own words, not the wire’s', () => {
		const ended = new PendiApiError(404, 'Pendi API 404 Not Found for /media-comparisons/c1', {
			detail: 'No such comparison'
		});
		// What the generic reader would hand a person, and why it may not:
		expect(errorMessage(ended, "Couldn't step out just now.")).toBe('No such comparison');
		expect(isGone(ended)).toBe(true);

		// Asserted through the CONSTANTS, and as rendered COPY between an element's
		// tags. Both weaker forms pass while the surface is wrong: greping for the
		// literal passes whatever the constant holds, so a heading can satisfy it
		// while the toast says something else, and a bare `toContain(constant)` passes
		// on a substring of an IDENTIFIER — 'Gone.' is inside `isGone`, which the page
		// imports. The tracker constant carries a trailing period its heading does
		// not, because a toast is a sentence and a heading is not.
		const copy = (f: string) => src(f).replace(/>\s+/g, '>').replace(/\s+</g, '<');
		expect(copy(SURFACES.mediaPage)).toContain(`>${NOT_HERE_ANY_MORE}<`);
		expect(copy(SURFACES.trackerPage)).toContain(`>${NOT_HERE_ANYMORE.replace(/\.$/, '')}<`);
		expect(NOT_HERE_ANYMORE).toMatch(/\.$/);
	});

	it.each([SURFACES.trackerPage, SURFACES.trackerCard, SURFACES.mediaPage, SURFACES.mediaCard])(
		'%s branches on isGone before reaching for the wire text',
		(file) => {
			// Prettier wraps a long call across lines, so the newline after the paren is
			// closed up first: a scan a formatting pass can flip reports on line width
			// rather than on the code, and prettier runs on commit.
			const s = src(file).replace(/toast\.error\(\s+/g, 'toast.error(');
			expect(s).toContain("from '$lib/api-errors.js'");
			// A bare `errorMessage(e, …)` in a toast is the shape that leaks the fragment.
			expect([...s.matchAll(/toast\.error\((?!isGone)/g)]).toEqual([]);
		}
	);

	/**
	 * **The inbox, which answers a tracker offer before any of the four pages do** —
	 * and where a 404 is likeliest, because an offer to a comparison since ended is
	 * exactly what sits unanswered in one. Scoped to its comparison functions rather
	 * than left off the list for not fitting the whole-file rule, which is how a
	 * surface stays exempt from a test called "every surface".
	 */
	it('the requests inbox answers a comparison offer in the same voice as the card', () => {
		const region = inboxComparisonActions().replace(/toast\.error\(\s+/g, 'toast.error(');
		expect(region).not.toMatch(/catch\s*\{/);
		expect([...region.matchAll(/toast\.error\((?!isGone)/g)]).toEqual([]);
		expect(src(SURFACES.trackerInbox)).toContain("from '$lib/api-errors.js'");
		expect(src(SURFACES.trackerInbox)).toContain("from '$lib/error-message.js'");
		// The acts it offers, so one added later is not silently exempt.
		expect(region).toContain('comparisons.accept');
		expect(region).toContain('comparisons.decline');
	});

	/**
	 * A bare `catch {` in front of a `toast.error` is the shape that swallows the
	 * reason: the caught value is not even bound, so it cannot be read. Every one of
	 * these surfaces answers a consent act the server can refuse instructively.
	 */
	it.each([
		SURFACES.trackerPage,
		SURFACES.trackerCard,
		SURFACES.mediaPage,
		SURFACES.mediaCard,
		SURFACES.openToCompany
	])('%s binds what it caught', (file) => {
		const s = src(file);
		expect(s).toContain("from '$lib/error-message.js'");
		expect(s).not.toMatch(/catch\s*\{/);
		// The other spelling of the same loss: a fallback handed straight to the toast
		// is a fallback no real reason can win over. It belongs inside `errorMessage`.
		expect(s).not.toMatch(/toast\.error\(["'`]/);
	});
});

describe('the exit the server refuses to a creator is not offered to one', () => {
	/**
	 * `canStepOut` is pinned as a predicate in `comparisons.test.ts` and
	 * `media-comparison-view.test.ts`, HEIR case included. This is the other half:
	 * that the pages actually gate on it, and on nothing else.
	 */
	it.each([SURFACES.trackerPage, SURFACES.mediaPage])('%s gates on canStepOut', (file) => {
		const s = src(file);
		expect(s).toContain('canStepOut');
		// Never the projected role: that one moves to an HEIR, who is exactly the
		// person the server DOES let leave.
		expect(s).not.toMatch(/leaveOpen = true[\s\S]{0,400}?isOwnedBy/);
	});

	/**
	 * And the affordance itself sits behind the gate rather than beside it.
	 *
	 * Asserted between the TOOLBAR and the button, not on the nearest enclosing
	 * `{#if`: the toolbar's own guard is `{#if canLeave || steward}`, so a button left
	 * loose inside it still has "canLeave" somewhere above it, and a laxer check reads
	 * that as gated when a steward who is also the creator would meet the button.
	 */
	it('offers Step out only under the gate, not merely inside the toolbar', () => {
		const s = src(SURFACES.mediaPage);
		const toolbar = s.indexOf('justify-end gap-2 border-t pt-4');
		const button = s.indexOf('Step out\n');
		expect(toolbar).toBeGreaterThan(-1);
		expect(button).toBeGreaterThan(toolbar);
		expect(s.slice(toolbar, button)).toContain('{#if canLeave}');
	});

	/**
	 * **The other axis.** A viewer whose copy came loose is already IN — they
	 * accepted — and `docs/COMPARISONS.md` is explicit that "everyone's power over
	 * their OWN row (bind, rebind, leave) is total regardless". So a `needsMe` that
	 * folds PENDING and DANGLING together takes the exit, and a steward's "End it for
	 * everyone", away from somebody who kept both.
	 *
	 * Pinned as the ABSENCE of that predicate rather than as markup, because the way
	 * this regresses is a predicate that exists and covers too much.
	 */
	it.each([SURFACES.mediaPage, SURFACES.mediaCard])(
		'%s replaces the surface only for a PENDING viewer, never a dangling one',
		(file) => {
			const s = src(file);
			// The predicate itself, not the word: nothing may reintroduce a state that
			// folds the two back together. (A comment may still name it, which is how the
			// next reader learns why it went.)
			expect(s).not.toMatch(/const needsMe\b/);
			expect(s).not.toMatch(/\{#if needsMe\}/);
			expect(s).toContain('{#if pending}');
			// And the dangling repair is drawn additively, from its own state.
			expect(s).toContain('{#if dangling}');
		}
	);
});

describe('a chart that failed says so rather than pulsing forever', () => {
	/**
	 * `series()` answers `undefined` both while a read is in flight and after one
	 * failed, so the ORDER of these branches is the whole fix: the skeleton has to
	 * come last, or it swallows the failure it was ordered ahead of and the surface
	 * pulses for the rest of the session. (`comparisons-store.test.ts` pins the
	 * marker that tells the two apart.)
	 */
	/**
	 * **Every surface that reads a window carries the notice for its OWN window.**
	 * The Today rows read a fixed fortnight, so on the full view they can fail while
	 * the chart's 7/30/90 window succeeds — a notice only under the chart leaves
	 * every row blank with nothing on the page to explain it and nothing to press.
	 * Two independent windows also cannot share one "the last N days", so each names
	 * what IT is missing.
	 */
	it('gives the Today rows their own notice, on their own window', () => {
		const s = src(SURFACES.trackerToday);
		expect(s).toContain('<SeriesTrouble');
		// Its own window, not the chart's: `from` here is `todayWindowStart`.
		expect(s).toContain('comparisons.seriesSettled(comparison.id, from, today)');
		expect(s).toContain('how everyone is doing today');
		// **The failure half of the predicate.** `res === null` is the settled
		// no-backend answer, and swapping it in INVERTS the notice: silent on every
		// real failure, and lit with a live retry button in the one mode that must draw
		// nothing at all. The page and the card get this from their branch ORDER; this
		// component has no skeleton to order against, so it is said here.
		expect(s).toMatch(/res === undefined &&\s*comparisons\.seriesSettled/);
	});

	/**
	 * **The component the sentence actually comes out of.** The scans above pin what
	 * each surface PASSES, and nothing pins that the component reads it — so stop
	 * interpolating `what` and all three notices say the same wrong thing at once,
	 * with the suite green. Likewise the button, which is the whole way back.
	 */
	it('the notice says what it was given, and its button really re-asks', () => {
		const s = src(SURFACES.trouble);
		expect(s).toMatch(/Couldn't load \{what\}\./);
		expect(s).toContain('comparisons.retrySeries(comparisonId)');
		// Awaited, so the caller's own busy label means something.
		expect(s).toMatch(/await comparisons\.retrySeries\(comparisonId\)/);
		// And the in-flight affordance the notice is drawn from, both halves.
		expect(s).toContain('disabled={retrying}');
		expect(s).toMatch(/retrying \? 'Checking…' : 'Try again'/);
	});

	it.each([SURFACES.trackerPage, SURFACES.trackerCard])(
		'%s draws the notice ahead of the skeleton',
		(file) => {
			const s = src(file);
			expect(s).toContain('seriesSettled');
			expect(s).toContain('<SeriesTrouble');
			// The BRANCHES, not the markup they contain: a page can hold several
			// skeletons, so "where is the first animate-pulse" answers a different
			// question and answers it wrong. One spelling is pinned deliberately —
			// re-guarding a skeleton to sit first would be correct too and would still
			// fail here, because the way this regresses is the unguarded order coming
			// back.
			const failed = s.indexOf('{:else if seriesFailed}');
			const loading = s.indexOf('{:else if res === undefined}');
			expect(failed).toBeGreaterThan(-1);
			expect(loading).toBeGreaterThan(failed);
		}
	);
});

/**
 * The live wiring only exists for a surface that opened it. `start()` is idempotent
 * and app-lifetime, and it is the one line between a correct subscription and a
 * store that refreshes on its own writes alone.
 */
describe('the watching-together surfaces open the live wiring', () => {
	it.each([
		SURFACES.mediaPage,
		'src/lib/components/media-comparisons/watching-together-section.svelte'
	])('%s calls start() on mount', (file) => {
		const s = src(file);
		expect(s).toContain('mediaComparisons.start()');
		expect(s).toMatch(/onMount\(/);
	});
});
