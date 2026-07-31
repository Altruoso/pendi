<script lang="ts">
	// The Motivator's body: ONE line, typeset to the box the shell measured.
	//
	// It lives beside the widget rather than inside it because every decision here
	// needs the MEASURED tier, and the shell hands that to its `children` snippet
	// — a snippet cannot own an `$effect`, and the AI request has to be sized from
	// the same tier the type is (`ctx.generateMotivation({ maxWords })`: a 124 px
	// tile asks for a short line, a tower asks for a long one).
	//
	// THE LADDER. The widget has one fact — the line — so the ladder is about how
	// much of the box that fact gets, and which of the three decorations survive:
	//
	//   nano   the line alone (below any box the board can hand out; see sizes.ts)
	//   micro  the line + the "another" affordance. No greeting, no quote mark:
	//          124-181 px square is a glance, and every glyph beside the text is a
	//          character off the line.
	//   strip  + the quote mark, BESIDE the line: there are two cells of width and
	//          only one of height, so the affordance moves onto the line's row too.
	//   rail   + the quote mark ABOVE the line. Same decoration, other axis: 16 px
	//          is a sixth of a 98 px column's width and nothing at all of its
	//          height, and it gives the composition something at the top to answer
	//          the affordance at the bottom.
	//   card   the balanced 2x2 and the 616 x 300 mobile 2x1.
	//   rich   the same, set larger. There is no fourth fact to promote here, and
	//          inventing one to fill a tower would be exactly the padding rule 3
	//          is about.
	//
	// The greeting is NOT on that ladder, deliberately: it costs a 20 px row, so
	// the question is whether the box has a row, which is an axis fact and not a
	// rank (`box.tall` — see `showGreeting`). Every rung from `rail` up has one.
	//
	// And the SIZE of the line is not on it either. A tier says which decorations
	// survive; how big the type gets is `fitFontPx` against the measured box,
	// bounded by `MIN_CHARS_PER_LINE` so a tall narrow column sets a sentence
	// rather than a ladder of single words.
	//
	// WHICH line, not just how big. The candidates are ranked by what they are
	// worth to the person reading: the AI line (already sized to the tier), then
	// TODAY'S OWN guidance (`plan.intro`), then Pendi's warm vocabulary. A
	// candidate that cannot be set at its tier's floor is SKIPPED rather than
	// shrunk into unreadability, which is rule 2 applied to a widget whose "rows"
	// are sentences: the day's guidance runs ~75 characters and does not belong in
	// a 124 px square, so that square shows a warm line WHOLE instead of the
	// guidance ellipsised mid-word. It fits from a 264 x 124 strip up (the default
	// placement is `wide`) and on a 180 px tablet tile, and it always leads where
	// it fits.
	import { Quote as QuoteIcon, RefreshCw } from '@lucide/svelte';
	import { rowsThatFit, tierAtLeast, type ContentBox, type ContentTier } from '../../sizes.js';
	import type { WidgetContext } from '../../types.js';
	import { WARM_LINES, fetchQuote, type Quote } from './lines.js';
	import {
		DEFAULT_FACE,
		MAX_LINE_HEIGHT,
		MAX_LINE_HEIGHT_PORTRAIT,
		MIN_CHARS_PER_LINE,
		faceLineHeight,
		fitFontPx,
		resetFaceMetrics,
		wordsOf,
		type Face
	} from './fit.js';

	let {
		ctx,
		box,
		turn,
		editing = false
	}: {
		ctx: WidgetContext;
		/** The body's pixels and the CELL's tier, straight from the shell. */
		box: ContentBox;
		/** Bumped by the tile press — walks the pool and re-seeds the AI line. */
		turn: number;
		/** The board is being arranged. Nothing on the tile is pressable then
		 *  (the shell suppresses activation), so the affordance goes — and gives
		 *  the line back almost exactly the height the drag pill took. */
		editing?: boolean;
	} = $props();

	const tier = $derived(box.tier);

	// ── the ladder, as tables rather than as branches ──────────────────────────

	/** Words to ask the AI layer for. A line the model wrote to fit needs no
	 *  fitting; this is the cheapest way to fill a box well. */
	const AI_WORDS: Record<ContentTier, number> = {
		nano: 5,
		micro: 6,
		strip: 12,
		rail: 8,
		card: 18,
		rich: 22
	};

	// The AI line, when a key is configured (today only). The last line stays on
	// screen while the next loads, so a press never flashes empty. Null keeps the
	// warm vocabulary in front: the widget is never blank and never gated on a key.
	//
	// It sits with its word budget rather than down in the content section
	// because the LAYOUT reads it: whether the greeting row renders depends on
	// whether the leading candidate already says hello (`helloSaid`), and that
	// decision has to be made before `textH` can be budgeted.
	let aiLine = $state<string | null>(null);
	$effect(() => {
		const gen = ctx.generateMotivation;
		const words = AI_WORDS[tier];
		const seed = turn;
		if (!gen || !ctx.isToday) {
			aiLine = null;
			return;
		}
		let alive = true;
		void gen({ maxWords: words, seed })
			.then((t) => {
				if (alive) aiLine = t;
			})
			.catch(() => {
				if (alive) aiLine = null;
			});
		return () => {
			alive = false;
		};
	});

	/** The FLOOR under the line budget — what a tier will carry even when the box
	 *  is too short to have earned more. It is not the cap: see `maxLines`. */
	const BASE_MAX_LINES: Record<ContentTier, number> = {
		nano: 2,
		micro: 4,
		strip: 4,
		rail: 4,
		card: 6,
		rich: 6
	};

	/** The ceiling however tall the box gets. Past ten lines the tile is a page,
	 *  not a glance — and this is where the ORIGINAL per-tier constants belong:
	 *  as one number about reading, rather than six numbers pretending to know
	 *  how tall a box is. */
	const HARD_MAX_LINES = 10;

	/** The size below which the line stops being worth reading. A candidate that
	 *  needs less than this is skipped, not shrunk. */
	const MIN_PX: Record<ContentTier, number> = {
		nano: 12,
		micro: 15,
		strip: 15,
		rail: 15,
		card: 16,
		rich: 18
	};

	/** Ceiling on the type, so a 616 x 932 tower is a poster and not a billboard
	 *  with two words on it. The box narrows it further below. */
	const MAX_PX = 84;

	/** A quote from the public collection, when the placement opted in and one
	 *  arrived. Declared up here because the LAYOUT has to know whether an
	 *  attribution row is possible before it can budget the line's height (see
	 *  `mayAttribute`); it is filled in by the fetch further down. */
	let quote = $state<Quote | null>(null);

	/** Does a line already say hello? Anchored on the greetings a writer really
	 *  opens with, so "Good enough today leaves something for tomorrow." is not
	 *  mistaken for one. */
	const HELLO_RE =
		/^\s*(good\s+(morning|afternoon|evening|day)|morning|afternoon|evening|hi|hey|hello)\b/i;

	// The greeting is the day's own hello, not a label for the widget, so it only
	// appears where there is a whole row to spare — and only where nothing else is
	// already saying it. The day's guidance usually IS a hello (the plan prompt
	// asks the model for "the intro greeting"), and the two come from different
	// clocks: the guidance was written this morning, this row reads the device
	// now, so a tile opened after lunch said "Good afternoon." directly above
	// "Good morning, Ash." — the first thing the eye lands on, contradicting
	// itself, for 20 px of the line's height.
	//
	// Gated on the SOURCES and never on the line that WON, for the same reason
	// `mayAttribute` asks the pool: `textH` is computed from this and the fit is
	// computed from `textH`, so reading `shown` here would close a loop. `aiLine`
	// and `plan.intro` are the two candidates that lead wherever this row renders
	// (`card` and up), and both are inputs to the fit rather than outputs of it.
	//
	// EITHER of them greeting is enough. Asking only about the one that would win
	// means guessing at the fit, and the failure modes are not symmetric: a hello
	// this row leaves unsaid is a quieter tile, while two of them disagreeing is
	// the tile telling you the wrong time of day.
	const helloSaid = $derived(HELLO_RE.test(aiLine ?? '') || HELLO_RE.test(ctx.plan?.intro ?? ''));
	// "Is there a whole row to spare" is a HEIGHT question, so it goes to the BOX
	// (DESIGN.md: ask the ladder about layout, never about an axis). It used to be
	// `tierAtLeast(tier, 'card')`, and a ladder comparison answers a different
	// question than it looks like it does: `rail` ranks BELOW `card`, so the
	// tallest boxes on the board — a 179 x 569 column, 101,851 px² — were refused
	// the row that a 264 x 264 card got with a third less area, purely for being
	// one cell wide. `box.tall` is the actual condition ("two cells down"), and it
	// is true at `rail`, `card` and `rich` alike while staying false on the one
	// shape that genuinely cannot spare 20 px: a 264 x 124 strip, whose whole body
	// is ~102 px tall.
	const showGreeting = $derived(ctx.isToday && box.tall && !helloSaid);
	// The quote mark goes where the box has room to give it, which is an AXIS
	// question and not a ladder one (`rail` outranks `strip` and is half its
	// width). Beside the line when there are two cells across; ABOVE it on a
	// rail, where 16 px of width is a sixth of the column but 16 px of height is
	// nothing — and where it turns a lone paragraph floating in a 124 x 404 box
	// into a composition that reaches both ends of it (rule 6).
	const glyphBeside = $derived(box.wide && tier !== 'nano');
	const glyphAbove = $derived(!box.wide && box.tall && tier !== 'nano');
	/** A web quote without its author is an uncredited quote, so the tiles that
	 *  cannot show one do not show the quote either (see `pool`). */
	const showAttribution = $derived(tierAtLeast(tier, 'strip'));
	/** Whether an attribution could appear at all — a fact about the POOL, not
	 *  about the line that won, so reserving room for it cannot feed back into
	 *  which line that is. */
	const mayAttribute = $derived(showAttribution && !!quote);
	// On a short, wide box the affordance rides at the END OF THE LINE'S ROW
	// rather than under it: a 264 x 124 strip has 218 px of width to spare and
	// 102 px of height to fight over, so 24 px of chrome belongs on the axis
	// there is more of. Same reason `landscape` asks the BOX and not the ladder.
	const chipInline = $derived(box.landscape && tier !== 'nano');
	/** The affordance itself. Gone in edit mode: the tile is not pressable while
	 *  the board is being arranged, so a control glyph there would be a promise
	 *  nothing keeps — and the 20-24 px it gives back is very nearly the 26 px the
	 *  drag pill just took off the height (`EDIT_PILL_PX`), which is the
	 *  difference between a line that fits at 124 x 98 and one that does not. */
	const showChip = $derived(tier !== 'nano' && !editing);
	const showFoot = $derived(tier !== 'nano' && ((showChip && !chipInline) || mayAttribute));

	// Chrome heights, as the numbers the classes below really are — the line's
	// budget is `box.h` minus these, and guessing twice is how a fitted layout
	// ends up one line too tall.
	/** `text-xs` line box (16) + `mb-1`. */
	const GREET_PX = 20;
	/** The affordance chip, and its `mt-1`. */
	const chipPx = $derived(tierAtLeast(tier, 'card') ? 24 : 20);
	const glyphPx = $derived(tier === 'rich' ? 20 : 16);
	/** `gap-2` between the quote mark (or the chip) and the line. */
	const GAP = 8;

	const inlineChip = $derived(showChip && chipInline);
	const footChip = $derived(showChip && !chipInline);
	const textW = $derived(
		box.w - (glyphBeside ? glyphPx + GAP : 0) - (inlineChip ? chipPx + GAP : 0)
	);
	const textH = $derived(
		box.h -
			(showGreeting ? GREET_PX : 0) -
			(glyphAbove ? glyphPx + 4 : 0) -
			(showFoot ? (footChip ? chipPx + 4 : 20) : 0)
	);

	// ── the face the line is set in ────────────────────────────────────────────

	let lineEl = $state<HTMLElement | null>(null);
	let face = $state<Face>(DEFAULT_FACE);
	/** Bumped when the FACE STRING stayed the same but its metrics did not — a
	 *  webfont finishing its load. Without it the first measurement (taken against
	 *  whatever fallback was on screen, and Georgia is ~20% narrower than
	 *  Fraunces) would stand for the rest of the session, and the fitted size
	 *  would be a size for a face nobody is reading. */
	let faceEpoch = $state(0);
	// Deliberately NOT `$state`: the effect below compares against it, and reading
	// `face` there would make the effect its own dependency.
	let lastFace: Face = DEFAULT_FACE;

	$effect(() => {
		const el = lineEl;
		if (!el || typeof document === 'undefined') return;
		let alive = true;
		const read = () => {
			if (!alive) return;
			const cs = getComputedStyle(el);
			const next: Face = { family: cs.fontFamily, weight: cs.fontWeight, style: cs.fontStyle };
			if (
				next.family === lastFace.family &&
				next.weight === lastFace.weight &&
				next.style === lastFace.style
			)
				return;
			lastFace = next;
			face = next;
		};
		const remeasure = () => {
			if (!alive) return;
			resetFaceMetrics();
			read();
			faceEpoch += 1;
		};
		read();
		// Three things move the metrics after first paint: the webfont finishing its
		// load (same family string, different widths — hence `faceEpoch`), any
		// later font load, and the app's font axis (`data-app-font` on <html>,
		// which the user can change in settings without a reload). Atkinson and
		// OpenDyslexic are materially wider than Fraunces, so a stale face is a
		// clipped line.
		void document.fonts?.ready.then(remeasure).catch(() => {});
		document.fonts?.addEventListener?.('loadingdone', remeasure);
		const mo = new MutationObserver(read);
		mo.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-app-font']
		});
		return () => {
			alive = false;
			document.fonts?.removeEventListener?.('loadingdone', remeasure);
			mo.disconnect();
		};
	});

	// ── what the line says ─────────────────────────────────────────────────────

	const webQuotes = $derived(ctx.config.webQuotes === true);

	// Greeting from the device clock (the widget cannot reach the app's tz prefs;
	// the device runs in the user's zone). Today only.
	const hour = new Date().getHours();
	const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

	$effect(() => {
		// Not fetched where it could not be credited — see `showAttribution`.
		if (!webQuotes || !showAttribution) {
			quote = null;
			return;
		}
		let alive = true;
		void fetchQuote().then((q) => {
			if (alive) quote = q;
		});
		return () => {
			alive = false;
		};
	});

	const hasIntro = $derived(!!(ctx.isToday && ctx.plan?.intro));
	const base = $derived.by<Quote[]>(() => {
		const out: Quote[] = [];
		if (hasIntro) out.push({ text: ctx.plan!.intro });
		for (const l of WARM_LINES) out.push({ text: l });
		return out;
	});
	const pool = $derived(quote ? [...base, quote] : base);

	// Stable per-day starting point (no flicker on re-render). Turn 0 shows the
	// day's own guidance (or a stable warm line otherwise); a press walks the rest.
	const daySeed = $derived([...ctx.date].reduce((a, c) => a + c.charCodeAt(0), 0));
	const idx = $derived.by(() => {
		if (turn === 0) return hasIntro ? 0 : daySeed % Math.max(1, base.length);
		if (hasIntro) {
			const rest = Math.max(1, pool.length - 1);
			return 1 + ((daySeed + turn - 1) % rest);
		}
		return (daySeed + turn) % Math.max(1, pool.length);
	});

	// ── fitting it ─────────────────────────────────────────────────────────────

	/**
	 * The ceiling on the type, on the two axes the MEASURE does not cover.
	 *
	 * `MAX_PX` keeps a 616 x 932 tower a poster rather than a billboard, and
	 * `textH / 2` says one line may not eat half the height — under that a
	 * two-line quote is a box with a hole down the middle of it.
	 *
	 * The width used to be here too, as a flat `textW / 3.2`. That was the right
	 * idea with the arithmetic left out — a ~6-character minimum line is the
	 * ladder, not a floor under it — and it is now `MIN_CHARS_PER_LINE`, applied
	 * inside the fit where the wrap is, because "how many characters land on a
	 * line" is answerable exactly there and only estimable here.
	 */
	const maxPx = $derived(Math.min(MAX_PX, textH / 2));

	/**
	 * Most lines this BOX will carry — a function of the measured height, not of
	 * the tier alone.
	 *
	 * A per-tier constant was the bug it looks least like. `rail` covers a 124 x
	 * 264 box and a 179 x 569 one, and capping both at four lines meant the line
	 * count could not grow, so the SIZE could not grow either (a bigger face
	 * needs more lines in a 153 px column, and more lines were refused) — a 1x3
	 * column rendered the same sentence at the same 17 px as the 1x1 tile beside
	 * it, with ~200 px of dead air above and below. Tripling a cell's height
	 * added no information and no legibility, which is rule 6 exactly, and the
	 * audit's reach probe cannot see it: the quote mark at the top and the chip
	 * at the bottom make the CONTENT BOX span a cell that is mostly empty.
	 *
	 * So the height decides, bounded on both sides: `BASE_MAX_LINES` where the
	 * box is short (a 374 x 179 strip really does read as a wall at nine lines),
	 * `HARD_MAX_LINES` where it is tall. `MIN_PX[tier] * lh` is the shortest a
	 * line can be here, so this is "how many of the smallest legible lines the
	 * height could hold" — the fit then takes the LARGEST size within it, which
	 * is what turns the extra height into bigger type instead of more fragments.
	 *
	 * This is the budget the HEIGHT allows; the fit narrows it again by what the
	 * MEASURE allows (`minChars` — a 77-character sentence gets six lines, not
	 * ten, however tall the box is). Two different questions, so two bounds: this
	 * one cannot see the text, and that one cannot see the box.
	 */
	const maxLines = $derived.by(() => {
		// Same reason `shown` reads it: a webfont finishing its load moves the
		// metrics without moving the family string, and `faceLineHeight` is cached
		// per face — so the epoch is what says "measure again".
		void faceEpoch;
		return Math.max(
			BASE_MAX_LINES[tier],
			Math.min(HARD_MAX_LINES, rowsThatFit(textH, MIN_PX[tier] * faceLineHeight(face), 0))
		);
	});

	/** The best candidate that fits WHOLE, the size it fits at, and how many
	 *  lines that took (the leading below spends what those lines left over). */
	const shown = $derived.by<{
		text: string;
		author?: string;
		px: number;
		lines: number;
		lh: number;
	}>(() => {
		const f = face;
		// The webfont finishing its load changes the metrics without changing the
		// family string, so the fit has to depend on the epoch, not just the face.
		void faceEpoch;
		const lim = {
			w: textW,
			h: textH,
			maxLines,
			min: MIN_PX[tier],
			max: maxPx,
			minChars: MIN_CHARS_PER_LINE
		};
		const attempt = (q: Quote) => {
			const fit = fitFontPx(wordsOf(q.text), f, lim);
			if (!fit.px) return null;
			return {
				text: q.text,
				author: showAttribution ? q.author : undefined,
				px: fit.px,
				lines: fit.lines,
				lh: fit.lh
			};
		};
		// The AI line was written to this tier's word budget, so it leads.
		if (aiLine) {
			const hit = attempt({ text: aiLine });
			if (hit) return hit;
		}
		// Where the walk starts. Normally `idx` — but on the FIRST view of a tile
		// too small for the day's guidance, `idx` is the guidance's own slot and
		// walking forward from it always lands on the same next line, so the first
		// press had a one-in-fourteen chance of appearing to do nothing. Start that
		// case at the day's own warm line instead, past the slot that cannot fit.
		let start = idx;
		if (turn === 0 && hasIntro) {
			const lead = attempt(pool[0]);
			if (lead) return lead;
			start = 1 + (daySeed % Math.max(1, base.length - 1));
		}
		for (let i = 0; i < pool.length; i++) {
			const hit = attempt(pool[(start + i) % pool.length]);
			if (hit) return hit;
		}
		// NOTHING in the vocabulary fits at this tier's floor. That is a real box:
		// a 124 x 98 tile (a phone 1x1 with the drag pill on it) set in
		// OpenDyslexic, whose line box is a third taller than Fraunces's. Show the
		// shortest thing Pendi has to say, and drop the legibility floor rather
		// than the words — small type still says something, and an overrun says
		// nothing while looking broken. `min: 8` is low enough that every box the
		// board can produce clears it.
		//
		// `minChars: 0` for the same reason `min` drops: the MEASURE is a
		// legibility floor too, and this is the branch that has already given up
		// on those. Left in, it bound the OpenDyslexic 124 px tile to two lines
		// (28 characters over two) and set them at 10 px in a box that held three
		// at 14 — a 53% fill, i.e. it turned "nothing fits" into a rule 3 underfill
		// on the way past. `fitFontPx`'s own floor (never below what `min` needs)
		// cannot catch that here, because `min` is 8 in this call and 8 px lines
		// are wide enough to satisfy any measure.
		let shortest = WARM_LINES[0];
		for (const l of WARM_LINES) if (l.length < shortest.length) shortest = l;
		const last = fitFontPx(wordsOf(shortest), f, { ...lim, min: 8, maxLines: 12, minChars: 0 });
		if (last.px) return { text: shortest, px: last.px, lines: last.lines, lh: last.lh };
		// Not even that: the box has not been measured yet (the one frame before
		// the shell's bindings land). Render the SMALLEST layout, which is what a
		// pre-measure frame must always be.
		return { text: shortest, px: MIN_PX[tier], lines: 1, lh: faceLineHeight(f) };
	});

	/**
	 * Leading, as the leftovers of the fit rather than a constant.
	 *
	 * Line count is granular — the step from two lines to three is a third of the
	 * block — so the largest size that fits often leaves 20-40 px of the box
	 * unused, and a quote pinned tight in the middle of that reads as floating
	 * (rule 6; it is what left a 478 x 149 desktop banner at 53% reach). Spending
	 * the remainder on LEADING fills the box with air a quote actually wants,
	 * instead of margin it does not.
	 *
	 * Never below `shown.lh`, the face's own tightest line box — that is what the
	 * fit budgeted with, and going under it shaves the ink off the first line
	 * rather than the box off the paragraph.
	 *
	 * The ceiling is looser on a PORTRAIT box, where what bounds the size is the
	 * width (a word wider than a 153 px column overruns at any line count), so
	 * the height is left over however many lines are allowed: a five-word warm
	 * line in a 179 x 569 rail runs out of width at ~43 px and leaves a third of
	 * the column empty at 1.6. A poster wants that air between its lines, not
	 * under them.
	 */
	const leadMax = $derived(box.portrait ? MAX_LINE_HEIGHT_PORTRAIT : MAX_LINE_HEIGHT);
	const leading = $derived(
		Math.max(shown.lh, Math.min(leadMax, (textH - 1) / Math.max(1, shown.lines * shown.px)))
	);
</script>

<div class="flex h-full min-w-0 flex-col">
	{#if showGreeting}
		<span class="mb-1 shrink-0 truncate text-xs font-medium text-muted-foreground">{greeting}.</span
		>
	{/if}

	<!-- The line owns the height and centres inside it, rather than hugging its
	     own content and pinning that lump to the top (DESIGN.md rule 6). -->
	<div class="flex min-h-0 min-w-0 flex-1 items-center gap-2">
		<!-- The quote mark rides with the TEXT BLOCK, not with the row: the block is
		     what is centred in a tall box, and an opening quote mark pinned to the
		     top of a 900 px tower is 300 px away from the sentence it opens. That
		     is why BOTH placements live in here — `glyphAbove` used to render as a
		     sibling of this row, which pinned it to the very top of the body and
		     stranded it ~250 px above the first word of the sentence it opens, on
		     exactly the rails the comment was written about. Stacked or beside, it
		     travels with the paragraph. -->
		<div
			class={glyphAbove
				? 'flex min-w-0 flex-1 flex-col gap-1'
				: 'flex min-w-0 flex-1 items-start gap-2'}
		>
			{#if glyphAbove || glyphBeside}
				<QuoteIcon
					class="{tier === 'rich' ? 'size-5' : 'size-4'} shrink-0 text-primary/60"
					style={glyphBeside ? `margin-top: ${Math.round(shown.px * 0.16)}px` : ''}
				/>
			{/if}
			<!-- `text-balance` evens the ragged edge WITHOUT changing the line count
			     the fitter simulated. `text-pretty` would not: it pushes a word down
			     to avoid an orphan, which is a line the fitter never budgeted for. -->
			<!-- `flex-1` beside the glyph (it takes the rest of the ROW), `w-full`
			     under it: `flex-1` in a column is a HEIGHT instruction, and an
			     auto-height column would size the paragraph off a zero basis. -->
			<p
				bind:this={lineEl}
				class="min-w-0 {glyphAbove
					? 'w-full'
					: 'flex-1'} text-balance break-words font-display font-medium"
				style="font-size: {shown.px}px; line-height: {leading}"
			>
				{shown.text}
			</p>
		</div>
		{#if inlineChip}
			{@render chip()}
		{/if}
	</div>

	{#if showFoot}
		<div class="mt-1 flex shrink-0 items-center gap-2">
			{#if shown.author}
				<cite class="min-w-0 truncate text-xs not-italic text-muted-foreground">{shown.author}</cite
				>
			{/if}
			{#if footChip}
				{@render chip()}
			{/if}
		</div>
	{/if}
</div>

<!-- The press target is the whole tile (the shell's frame), so this is an
     AFFORDANCE, not a second control: it says the tile has another line in it. A
     bare clickable text row would be the invisible target rule 8 forbids, and a
     real button here would be an interactive descendant of the frame's
     `role="button"` — invalid ARIA, and a 20 px target where the tile is 124. -->
{#snippet chip()}
	<span
		class="{tierAtLeast(tier, 'card')
			? 'size-6'
			: 'size-5'} ml-auto grid shrink-0 place-items-center self-center rounded-full bg-muted text-muted-foreground/80"
	>
		<RefreshCw aria-hidden="true" class={tierAtLeast(tier, 'card') ? 'size-3.5' : 'size-3'} />
		<!-- The frame is the button, and a button takes its accessible name from
		     what it CONTAINS. So the gesture gets said here, in the one place that
		     does not cost the line: an `aria-label` on the frame would name the
		     tile "Show another line" and hide the sentence a screen reader is here
		     to read. -->
		<span class="sr-only">Show another line</span>
	</span>
{/snippet}
