import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PendiApiError } from '@pendi/client';
import { isGone } from './api-errors.js';
import { errorMessage } from './error-message.js';
import { NOT_HERE_ANY_MORE } from './media-comparison-view.js';

/**
 * The comparison surfaces, held to the same promises.
 *
 * A tracker comparison and a watching-together comparison are meant to be the
 * same promise about two kinds of thing, and each has a compact CARD and a full
 * PAGE. That is four files saying the same things four times — plus
 * `open-to-company.svelte`, which is a fifth consent act on the same feature —
 * and they had drifted: only the tracker PAGE routed a server refusal to the
 * person it was written for, only the tracker page gated the exit the server
 * refuses to a creator, and both charts drew a loading skeleton over a read that
 * had already failed.
 *
 * **Scans, for the reason `plate-section-unlink.test.ts` is one**: these are
 * `catch` clauses, branch ORDER and an `{#if}` guard inside `.svelte` files,
 * this package has no component-rendering harness, and the way each one
 * regresses is somebody writing the shorter version back. Every scan below is
 * paired with the real predicate underneath it wherever there is one to assert
 * — a scan alone says nothing about whether the thing it looks for works.
 */
const SURFACES = {
	trackerPage: 'src/lib/pages/comparison.svelte',
	trackerCard: 'src/lib/components/comparisons/comparison-card.svelte',
	mediaPage: 'src/lib/pages/media-comparison.svelte',
	mediaCard: 'src/lib/components/media-comparisons/media-comparison-card.svelte',
	openToCompany: 'src/lib/components/media-comparisons/open-to-company.svelte',
	trackerToday: 'src/lib/components/comparisons/comparison-today.svelte'
} as const;

const src = (f: string) => readFileSync(f, 'utf8');

describe('a server refusal reaches the person it was written for', () => {
	/**
	 * The predicate underneath the scans, on the real error the client throws:
	 * an instructive 400 is a sentence somebody wrote for this refusal, and the
	 * surface's own fallback is what a person gets when there isn't one.
	 *
	 * Both refusals below are live on these paths. The bind one is what a member
	 * meets on a card; the exit one is what a CREATOR met on the media page until
	 * the button stopped being offered to them.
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

		// And a failure with nothing a person can act on still gets the surface's
		// own sentence rather than wire text — the half that makes the above safe.
		expect(errorMessage(new TypeError('Failed to fetch'), "Couldn't save that just now.")).toBe(
			"Couldn't save that just now."
		);
	});

	/**
	 * **The one refusal `errorMessage` cannot be trusted with, and why every
	 * surface branches before it.**
	 *
	 * Both services answer a 404 from `loadForMember` with
	 * `NotFoundException('No such comparison')`, and that string passes every
	 * test `errorMessage` applies: it opens with a letter, names no route, is not
	 * a status phrase, and arrives with a 4xx. Nothing about its SHAPE says it was
	 * never written for a reader. But it is the types' vocabulary — "comparison"
	 * is a word this product never says out loud, and on watching-together it is
	 * not even the right noun — and it is a fragment. So the fix is not to teach
	 * the reader another rule: it is for the surface to recognise the ONE meaning
	 * a 404 has here and say the sentence its own empty state says.
	 */
	it('answers a 404 in the page’s own words, not the wire’s', () => {
		const ended = new PendiApiError(404, 'Pendi API 404 Not Found for /media-comparisons/c1', {
			detail: 'No such comparison'
		});
		// What the generic reader would hand a person, and why it may not:
		expect(errorMessage(ended, "Couldn't step out just now.")).toBe('No such comparison');
		expect(isGone(ended)).toBe(true);

		// The two sentences the surfaces say instead are the ones their own empty
		// states say, so the toast and the page a person lands on cannot disagree.
		expect(src(SURFACES.mediaPage)).toContain(NOT_HERE_ANY_MORE);
		expect(src(SURFACES.trackerPage)).toContain('Not here anymore');
	});

	it.each([SURFACES.trackerPage, SURFACES.trackerCard, SURFACES.mediaPage, SURFACES.mediaCard])(
		'%s branches on isGone before reaching for the wire text',
		(file) => {
			// Prettier wraps a long call across lines, so the newline after the paren
			// is closed up first. A scan that a formatting pass can flip is a scan
			// that reports on line width rather than on the code — and prettier runs
			// on commit, so it would have flipped.
			const s = src(file).replace(/toast\.error\(\s+/g, 'toast.error(');
			expect(s).toContain("from '$lib/api-errors.js'");
			// Every toast that reads an error reads `isGone` first. A bare
			// `errorMessage(e, …)` in a toast is the shape that leaks the fragment.
			expect([...s.matchAll(/toast\.error\((?!isGone)/g)]).toEqual([]);
		}
	);

	/**
	 * A bare `catch {` in front of a `toast.error` is the shape that swallows it:
	 * the caught value is not even bound, so the reason cannot be read. Every one
	 * of these surfaces answers a consent act the server can refuse
	 * instructively — accepting, binding, declining, stepping out, ending it,
	 * turning the switch on — so none of them may throw the reason away.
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
		// Nothing hands a toast a bare string literal, which is the other spelling
		// of the same loss: the fallback belongs INSIDE `errorMessage`, where a
		// real reason can win over it.
		expect(s).not.toMatch(/toast\.error\(["'`]/);
	});
});

describe('the exit the server refuses to a creator is not offered to one', () => {
	/**
	 * `canStepOut` is pinned as a predicate in `comparisons.test.ts` and
	 * `media-comparison-view.test.ts` — including the HEIR case, which is the
	 * reason it is not the stewardship predicate. This is the other half: that
	 * the pages actually gate on it, and on nothing else.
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
	 * `{#if`: the toolbar's own guard is `{#if canLeave || steward}`, so a button
	 * left loose inside it still has "canLeave" somewhere above it and a laxer
	 * check reads that as gated. It is not — a steward who is also the creator
	 * opens that toolbar and would meet the button again.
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
	 * **The other axis, and the one the creator gate hid.** The exit sat inside
	 * the `{:else}` of a `needsMe` that folded PENDING and DANGLING together, so
	 * a member whose copy came loose lost the exit too — and a steward in that
	 * state lost "End it for everyone" as well. They are already IN: they
	 * accepted, and `docs/COMPARISONS.md` is explicit that "everyone's power over
	 * their OWN row (bind, rebind, leave) is total regardless".
	 *
	 * The tracker page never had this, because it gates its toolbar on `mine &&
	 * joined` — accepted, with or without a tracker bound. Pinned as the ABSENCE
	 * of the joined predicate rather than as markup, because the defect was a
	 * predicate that existed and covered too much.
	 */
	it.each([SURFACES.mediaPage, SURFACES.mediaCard])(
		'%s replaces the surface only for a PENDING viewer, never a dangling one',
		(file) => {
			const s = src(file);
			// The predicate itself, not the word: `needsMe` was `pending || dangling`
			// and nothing may reintroduce a state that folds the two back together.
			// (The comments may still name it — that is how the next reader learns
			// why it went.)
			expect(s).not.toMatch(/const needsMe\b/);
			expect(s).not.toMatch(/\{#if needsMe\}/);
			expect(s).toContain('{#if pending}');
			// And the repair is drawn additively, from its own state.
			expect(s).toContain('{#if dangling}');
		}
	);
});

describe('a chart that failed says so rather than pulsing forever', () => {
	/**
	 * `series()` answers `undefined` both while a read is in flight and after one
	 * failed, so the ORDER of these branches is the whole fix: the skeleton has to
	 * come last, or it swallows the failure it was ordered ahead of and the
	 * surface pulses for the rest of the session. (`comparisons-store.test.ts`
	 * pins the marker that tells the two apart.)
	 */
	/**
	 * **Every surface that reads a window carries the notice for its OWN window.**
	 *
	 * The Today rows read a fixed fortnight of their own, so on the full view they
	 * can fail while the chart's 7/30/90 window succeeds. With the notice only
	 * under the chart, every row then sat at a blank with nothing anywhere on the
	 * page to explain it and nothing to press — the silent blank the marker exists
	 * to end, one read over. It also fixes the sentence: two independent windows
	 * cannot share one "the last N days", so each names what IT is missing.
	 */
	it('gives the Today rows their own notice, on their own window', () => {
		const s = src(SURFACES.trackerToday);
		expect(s).toContain('<SeriesTrouble');
		// Its own window, not the chart's: `from` here is `todayWindowStart`.
		expect(s).toContain('comparisons.seriesSettled(comparison.id, from, today)');
		expect(s).toContain('how everyone is doing today');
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
			// re-guarding a skeleton to sit first would be correct too, and would
			// still fail here, because the way this regresses is somebody putting the
			// original unguarded order back.
			const failed = s.indexOf('{:else if seriesFailed}');
			const loading = s.indexOf('{:else if res === undefined}');
			expect(failed).toBeGreaterThan(-1);
			expect(loading).toBeGreaterThan(failed);
		}
	);
});

/**
 * The live wiring only exists for a surface that opened it. `start()` is
 * idempotent and app-lifetime, and it is the one line between a correct
 * subscription and a store that still refreshes on its own writes alone — which
 * was the state of this feature until now, publisher and all.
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
