<script lang="ts">
	// The Weather widget — the day's conditions in its own dashboard tile. Reads
	// ctx.plan.weather (the SAME consensus-corrected summary the timeline uses; no
	// fetch of its own).
	//
	// ONE RANKED LIST, ONE ROW BUDGET. Every size is decided by the MEASURED box
	// the shell hands the body, never by the size token and never by a fresh
	// `cw < 150` (that gate is what put the hero + stretch list + sunrise/sunset
	// footer inside a 159 px phone tile and clipped two of the three). The day's
	// facts are ranked once, by what actually changes a plan, and each tier shows
	// the top N that fit WHOLE (DESIGN.md rule 2):
	//
	//   micro  the headline only — glyph, temperature, and the condition in two
	//          words. A 124 px tile holds nothing else whole, so nothing else is
	//          drawn; the stretches and the sun are there from `strip` up.
	//   strip  the headline on the left, the facts in a column down the right.
	//   rail   the headline stacked over the same facts, whose rows breathe into
	//          whatever the headline leaves (rule 6).
	//   card   the same, with room for each stretch's own phrasing.
	//   rich   plus sunrise/sunset as a footer pair — the extra a three-cell box
	//          has the room for, and the reason the sun leaves the fact list there.
	//
	// The HEADLINE takes whatever the facts and the footer leave, and the glyph and
	// temperature scale to it, so a 616 px iPad tile is a bold reading of the day
	// rather than a phone tile floating in a dead box.
	//
	// WHAT THE TILE NO LONGER SAYS. The tense ("Right now" / "Forecast") spent a
	// whole line glossing a number that is already the number for the day on
	// screen; it is the header's title now, so it costs no body height and says
	// nothing at all on today. Weather has no detail surface, so nothing else was
	// cut — every fact still reaches the tile at the first size that can hold it.
	import type { Component } from 'svelte';
	import type { WidgetProps } from '../../types.js';
	import type { WeatherSummary, WeatherEvent } from '@pendi/types';
	import WidgetShell from '../../widget-shell.svelte';
	import {
		ROW_GAP_PX,
		rowsThatFit,
		tierAtLeast,
		tierAtMost,
		type ContentBox,
		type ContentTier
	} from '../../sizes.js';
	import {
		Sun,
		Moon,
		CloudSun,
		CloudMoon,
		Cloud,
		CloudFog,
		CloudDrizzle,
		CloudRain,
		CloudRainWind,
		CloudSnow,
		CloudLightning,
		Sunrise,
		Sunset,
		Wind,
		RotateCw
	} from '@lucide/svelte';

	let { ctx, editing, size }: WidgetProps = $props();

	/** A lucide glyph, as a value we can put in a table. */
	type Glyph = Component<{ class?: string; size?: number | string }>;

	// Reload: re-poll the weather (force, bypassing the server's cache) for when
	// the last poll is too old — the app rebuilds the plan and ctx.plan.weather
	// updates. It lives in the shell's header, so it costs the body nothing and is
	// visible rather than hover-revealed; below `strip` there is no header and it
	// drops (rule 7 — the reading itself is the tile's reason to exist, and the
	// same control is one size up).
	let refreshing = $state(false);
	async function reload(e: MouseEvent) {
		e.stopPropagation();
		if (refreshing || editing || !ctx.refreshPlan) return;
		refreshing = true;
		try {
			await ctx.refreshPlan({ force: true });
		} finally {
			refreshing = false;
		}
	}

	const weather = $derived(ctx.plan?.weather ?? null);
	const todayStr = new Date().toISOString().slice(0, 10);
	/** The tense, as the header's title. It only has something to say when the day
	 *  on screen is not today; on today it is simply the widget's name. */
	const title = $derived(ctx.isToday ? 'Weather' : ctx.date < todayStr ? 'That day' : 'Forecast');

	function iconFor(w: WeatherSummary): Glyph {
		const c = w.code;
		const day = w.isDaylight !== false;
		if (c >= 95) return CloudLightning;
		if (c === 85 || c === 86) return CloudSnow;
		if (c >= 80) return CloudRainWind;
		if (c >= 71) return CloudSnow;
		if (c >= 61) return CloudRain;
		if (c >= 51) return CloudDrizzle;
		if (c === 45 || c === 48) return CloudFog;
		if (c === 3) return Cloud;
		if (c === 1 || c === 2) return day ? CloudSun : CloudMoon;
		return day ? Sun : Moon; // 0 — clear
	}
	function accentFor(c: number): string {
		if (c >= 95) return 'text-kind-rest';
		if (c >= 51) return 'text-sky-500';
		if (c === 45 || c === 48 || c === 3) return 'text-muted-foreground';
		return 'text-primary';
	}

	const Icon = $derived(weather ? iconFor(weather) : Cloud);
	const accent = $derived(weather ? accentFor(weather.code) : 'text-muted-foreground');
	const tempText = $derived(weather ? `${Math.round(weather.tempC)}°` : '');
	const hasSun = $derived(!!(weather && (weather.sunrise || weather.sunset)));

	// ── the facts ────────────────────────────────────────────────────────────

	/** A stretch's glyph and its one-word name — what a 98 px rail row can say
	 *  when the server's own phrasing ("Rain through the afternoon") has nowhere
	 *  to go. All three are always available; the measured row picks one. */
	const EVENT_ICON: Record<WeatherEvent['kind'], Glyph> = {
		cloudy: Cloud,
		fog: CloudFog,
		drizzle: CloudDrizzle,
		rain: CloudRain,
		showers: CloudRainWind,
		snow: CloudSnow,
		thunderstorm: CloudLightning,
		breezy: Wind,
		gusty: Wind
	};
	// One word, because the whole row — glyph, name and time — has 98 px to live
	// in on a 1×2 phone tile, and a name that ellipses to "Bree…" says less than
	// the glyph beside it already did.
	const EVENT_WORD: Record<WeatherEvent['kind'], string> = {
		cloudy: 'Cloud',
		fog: 'Fog',
		drizzle: 'Drizzle',
		rain: 'Rain',
		showers: 'Showers',
		snow: 'Snow',
		thunderstorm: 'Storm',
		breezy: 'Wind',
		gusty: 'Gusts'
	};
	const EVENT_TONE: Record<WeatherEvent['kind'], string> = {
		cloudy: 'text-muted-foreground',
		fog: 'text-muted-foreground',
		drizzle: 'text-sky-500',
		rain: 'text-sky-500',
		showers: 'text-sky-500',
		snow: 'text-sky-500',
		thunderstorm: 'text-kind-rest',
		breezy: 'text-muted-foreground',
		gusty: 'text-muted-foreground'
	};

	/** A clock time as short as it can be said — `2pm`, `2:30pm`, `14:00`. A fact
	 *  row is ~90 px wide on a phone and `2:00pm` spends a third of it on two
	 *  zeros. The footer, which has the room, keeps {@link clock}. */
	function shortClock(hhmm: string): string {
		if (!ctx.hour12) return hhmm;
		const [h, m] = hhmm.split(':').map(Number);
		const ap = h < 12 ? 'am' : 'pm';
		const h12 = h % 12 || 12;
		return m ? `${h12}:${String(m).padStart(2, '0')}${ap}` : `${h12}${ap}`;
	}
	/** A stretch's span with the meridiem said once — `2–4pm`, `14–16`. */
	function shortRange(a: string, b: string): string {
		const [ah, am] = a.split(':').map(Number);
		const [bh, bm] = b.split(':').map(Number);
		if (!ctx.hour12) {
			return am === 0 && bm === 0 ? `${a.slice(0, 2)}–${b.slice(0, 2)}` : `${a}–${b}`;
		}
		const start = shortClock(a);
		const end = shortClock(b);
		// Same half of the day: `2–4pm` rather than `2pm–4pm`.
		return ah < 12 === bh < 12 ? `${start.replace(/am|pm/, '')}–${end}` : `${start}–${end}`;
	}
	function clock(hhmm: string): string {
		if (!ctx.hour12) return hhmm;
		const [h, m] = hhmm.split(':').map(Number);
		const ap = h < 12 ? 'am' : 'pm';
		return `${h % 12 || 12}:${String(m).padStart(2, '0')}${ap}`;
	}

	interface Fact {
		key: string;
		icon: Glyph;
		/** One word — what a narrow row says, and what a screen reader hears on a
		 *  row too narrow to say anything at all. */
		word: string;
		/** The server's own phrasing, for the tiers with a line to spend on it. */
		phrase: string;
		time: string;
		tone: string;
	}

	const events = $derived<WeatherEvent[]>(weather?.events ?? []);
	const isWind = (e: WeatherEvent) => e.kind === 'breezy' || e.kind === 'gusty';

	/**
	 * The day's facts under the headline, ranked by what changes a plan: a stretch
	 * of rain moves what you do, then the light (sunset first — by the time anyone
	 * glances at a board, sunrise has usually happened), then wind, which is worth
	 * knowing but rarely worth re-planning around. The row budget takes the top N,
	 * so a smaller tile shows fewer facts WHOLE rather than all of them clipped.
	 *
	 * `withSun` is false at `rich`, where the pair has its own footer and would
	 * otherwise be said twice.
	 */
	function rankedFacts(withSun: boolean): Fact[] {
		const w = weather;
		if (!w) return [];
		const stretch = (e: WeatherEvent): Fact => ({
			key: `${e.startLocal}-${e.kind}`,
			icon: EVENT_ICON[e.kind],
			word: EVENT_WORD[e.kind],
			phrase: e.label,
			time: shortRange(e.startLocal, e.endLocal),
			tone: EVENT_TONE[e.kind]
		});
		// `Sets`/`Rises` rather than `Sunset`/`Sunrise`: with the glyph in front of
		// it the verb is unambiguous, and the long form ellipsed to "Su…" on both
		// rows — two facts made indistinguishable by four pixels.
		const sun: Fact[] = [];
		if (withSun && w.sunset)
			sun.push({
				key: 'sunset',
				icon: Sunset,
				word: 'Sets',
				phrase: 'Sunset',
				time: shortClock(w.sunset),
				tone: 'text-orange-500'
			});
		if (withSun && w.sunrise)
			sun.push({
				key: 'sunrise',
				icon: Sunrise,
				word: 'Rises',
				phrase: 'Sunrise',
				time: shortClock(w.sunrise),
				tone: 'text-amber-500'
			});
		return [
			...events.filter((e) => !isWind(e)).map(stretch),
			...sun,
			...events.filter(isWind).map(stretch)
		];
	}

	/**
	 * Ranked for the CUT, ordered for the EYE.
	 *
	 * Sunset outranks sunrise so that a tile with room for only one of them shows
	 * the one that is still ahead of you — but when both survive the budget,
	 * reading "Sets 7:44pm" above "Rises 6:12am" is just the day backwards. So the
	 * pair is put back in chronological order once it is known both are staying.
	 */
	function ordered(facts: Fact[]): Fact[] {
		const set = facts.findIndex((f) => f.key === 'sunset');
		const rise = facts.findIndex((f) => f.key === 'sunrise');
		if (set < 0 || rise < 0) return facts;
		const out = facts.slice();
		[out[set], out[rise]] = [out[rise], out[set]];
		return out;
	}

	// ── the ladder's own metrics ─────────────────────────────────────────────
	// Component measurements, not density thresholds: the tier still comes from
	// `contentBox`, and these only answer "how much room does my own chrome take"
	// so `rowsThatFit` can be given an honest budget (rule 2's `reserve`).

	/** A fact row's minimum height, per tier: one text line at `strip`/`rail`, a
	 *  roomier one at `card`, a chip at `rich`. A big box wants rows with presence,
	 *  not more of them — there are only ever a handful of facts. */
	const FACT_ROW_PX: Record<ContentTier, number> = {
		nano: 16,
		micro: 16,
		strip: 16,
		rail: 16,
		card: 24,
		// A chip: `py-1.5` around one `text-sm` line. Deliberately not the 40 it
		// looks like it wants — at 40 a tablet `panel` had room for exactly one
		// fact and dropped the other, and two whole rows beat one roomy one.
		rich: 32
	};
	/** How far a row may stretch into the space the headline left, as a multiple
	 *  of its own height. Past this the surplus reads better as a bigger
	 *  temperature than as two enormous chips — which is why `rich`, whose rows
	 *  start at 40 px, may grow least. */
	const ROW_GROWTH: Record<ContentTier, number> = {
		nano: 1,
		micro: 1,
		strip: 3,
		rail: 2.5,
		card: 2.4,
		rich: 1.6
	};
	/** A headline is bound by the box ACROSS: past about this much of the width
	 *  the glyph and the number have nowhere left to grow, and every further pixel
	 *  of height is dead air above them. A 300 × 932 column is the case — a 3-span
	 *  height on a 2-column phone board — and there the rows take the surplus
	 *  instead, up to {@link ROW_MAX_GROWTH}. */
	const HERO_MAX_ASPECT = 1.25;
	/** The ceiling on that: past 4× its own height a row is a banner with a word
	 *  in it, and the remaining air reads better split around the headline. */
	const ROW_MAX_GROWTH = 4;
	/** The rule and padding above a stacked fact list (`mt-2 border-t pt-2`). */
	const LIST_TOP_PX = 17;
	/** The sunrise/sunset footer at `rich`: its rule, its padding and a two-line
	 *  chip. Deliberately generous — over-reserving costs a row, under-reserving
	 *  clips, and a line box depends on which of the five app faces is loaded. */
	const FOOTER_PX = 68;
	/** The smallest headline worth rendering: a temperature line and its caption. */
	const HERO_MIN_PX = 46;
	/** The headline's share of a stacked body, before the facts are counted. The
	 *  facts get the rest; whatever they don't use comes back to the headline. */
	const HERO_SHARE = 0.46;
	/** The caption (the condition) under the temperature, per tier. */
	const CAPTION_PX: Record<ContentTier, number> = {
		nano: 0,
		micro: 15,
		strip: 17,
		rail: 17,
		card: 21,
		rich: 25
	};
	/** The fact column beside a headline: a share of the box, never under the width
	 *  of a glyph and a time. Arithmetic rather than a second measurement inside
	 *  the shell's body — the headline's own scale is computed from what it
	 *  leaves. */
	const FACT_COL_MIN_PX = 96;
	const FACT_COL_MAX_PX = 240;
	const FACT_COL_SHARE = 0.42;
	/**
	 * The width a one-line fact row needs before its NAME is worth rendering: a
	 * glyph, the longest name in the set ("Showers"), a time and their gaps —
	 * measured against the WIDEST face the app ships, not the one it was designed
	 * in. OpenDyslexic runs about 0.72em a character at 11px, half again wider
	 * than Inter, and under this width the name ellipses to "R…" on every row: two
	 * different facts made to look the same, which is worse than not naming them.
	 * The glyph is already the name there, and the full phrasing is one size up.
	 */
	const NAMED_ROW_PX = 130;
	/** `19°` in tabular figures runs about this many ems per character (a digit is
	 *  ~0.6em, the degree ~0.45em), which is how a temperature is scaled to its box
	 *  without measuring the text — and why `-10°` comes out a step smaller. */
	const TEMP_EM_PER_CHAR = 0.58;

	const CAPTION_TEXT: Record<ContentTier, string> = {
		nano: 'text-[10px]',
		micro: 'text-[11px]',
		strip: 'text-xs',
		rail: 'text-xs',
		card: 'text-sm',
		rich: 'text-base'
	};
	const FACT_ICON: Record<ContentTier, string> = {
		nano: 'size-3',
		micro: 'size-3',
		strip: 'size-3.5',
		rail: 'size-3.5',
		card: 'size-4',
		rich: 'size-[18px]'
	};
	const FACT_TEXT: Record<ContentTier, string> = {
		nano: 'text-[11px]',
		micro: 'text-[11px]',
		strip: 'text-[11px]',
		rail: 'text-[11px]',
		card: 'text-xs',
		rich: 'text-sm'
	};

	const clamp = (lo: number, hi: number, v: number) => Math.max(lo, Math.min(hi, v));

	interface Layout {
		/** Facts beside the headline rather than under it. */
		side: boolean;
		/** Width of that column, when there is one. */
		colW: number;
		facts: Fact[];
		rowH: number;
		footer: boolean;
		caption: boolean;
		/** What a fact row says beside its glyph: the server's own phrasing, the
		 *  one-word name, or nothing — the glyph, when the row is too narrow to
		 *  name anything without ellipsing it to a letter. */
		label: 'phrase' | 'word' | 'none';
		/** Rows painted as chips. Always at `rich`, and wherever a row has grown
		 *  tall enough that bare text in it would read as floating rather than as
		 *  a row — a surface is what makes 96 px of height look deliberate. */
		chip: boolean;
		/** The headline takes the height itself, because nothing else in the body
		 *  reaches both edges of the box. When something does, the headline is a
		 *  centred group instead — a temperature and its caption pushed to
		 *  opposite ends of a 250 px column is not a headline, it is two orphans. */
		stretch: boolean;
		/** Headline flush left rather than centred. Only a `strip`, where the box
		 *  is a band and every pixel between the glyph and the facts is width the
		 *  condition could have been using. */
		left: boolean;
		tempPx: number;
		iconPx: number;
		/** Glyph above the temperature — a headline taller than it is wide. */
		stacked: boolean;
	}

	/**
	 * Glyph and temperature scaled to the headline's OWN room: bounded across so
	 * `19°` never runs into the glyph (and `-10°`, a character wider, still
	 * doesn't), and down so neither pushes the caption out of the box. Both bounds
	 * are needed — a 98 px rail is short of width and a 616 px block is short of
	 * nothing, and the same expression has to be right in both.
	 */
	function heroScale(w: number, h: number, captionH: number) {
		const scaleH = Math.max(0, h - captionH);
		// Stacked when the headline's room is taller than it is wide: a narrow
		// column can afford a big glyph above the number but not beside it.
		const stacked = h > w;
		const chars = Math.max(2, tempText.length);
		const byWidth = (w * (stacked ? 0.94 : 0.56)) / (chars * TEMP_EM_PER_CHAR);
		return {
			stacked,
			tempPx: Math.round(clamp(14, 220, Math.min(byWidth, scaleH * (stacked ? 0.4 : 0.64)))),
			iconPx: Math.round(
				clamp(12, 200, Math.min(w * (stacked ? 0.72 : 0.32), scaleH * (stacked ? 0.38 : 0.7)))
			)
		};
	}

	/**
	 * The whole layout decision, from the measured box alone.
	 *
	 * Order matters: the facts are budgeted against a FLOOR for the headline, and
	 * then the headline is given back everything the facts did not use — which is
	 * what stops a two-fact list leaving a dead 40% in a 616 px tile (rule 6).
	 */
	function layoutOf(box: ContentBox): Layout {
		const tier = box.tier;
		const capH = CAPTION_PX[tier];
		const base = { side: false, colW: 0, facts: [] as Fact[], rowH: 0, footer: false };

		// One headline fact and a two-word caption; `nano` drops even the caption.
		if (tierAtMost(tier, 'micro')) {
			const caption = tier !== 'nano';
			return {
				...base,
				caption,
				label: 'none',
				chip: false,
				stretch: true,
				left: false,
				...heroScale(box.w, box.h, caption ? capH : 0)
			};
		}

		const footer = tierAtLeast(tier, 'rich') && hasSun;
		const ranked = rankedFacts(!footer);
		const rowPx = FACT_ROW_PX[tier];
		const phrase = tierAtLeast(tier, 'card');
		/** A row names what it shows only when the name survives the widest face. */
		const labelIn = (w: number): Layout['label'] =>
			phrase ? 'phrase' : w >= NAMED_ROW_PX ? 'word' : 'none';
		// Side by side wherever the box is a horizontal band: every `strip` is one,
		// and so is the 616 × 300 two-cell tile at the top of the mobile band. Ask
		// the BOX about aspect, never the ladder.
		const side = tier === 'strip' || (box.landscape && !tierAtLeast(tier, 'rich'));

		const grow = ROW_GROWTH[tier];
		if (side) {
			const n = Math.min(ranked.length, rowsThatFit(box.h, rowPx));
			const rowH = n
				? Math.min(Math.round(rowPx * grow), Math.floor((box.h - (n - 1) * ROW_GAP_PX) / n))
				: 0;
			const colW = n
				? Math.round(clamp(FACT_COL_MIN_PX, FACT_COL_MAX_PX, box.w * FACT_COL_SHARE))
				: 0;
			return {
				side: true,
				colW,
				facts: ordered(ranked.slice(0, n)),
				rowH,
				footer: false,
				caption: true,
				label: labelIn(colW),
				chip: false,
				// Beside the headline, the column is the only thing that can reach
				// both edges — and it only does when its rows really fill it.
				stretch: n * rowH + (n - 1) * ROW_GAP_PX < box.h * 0.8,
				left: tier === 'strip',
				...heroScale(Math.max(0, box.w - (colW ? colW + 8 : 0)), box.h, capH)
			};
		}

		const footH = footer ? FOOTER_PX : 0;
		const floor = Math.max(HERO_MIN_PX, Math.round(box.h * HERO_SHARE));
		const avail = box.h - floor - LIST_TOP_PX - footH;
		const n = Math.min(ranked.length, rowsThatFit(avail, rowPx));
		// Two ceilings on how tall a row gets, and the taller one wins: what the
		// tier thinks is graceful, and what is left once the headline has all the
		// height it can actually use. Then the budget itself caps both — a row can
		// never be taller than the room the count was worked out from.
		const perRowFits = n ? Math.floor((avail - (n - 1) * ROW_GAP_PX) / n) : 0;
		const spare = Math.max(
			0,
			box.h - Math.max(floor, box.w * HERO_MAX_ASPECT) - LIST_TOP_PX - footH
		);
		const perRowSpare = n ? Math.floor((spare - (n - 1) * ROW_GAP_PX) / n) : 0;
		const rowH = n
			? clamp(
					rowPx,
					perRowFits,
					Math.max(Math.round(rowPx * grow), Math.min(perRowSpare, rowPx * ROW_MAX_GROWTH))
				)
			: 0;
		const listH = n ? n * rowH + (n - 1) * ROW_GAP_PX + LIST_TOP_PX : 0;
		const heroH = Math.max(0, box.h - listH - footH);
		return {
			side: false,
			colW: 0,
			facts: ordered(ranked.slice(0, n)),
			rowH,
			footer,
			caption: true,
			// Stacked, the list is the body's full width.
			label: labelIn(box.w),
			chip: tierAtLeast(tier, 'rich') || (phrase && rowH >= rowPx * 1.8),
			// Stacked, the list (and the footer under it) always reach the bottom —
			// so only a body with no facts at all asks the headline to.
			stretch: n === 0,
			left: false,
			...heroScale(box.w, heroH, capH)
		};
	}

	/** The unavailable state's glyph, scaled so an empty 616 px tile still reads
	 *  as a considered surface rather than a lost thumbnail. */
	const emptyGlyphPx = (box: ContentBox) =>
		Math.round(clamp(20, 160, Math.min(box.w * 0.6, box.h * 0.45)));
</script>

<!-- Passed only when there is something to refresh; the SHELL decides which sizes
     render it (its `actionFrom`), so no `{#if}` about size belongs in here. -->
{#snippet refresh()}
	<button
		type="button"
		class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors pointer-coarse:size-9 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
		title="Refresh the weather"
		aria-label="Refresh the weather"
		disabled={refreshing || editing}
		onclick={reload}
	>
		<RotateCw class="size-3.5 {refreshing ? 'animate-spin' : ''}" />
	</button>
{/snippet}

<WidgetShell
	{title}
	{size}
	{editing}
	icon={CloudSun}
	action={ctx.refreshPlan && weather ? refresh : undefined}
>
	{#snippet children(box)}
		{@const L = layoutOf(box)}
		{#if weather}
			<div class="flex h-full min-h-0 w-full {L.side ? 'items-stretch gap-2' : 'flex-col'}">
				<!-- THE HEADLINE. When it has to own the height, the TEMPERATURE's own
				     span is the `flex-1` child — a leaf that takes the room and centres
				     inside it, rather than a block hugging its content and pinning the
				     lump to one edge (rule 6, and exactly what the underfill probe
				     measures). When the facts already reach both edges it is a centred
				     group instead, so the caption stays under the number it captions. -->
				<div
					class="flex min-h-0 min-w-0 flex-1 flex-col justify-center {L.stacked
						? 'items-center'
						: ''}"
				>
					{#if L.stacked}
						<Icon size={L.iconPx} class="shrink-0 {accent}" />
						<span
							class="{L.stretch
								? 'flex min-h-0 flex-1 items-center'
								: 'mt-1'} font-display leading-none font-semibold tracking-tight tabular-nums"
							style="font-size:{L.tempPx}px">{tempText}</span
						>
					{:else}
						<div
							class="flex min-w-0 gap-2 {L.stretch
								? 'min-h-0 flex-1 items-stretch'
								: 'items-center'} {L.left ? '' : 'justify-center'}"
						>
							<Icon size={L.iconPx} class="shrink-0 self-center {accent}" />
							<span
								class="flex items-center font-display leading-none font-semibold tracking-tight tabular-nums"
								style="font-size:{L.tempPx}px">{tempText}</span
							>
						</div>
					{/if}
					{#if L.caption}
						<span
							class="w-full shrink-0 truncate {L.left ? '' : 'text-center'} {CAPTION_TEXT[
								box.tier
							]} text-muted-foreground">{weather.label}</span
						>
					{/if}
				</div>

				<!-- THE FACTS. Length is the row budget's answer, never a tier flag; the
				     rows then stretch into whatever the headline left. Nothing here
				     scrolls: what does not fit is not rendered. -->
				{#if L.facts.length}
					<ul
						class="flex min-w-0 shrink-0 flex-col gap-1 {L.side
							? 'justify-center'
							: 'mt-2 border-t pt-2'}"
						style={L.side ? `width:${L.colW}px` : ''}
					>
						{#each L.facts as f (f.key)}
							{@const Glyph = f.icon}
							<li
								class="flex min-w-0 shrink-0 items-center gap-1.5 {L.chip
									? 'rounded-lg bg-muted/40 px-3'
									: ''}"
								style="height:{L.rowH}px"
							>
								<Glyph class="{FACT_ICON[box.tier]} shrink-0 {f.tone}" />
								{#if L.label === 'none'}
									<!-- The glyph IS the name here. It still has to say so out loud:
									     a screen reader hears the word, and the time keeps the
									     column's right edge. -->
									<span class="sr-only">{f.word}</span>
									<span class="flex-1"></span>
								{:else}
									<span class="min-w-0 flex-1 truncate {FACT_TEXT[box.tier]}"
										>{L.label === 'phrase' ? f.phrase : f.word}</span
									>
								{/if}
								<span class="shrink-0 tabular-nums {FACT_TEXT[box.tier]} text-muted-foreground"
									>{f.time}</span
								>
							</li>
						{/each}
					</ul>
				{/if}

				<!-- Sunrise and sunset as a pair, chronological, only where a box has
				     the room for an extra: `rich`. Below that they are two rows of the
				     ranked list above and nothing is lost. -->
				{#if L.footer}
					<div class="mt-2 flex shrink-0 gap-2 border-t pt-2">
						{#if weather.sunrise}
							<div
								data-slot="surface"
								class="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5"
							>
								<Sunrise class="size-4 shrink-0 text-amber-500" />
								<span class="min-w-0">
									<span class="block text-[10px] tracking-wide text-muted-foreground uppercase"
										>Sunrise</span
									>
									<span class="block truncate text-sm font-medium tabular-nums"
										>{clock(weather.sunrise)}</span
									>
								</span>
							</div>
						{/if}
						{#if weather.sunset}
							<div
								data-slot="surface"
								class="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5"
							>
								<Sunset class="size-4 shrink-0 text-orange-500" />
								<span class="min-w-0">
									<span class="block text-[10px] tracking-wide text-muted-foreground uppercase"
										>Sunset</span
									>
									<span class="block truncate text-sm font-medium tabular-nums"
										>{clock(weather.sunset)}</span
									>
								</span>
							</div>
						{/if}
					</div>
				{/if}
			</div>
		{:else if ctx.planLoading}
			<!-- Shaped like the layout it becomes, so nothing jumps when it lands. -->
			<div class="flex h-full min-h-0 w-full items-center gap-2">
				<div
					class="shrink-0 animate-pulse rounded-full bg-muted/60"
					style="width:{L.iconPx}px;height:{L.iconPx}px"
				></div>
				<div class="flex min-w-0 flex-1 flex-col gap-2">
					<div
						class="w-3/5 animate-pulse rounded bg-muted/60"
						style="height:{Math.round(L.tempPx * 0.7)}px"
					></div>
					<div class="h-3 w-2/5 animate-pulse rounded bg-muted/60"></div>
				</div>
			</div>
		{:else}
			<!-- One short line, not a pitch — and narrower than two cells, not even
			     that. The glyph owns the height and the line sits on the bottom edge,
			     for the same reason the headline does above: a centred pair floats in
			     the box instead of filling it. -->
			<div class="flex h-full min-h-0 w-full flex-col text-muted-foreground">
				<div class="flex min-h-0 flex-1 items-center justify-center">
					<CloudFog size={emptyGlyphPx(box)} class="shrink-0" />
				</div>
				{#if box.tier !== 'nano'}
					<span class="w-full shrink-0 truncate text-center {CAPTION_TEXT[box.tier]}"
						>{box.wide ? 'No weather for this day' : 'No weather'}</span
					>
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>
