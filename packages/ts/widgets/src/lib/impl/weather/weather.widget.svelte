<script lang="ts">
	// The Weather widget — the day's conditions in its own dashboard tile.
	//
	// ONE TILE, A LIST OF PLACES. Page one is HOME, and it is free: `ctx.plan`
	// already carries that reading (the SAME consensus-corrected summary the
	// timeline uses), so the tile every board has always shown does no fetching and
	// needs no config. Places added beyond it have no plan to ride in on, so each
	// is a lazy read through `ctx.weatherAt` — the page being looked at, once per
	// place per date. Nothing here reaches an API client; the app owns that.
	//
	// The extra places are a READOUT and nothing more. The plan's own weather stays
	// the profile location's, which is what stops a place someone added on this
	// tile from reaching the amenity substitutions, the rhythm correlation, or the
	// day.
	//
	// ONE RANKED LIST, ONE ROW BUDGET. Every size is decided by the MEASURED box
	// the shell hands the body, never by the size token and never by a fresh
	// `cw < 150` (that gate is what put the hero + stretch list + sunrise/sunset
	// footer inside a 159 px phone tile and clipped two of the three). The day's
	// facts are ranked once, by what actually changes a plan, and each tier shows
	// the top N that fit WHOLE (DESIGN.md rule 2):
	//
	//   micro  the headline, the condition in two words, and — paid for out of the
	//          headline's OWN surplus, see below — the top fact and the refresh.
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
	// WHY `micro` IS NOT JUST A NUMBER. The default mobile board places weather as a
	// 1×1, so `micro` is what a phone user actually gets — and there the headline is
	// bound ACROSS, not down: at 159 px the temperature tops out at 45 px on the
	// width with ~35 px of height it cannot use. That surplus is real estate, not a
	// margin, so the tile spends it on the fact that ranks first (a stretch of rain
	// moves what you do) and on the refresh, in that order, and spends it only where
	// it exists — {@link heroCeilingPx} is the line under which the number would
	// have to shrink to pay, and there they are dropped instead (rule 2: the
	// headline whole beats three things squeezed).
	//
	// WHICH SKY. The caption names the PLACE beside the condition, because a
	// temperature with no subject is the one thing the tile was missing — nothing
	// on it said whose weather this is, and the number is only trustworthy once you
	// can see it is your city (see {@link place}, and `WeatherSummary.place`, which
	// carries the label the reading was actually fetched against).
	//
	// WHAT THE TILE NO LONGER SAYS. The tense ("Right now" / "Forecast") spent a
	// whole line glossing a number that is already the number for the day on
	// screen. The header names the WIDGET at every tense — a title reading "That
	// day" tells a rail, whose header is the only chrome it has, nothing at all —
	// and the one tense that changes how the number should be read (a day that
	// hasn't happened yet) rides the caption where there is width for it. Weather
	// has no detail surface, so nothing else was cut — every fact still reaches the
	// tile at the first size that can hold it.
	import type { Component } from 'svelte';
	import type { WeatherPlaceRef, WidgetProps } from '../../types.js';
	import type { WeatherSummary, WeatherEvent } from '@pendi/types';
	import WidgetShell from '../../widget-shell.svelte';
	import WeatherConfig from './config.svelte';
	import { normalizeWeatherPlaces, weatherPlaceKey, weatherPlaceLabel } from './places.js';
	import {
		ROW_GAP_PX,
		TAP_MIN_PX,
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

	let { ctx, editing, size, configuring, onConfigureDone, onConfigChange }: WidgetProps = $props();

	/** A lucide glyph, as a value we can put in a table. */
	type Glyph = Component<{ class?: string; size?: number | string }>;

	// ── the places this tile holds ───────────────────────────────────────────
	//
	// One list, in the order it pages through. Home is always index 0 and always
	// present ({@link normalizeWeatherPlaces}), so a tile with no config at all is
	// the single-place tile every board has shown until now — same layout, same
	// reading, no pager, nothing to migrate.
	// "Current location" survives only where the platform can answer: a build with
	// no way to locate would otherwise carry a page that can do nothing but fail,
	// and the config hides the affordance for the same reason. The stored config is
	// left alone — the page comes back by itself on a build that can locate.
	const places = $derived(
		normalizeWeatherPlaces((ctx.config as { places?: unknown } | undefined)?.places).filter(
			(p) => p.source !== 'device' || !!ctx.currentPosition
		)
	);
	let page = $state(0);
	// A place removed in config, or a narrower box that stops paging, must not
	// strand the tile on a page that no longer exists.
	$effect(() => {
		if (page >= places.length) page = 0;
	});
	const current = $derived<WeatherPlaceRef>(places[page] ?? { source: 'home' });

	/** What the profile calls home TODAY — not a copy taken when the place was
	 *  added, so moving city renames the page rather than leaving it lying. */
	const homeLabel = $derived(ctx.profile?.location?.label ?? '');

	// The widget OWNS its config UI: the board's edit-mode gear flips
	// `configuring`; we open the modal and tell the board when it closes (the
	// same handshake Motivator and the Showcase use).
	let configOpen = $state(false);
	let prevConfigOpen = false;
	$effect(() => {
		if (configuring) configOpen = true;
	});
	$effect(() => {
		if (prevConfigOpen && !configOpen) onConfigureDone?.();
		prevConfigOpen = configOpen;
	});

	/**
	 * Readings for the places that are not home, keyed by place AND date.
	 *
	 * Home never appears here: it rides in on the plan, already fetched, already
	 * consensus-corrected. Everything else is a network read, so it is done
	 * LAZILY — only the page being looked at, and only once per place per date.
	 * Stepping a week across five places would otherwise be thirty-five requests
	 * nobody asked for.
	 *
	 * A rejection resolves to `null`, the same value a date outside the upstream's
	 * range gives: both mean "no reading", and the tile has one honest state for
	 * that rather than a broken page.
	 *
	 * `located` is tracked separately from the reading because the two fail for
	 * different reasons and only one of them is worth explaining: a device page
	 * with no fix is a permission the person can grant, while a device page with a
	 * fix and no reading is the same "no weather for this day" as anywhere else.
	 */
	let fetched = $state<Record<string, { loading: boolean; summary: WeatherSummary | null }>>({});
	let located = $state<Record<string, boolean>>({});

	/**
	 * What to ask the weather for, per place.
	 *
	 * A custom place carries its own coordinates or label. "Current location"
	 * carries neither until the device is asked, so the fix is taken FIRST and the
	 * reading is fetched at those coordinates — which is also why this page can
	 * fail in a way the others cannot, and says so.
	 */
	async function askFor(
		p: WeatherPlaceRef,
		force = false
	): Promise<{ label?: string; lat?: number; lon?: number } | null> {
		if (p.source === 'custom') return p.location;
		if (p.source !== 'device' || !ctx.currentPosition) return null;
		const fix = await ctx.currentPosition({ force });
		return fix ? { lat: fix.lat, lon: fix.lon } : null;
	}

	$effect(() => {
		const p = current;
		const date = ctx.date;
		if (p.source === 'home' || !ctx.weatherAt) return;
		const key = weatherPlaceKey(p, date);
		if (fetched[key]) return;
		fetched[key] = { loading: true, summary: null };
		void (async () => {
			try {
				const ask = await askFor(p);
				located[key] = !!ask;
				fetched[key] = {
					loading: false,
					summary: ask ? await ctx.weatherAt!(ask, date) : null
				};
			} catch {
				fetched[key] = { loading: false, summary: null };
			}
		})();
	});
	const held = $derived(
		current.source === 'home' ? null : fetched[weatherPlaceKey(current, ctx.date)]
	);

	// Reload: re-poll the weather (force, bypassing the server's cache) for when
	// the last poll is too old — the app rebuilds the plan and ctx.plan.weather
	// updates.
	//
	// It is a SECONDARY control WHILE THERE IS A READING (rule 7, not rule 8):
	// weather is a readout, the plan re-polls on its own, and this is the recovery
	// affordance for a reading that has gone stale — the tile's reason to exist is
	// the reading, not the button. From `strip` up it lives in the shell's header,
	// where it costs the body nothing. At `micro` there is no header, so it rides
	// the fact row's right edge instead — but only out of the headline's own
	// surplus, and at full `TAP_MIN_PX` or not at all. On the narrowest phones (a
	// 124/144 px tile) that surplus isn't there and it drops to the next size up,
	// which is what rule 7 licenses and the reason `allowedSizes` keeps every one
	// of them.
	//
	// WITH NO READING IT IS THE WHOLE TILE. An unavailable day has no datum to be
	// secondary to, so the control is the only thing on it that does anything —
	// see {@link canRefresh}, which is why it is no longer gated on the reading,
	// and {@link emptyLayout}, which finds it a row at `micro` where the shell
	// renders no header.
	let refreshing = $state(false);
	async function reload(e: MouseEvent) {
		e.stopPropagation();
		if (refreshing || editing || loading) return;
		// Refresh what is ON SCREEN. On home that means the plan, whose weather is
		// the one the day was built from; on any other page the plan has nothing to
		// do with the reading, and re-polling it would spin the button while the
		// page it was pressed on stayed exactly as stale as it was.
		if (current.source === 'home') {
			if (!ctx.refreshPlan) return;
			refreshing = true;
			try {
				await ctx.refreshPlan({ force: true });
			} finally {
				refreshing = false;
			}
			return;
		}
		if (!ctx.weatherAt) return;
		refreshing = true;
		const key = weatherPlaceKey(current, ctx.date);
		try {
			// `force` on the fix too: on "Current location" the reason to press this
			// is usually that you have moved, and re-asking the weather for the
			// coordinates you were at an hour ago answers the wrong question.
			const ask = await askFor(current, true);
			located[key] = !!ask;
			fetched[key] = {
				loading: false,
				summary: ask ? await ctx.weatherAt(ask, ctx.date) : null
			};
		} catch {
			fetched[key] = { loading: false, summary: null };
		} finally {
			refreshing = false;
		}
	}

	/** The reading on screen: the plan's on home, the fetched one anywhere else. */
	const weather = $derived(
		current.source === 'home' ? (ctx.plan?.weather ?? null) : (held?.summary ?? null)
	);
	/** Waiting for THIS page. The plan's own loading flag says nothing about a
	 *  place that isn't in the plan, and vice versa. */
	const loading = $derived(
		current.source === 'home'
			? ctx.planLoading
			: // With nothing wired to fetch it, the page is not loading — it is
				// unavailable, and saying so beats a skeleton that never resolves.
				!!ctx.weatherAt && (held?.loading ?? true)
	);
	const todayStr = new Date().toISOString().slice(0, 10);
	/** A day that hasn't happened yet — the one tense worth saying, because it
	 *  changes how the number should be READ (it may still move). A past day's
	 *  reading is simply what it was, and today's needs no marker at all. */
	const ahead = $derived(!ctx.isToday && ctx.date > todayStr);
	/**
	 * Is there anything to refresh? Whether THIS page has a source, and nothing
	 * else about it.
	 *
	 * It used to also require a reading (`ctx.refreshPlan && weather`), which took
	 * the control away in the one state where forcing a re-poll is the only useful
	 * thing left to do — a tile reading "No weather for this day" and offering no
	 * way to ask again. Rule 7 lets a size drop a control only because it survives
	 * at a larger size, in the detail or in config; weather declares no `detail`,
	 * so a STATE-gated drop has no escape at all and simply deletes the
	 * capability. Same condition the shell's `action` is passed under, so the
	 * header control, the `micro` one and the unavailable tile's can't disagree.
	 */
	const canRefresh = $derived(current.source === 'home' ? !!ctx.refreshPlan : !!ctx.weatherAt);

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

	/**
	 * WHERE the reading is from, as short as the place can be said.
	 *
	 * A tile that says "28° · Light drizzle" and nothing else is a number with no
	 * subject: the first thing a weather surface owes you is which sky it is
	 * describing, and this one never said. It rides the caption, beside the
	 * condition, because that line is already the place for what qualifies the
	 * number ({@link captionOf}).
	 *
	 * The LOCALITY, not the whole label. Places arrive from the picker as
	 * "Sector 70, Mohali, Punjab, India" — the first segment is the part that
	 * identifies the reading, and the region and country behind it would take the
	 * line and clip the condition to buy a country the user has not left.
	 *
	 * WHICH NAME WINS, and why it is not always the reading's own. A page the
	 * person added is called what THEY called it, so an added place keeps its name
	 * even before its reading lands, and a coordinates-only place never shows the
	 * tile a pair of decimals as a name. Home has no such name — it is a pointer at
	 * the profile — so there `weather.place` (the label the summary was actually
	 * fetched against) leads, with the profile behind it for a plan cached by a
	 * client before that field existed.
	 */
	const place = $derived(
		(current.source === 'home'
			? (weather?.place ?? homeLabel)
			: weatherPlaceLabel(current, homeLabel) || (weather?.place ?? '')
		)
			.split(',')[0]
			.trim()
	);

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
		/** Start of a stretch, in wall-clock minutes — the sort key that puts the
		 *  survivors of the relevance cut back into reading order. Absent on the
		 *  sun facts, which `ordered` pairs by name instead. */
		at?: number;
	}

	const events = $derived<WeatherEvent[]>(weather?.events ?? []);
	const isWind = (e: WeatherEvent) => e.kind === 'breezy' || e.kind === 'gusty';

	/** Wall-clock minutes, for comparing a stretch against the clock. */
	const clockMin = (hhmm: string): number => {
		const [h, m] = hhmm.split(':').map(Number);
		return h * 60 + m;
	};

	// Minute-resolution "now", ONLY on the viewed day when it is today. On any
	// other day there is no now to be relevant to, and chronological is right.
	let tick = $state(0);
	$effect(() => {
		if (!ctx.isToday) return;
		const id = setInterval(() => (tick += 1), 60_000);
		return () => clearInterval(id);
	});
	const nowMin = $derived.by(() => {
		void tick;
		if (!ctx.isToday) return null;
		const d = new Date();
		return d.getHours() * 60 + d.getMinutes();
	});

	/**
	 * Stretches ranked by what the clock makes relevant: happening NOW, then still
	 * ahead of you, then already over.
	 *
	 * The smallest tile has room for exactly one fact, so array order was handing
	 * it the day's FIRST stretch — "Rain 2–4pm" at six in the evening, an hour of
	 * weather that is finished, while the shower starting at seven went unsaid.
	 * The sun pair already got this treatment (`ordered`, below, ranks sunset over
	 * sunrise for exactly this reason); the stretches were left on array order.
	 *
	 * A past stretch still ranks above nothing — on a quiet evening "Rain 2–4pm"
	 * is a true thing about the day — it just ranks last, and most-recent first so
	 * the one you may have just walked through comes before the morning's.
	 */
	function byRelevance(list: WeatherEvent[]): WeatherEvent[] {
		const now = nowMin;
		if (now == null) return list;
		const rank = (e: WeatherEvent) =>
			clockMin(e.startLocal) <= now && now < clockMin(e.endLocal)
				? 0
				: clockMin(e.startLocal) > now
					? 1
					: 2;
		return list.slice().sort((a, b) => {
			const ra = rank(a);
			const rb = rank(b);
			if (ra !== rb) return ra - rb;
			// Ahead: soonest first. Over: most recent first. Now: earliest start.
			return ra === 2
				? clockMin(b.endLocal) - clockMin(a.endLocal)
				: clockMin(a.startLocal) - clockMin(b.startLocal);
		});
	}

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
			tone: EVENT_TONE[e.kind],
			at: clockMin(e.startLocal)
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
			...byRelevance(events.filter((e) => !isWind(e))).map(stretch),
			...sun,
			...byRelevance(events.filter(isWind)).map(stretch)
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
		const out = facts.slice();
		// Same argument for the stretches: they were RANKED by what the clock makes
		// relevant, so a shower still ahead of you can outrank one from this
		// morning and survive a cut that drops it. Once both are staying, reading
		// the evening above the morning is the day backwards — so the survivors go
		// back into clock order, in the slots the ranking won them.
		const slots = out.map((f, i) => (f.at == null ? -1 : i)).filter((i) => i >= 0);
		if (slots.length > 1) {
			const byClock = slots.map((i) => out[i]).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
			slots.forEach((slot, k) => (out[slot] = byClock[k]));
		}
		const set = out.findIndex((f) => f.key === 'sunset');
		const rise = out.findIndex((f) => f.key === 'sunrise');
		if (set < 0 || rise < 0) return out;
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
	 * How wide one character runs, as a share of the font size — the widest string
	 * this widget renders, measured in each face the app ships at `text-[11px]`
	 * (the names and the clock forms, ellipsis excluded).
	 *
	 * KEYED BY THE FACE, because one number cannot be right for two of them. Four
	 * of the five sit inside 8% of each other; OpenDyslexic runs 39% wider than
	 * Inter, and calibrating on either alone breaks the other:
	 *
	 *   - at 0.67 a 124 px OpenDyslexic rail believed four names fitted and
	 *     ellipsed every one to a letter — `R… / Ri… / S… / W…`, four facts made
	 *     to look the same, which is the exact failure {@link MIN_NAME_CHARS}
	 *     exists to prevent and which {@link labelIn}'s `'none'` branch (the
	 *     glyph, with the word still spoken) was written to catch;
	 *   - at 0.92 every Inter board would spend 39% of each row on width it does
	 *     not need, and rows that can comfortably say "Showers" would go silent.
	 *
	 * So each face gets the answer it was measured at. The axis is `data-app-font`
	 * on `<html>` (`@pendi/ui`'s app.css) — the same one that swaps the face.
	 */
	const TEXT_EM_PER_CHAR: Record<string, number> = {
		default: 0.66, // Inter
		atkinson: 0.62, // Atkinson Hyperlegible
		opendyslexic: 0.92,
		grotesk: 0.67, // Space Grotesk
		apple: 0.62 // SF Pro
	};
	/** A face this widget has not measured (one added after it). The widest of the
	 *  four narrow ones, so an unknown face errs toward naming the row rather than
	 *  toward silence — and a genuinely wide one still only loses the name. */
	const TEXT_EM_FALLBACK = 0.67;

	/**
	 * The app's font axis, LIVE.
	 *
	 * `prefs.svelte.ts` writes the choice to `<html>` as `data-app-font` and
	 * DELETES the attribute for the default face, so absent means `default`.
	 *
	 * Read EAGERLY so the very first client paint is already right — deferring it
	 * to the effect would render one frame of `R…` on an OpenDyslexic board — and
	 * OBSERVED after that, because someone switching face in Settings would
	 * otherwise keep Inter's character width until the board happened to be
	 * re-measured, and that resize may never come. `document` is guarded for SSR;
	 * the observer needs no guard, since `$effect` does not run on the server.
	 */
	let appFont = $state(
		typeof document === 'undefined'
			? 'default'
			: (document.documentElement.dataset.appFont ?? 'default')
	);
	$effect(() => {
		const el = document.documentElement;
		const read = () => (appFont = el.dataset.appFont ?? 'default');
		read();
		const mo = new MutationObserver(read);
		mo.observe(el, { attributes: true, attributeFilter: ['data-app-font'] });
		return () => mo.disconnect();
	});
	/** {@link TEXT_EM_PER_CHAR} for the face actually on screen. */
	const emPerChar = $derived(TEXT_EM_PER_CHAR[appFont] ?? TEXT_EM_FALLBACK);
	/**
	 * How much of a name has to survive before naming a row beats not naming it.
	 *
	 * The names are chosen so their first characters carry them ("Sets"/"Rises",
	 * not "Sunset"/"Sunrise"), so three of them is a fact you can tell from the one
	 * under it even when the face is wide enough to ellipse the rest. Under that,
	 * "S…" above "R…" is two facts made to look the same and the glyph says more.
	 *
	 * The width this is checked against is the ROW's, and the words are the ones
	 * THIS tile is showing — not the widest word in the catalog. Budgeting for
	 * "Showers" when the day's facts are "Rain", "Sets" and "Rises" left every row
	 * on a 320 px board holding a glyph, 45% blank, and a time.
	 */
	const MIN_NAME_CHARS = 3;
	/** The fact row's own gaps (`gap-1.5`, one either side of the name). */
	const FACT_GAP_PX = 6;
	/** {@link FACT_ICON} and {@link FACT_TEXT} as the pixels they are, so the row's
	 *  width arithmetic and the classes it is rendered with cannot drift. */
	const FACT_ICON_PX: Record<ContentTier, number> = {
		nano: 12,
		micro: 12,
		strip: 14,
		rail: 14,
		card: 16,
		rich: 18
	};
	const FACT_TEXT_PX: Record<ContentTier, number> = {
		nano: 11,
		micro: 11,
		strip: 11,
		rail: 11,
		card: 12,
		rich: 14
	};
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

	/**
	 * The caption under the temperature: the condition, the place it is a reading
	 * OF, and — only on a day still ahead, and only where there is width for it —
	 * that it is a forecast rather than a reading. The tense is a property of the
	 * DATUM, not the widget's name, so it lives here and never in the header.
	 *
	 * One line, in this order, and the order is the priority: the span `truncate`s,
	 * so what is spelled last is what a 159 px phone tile gives up first. The
	 * condition leads because it is the reading; the place follows it because the
	 * two belong to each other; the tense is last because the only tiers that
	 * spell it are wide enough to hold all three anyway.
	 */
	const captionOf = (tier: ContentTier): string => {
		if (!weather) return '';
		const parts = [weather.label];
		if (place) parts.push(place);
		if (ahead && tierAtLeast(tier, 'card')) parts.push('forecast');
		return parts.join(' · ');
	};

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
		/** The refresh rides the fact row rather than a header, because there is no
		 *  header at this tier. Only ever true at `micro`, and only when the row can
		 *  carry a full `TAP_MIN_PX` target (rule 7 — drop it, never shrink it). */
		inlineAction: boolean;
	}

	/** The share of the headline's box the temperature may take, across and down,
	 *  beside the glyph and (stacked) under it. Named because {@link heroCeilingPx}
	 *  has to solve the same expression for height — two copies of `0.56` is how a
	 *  budget and the thing it is a budget FOR drift apart. */
	const TEMP_W_SHARE = { beside: 0.56, stacked: 0.94 };
	const TEMP_H_SHARE = { beside: 0.64, stacked: 0.4 };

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
		const byWidth = tempByWidth(w, stacked);
		return {
			stacked,
			tempPx: Math.round(
				clamp(
					14,
					220,
					Math.min(byWidth, scaleH * (stacked ? TEMP_H_SHARE.stacked : TEMP_H_SHARE.beside))
				)
			),
			iconPx: Math.round(
				clamp(12, 200, Math.min(w * (stacked ? 0.72 : 0.32), scaleH * (stacked ? 0.38 : 0.7)))
			)
		};
	}

	/** The temperature's WIDTH bound — how big `19°` can get across `w` px. */
	function tempByWidth(w: number, stacked: boolean): number {
		const chars = Math.max(2, tempText.length);
		return (
			(w * (stacked ? TEMP_W_SHARE.stacked : TEMP_W_SHARE.beside)) / (chars * TEMP_EM_PER_CHAR)
		);
	}

	/**
	 * The height at which the headline STOPS GROWING — {@link heroScale} solved for
	 * the point where its height bound meets its width bound, plus the caption.
	 *
	 * Above this line every further pixel of height is dead air above a number that
	 * cannot use it (a 159 px tile tops out at 45 px with ~35 px to spare), and
	 * that is exactly the room `micro` pays its fact row and its refresh out of.
	 * Below it, anything else on the tile comes out of the temperature itself — so
	 * below it there is nothing else on the tile.
	 */
	function heroCeilingPx(box: ContentBox, captionH: number): number {
		// Orientation from the WHOLE box: the hero region is what is left of it, so
		// a portrait box leaves a portrait hero. Being wrong here can only make the
		// ceiling higher (the stacked shares want more height), i.e. spend less.
		const stacked = box.h > box.w;
		const byWidth = tempByWidth(box.w, stacked);
		return Math.ceil(byWidth / (stacked ? TEMP_H_SHARE.stacked : TEMP_H_SHARE.beside)) + captionH;
	}

	/**
	 * What a row can say beside its glyph, in `w` px — asked of the facts THIS tile
	 * is showing, not of the catalog.
	 *
	 * The old form compared `w` against one constant sized for the widest word in
	 * the whole table ("Showers"), so a board showing "Rain", "Sets" and "Rises"
	 * paid for a word it wasn't rendering and every row went nameless: a glyph, a
	 * 45% gap, and a time, with sunrise and sunset told apart by five pixels of
	 * arrowhead. Here the row keeps its name while {@link MIN_NAME_CHARS} of it
	 * survive at {@link TEXT_EM_PER_CHAR}, and the `truncate` already on the span
	 * ellipses whatever overruns — on that row alone, saying so on screen, which is
	 * rule 5 working rather than silence on every row.
	 *
	 * The TIME is spent first and never truncated: it is the other half of the fact,
	 * and `shrink-0` in the markup says the same thing, so the two cannot disagree.
	 */
	function labelIn(w: number, tier: ContentTier, facts: Fact[]): Layout['label'] {
		if (tierAtLeast(tier, 'card')) return 'phrase';
		if (!facts.length) return 'none';
		const fs = FACT_TEXT_PX[tier];
		const em = fs * emPerChar;
		// The time is never truncated (it is the row's other half), so it is spent
		// first; the name gets what the widest one in the set leaves.
		const timeW = Math.max(...facts.map((f) => f.time.length)) * em;
		const room = w - FACT_ICON_PX[tier] - 2 * FACT_GAP_PX - timeW;
		return room >= MIN_NAME_CHARS * em ? 'word' : 'none';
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

		// The headline, and whatever the headline's own surplus pays for. `nano` is
		// a glyph and a number — no caption, no row, no control.
		if (tierAtMost(tier, 'micro')) {
			const caption = tier !== 'nano';
			// Everything above the line at which the temperature stops growing is
			// dead air; spend it, in rank order, and never a pixel below it.
			const ceiling = caption ? Math.max(HERO_MIN_PX, heroCeilingPx(box, capH)) : box.h;
			let spare = Math.max(0, box.h - ceiling);
			const ranked = caption ? rankedFacts(true) : [];
			const rowPx = FACT_ROW_PX[tier];
			// ONE fact at most — the top of the ranked list, the stretch that moves
			// what you do — and only if a WHOLE row plus its rule fits in the surplus.
			const n = Math.min(ranked.length, 1, rowsThatFit(spare - LIST_TOP_PX, rowPx));
			spare -= n ? rowPx + LIST_TOP_PX : 0;
			// The refresh rides that row's right edge (the corner a control belongs
			// in), so it costs only the difference between a text row and a full tap
			// target. With no fact to ride — a polar day has neither a stretch nor a
			// sunrise — it takes a row of its own rather than leaving the tile with
			// nothing to press. Either way it is a full `TAP_MIN_PX` or it is dropped
			// (rule 7: never shrink a control past that), and it is still in the
			// header at every larger size.
			const inlineAction =
				canRefresh && spare >= (n ? TAP_MIN_PX - rowPx : TAP_MIN_PX + LIST_TOP_PX);
			const rowH = inlineAction ? TAP_MIN_PX : n ? rowPx : 0;
			const listH = n || inlineAction ? rowH + LIST_TOP_PX : 0;
			const shown = ranked.slice(0, n);
			return {
				...base,
				facts: shown,
				rowH,
				caption,
				// The button takes its width off the row before the name is measured.
				label: labelIn(box.w - (inlineAction ? TAP_MIN_PX + FACT_GAP_PX : 0), tier, shown),
				chip: false,
				// Anything under the headline reaches the bottom edge, so the headline
				// stays a group; alone, it owns the height itself (rule 6).
				stretch: listH === 0,
				left: false,
				inlineAction,
				...heroScale(box.w, box.h - listH, caption ? capH : 0)
			};
		}

		const footer = tierAtLeast(tier, 'rich') && hasSun;
		const ranked = rankedFacts(!footer);
		const rowPx = FACT_ROW_PX[tier];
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
			const shown = ordered(ranked.slice(0, n));
			return {
				side: true,
				colW,
				facts: shown,
				rowH,
				footer: false,
				caption: true,
				label: labelIn(colW, tier, shown),
				chip: false,
				// Beside the headline, the column is the only thing that can reach
				// both edges — and it only does when its rows really fill it.
				stretch: n * rowH + (n - 1) * ROW_GAP_PX < box.h * 0.8,
				left: tier === 'strip',
				inlineAction: false,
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
		const shown = ordered(ranked.slice(0, n));
		return {
			side: false,
			colW: 0,
			facts: shown,
			rowH,
			footer,
			caption: true,
			// Stacked, the list is the body's full width.
			label: labelIn(box.w, tier, shown),
			chip: tierAtLeast(tier, 'rich') || (tierAtLeast(tier, 'card') && rowH >= rowPx * 1.8),
			// Stacked, the list (and the footer under it) always reach the bottom —
			// so only a body with no facts at all asks the headline to.
			stretch: n === 0,
			left: false,
			inlineAction: false,
			...heroScale(box.w, heroH, capH)
		};
	}

	// ── the pager ────────────────────────────────────────────────────────────

	/** The dot row: a `TAP_MIN_PX` target on a coarse pointer, plus the gap above
	 *  it. A control is never shrunk past that (rule 7) — where it doesn't fit,
	 *  the tile shows one place instead of paging badly. */
	const PAGER_PX = TAP_MIN_PX + ROW_GAP_PX;
	/**
	 * The smallest tier that pages, and it is not a taste call.
	 *
	 * `micro` is a 159 px phone tile whose whole surplus is already spent — one
	 * fact and the refresh, and only where the temperature had height it could not
	 * use ({@link heroCeilingPx}). A dot row there is another {@link PAGER_PX} off
	 * a budget with nothing in it, so the number would have to shrink to pay for a
	 * control, which is exactly the trade rule 2 refuses. The list is not lost: it
	 * is one size up, where the tile has a header and room for its own chrome.
	 */
	const PAGER_FROM: ContentTier = 'strip';

	/** Does this box page, and what does it cost? Asked of the MEASURED box, like
	 *  every other budget here — a tier flag would let a `strip` that is really a
	 *  98 px sliver claim room it hasn't got. */
	function pagerFor(box: ContentBox): { show: boolean; h: number } {
		const show =
			places.length > 1 &&
			tierAtLeast(box.tier, PAGER_FROM) &&
			// The dots may not eat the reading: leave at least a headline's worth
			// behind, or the tile becomes a control with a temperature attached.
			box.h - PAGER_PX >= HERO_MIN_PX;
		return { show, h: show ? PAGER_PX : 0 };
	}

	/** The box the CONTENT gets once the pager has taken its row. Only `h` moves:
	 *  the tier and the axis facts are properties of the tile, and a reserved
	 *  control row must not be able to talk the layout into thinking the tile
	 *  changed shape. */
	const contentBoxOf = (box: ContentBox, pager: { h: number }): ContentBox =>
		pager.h ? { ...box, h: Math.max(0, box.h - pager.h) } : box;

	/**
	 * What an empty page SAYS, and it is not always the same thing.
	 *
	 * "No weather for this day" is true of a date the upstream has no reading for.
	 * It is a lie on a "Current location" page that never got a fix — there the
	 * missing thing is the location, the reason is usually a permission, and the
	 * person can do something about it. Naming the right absent thing is the
	 * difference between a dead tile and one press.
	 */
	function emptyLine(wide: boolean): string {
		if (current.source === 'device' && !located[weatherPlaceKey(current, ctx.date)]) {
			return wide ? "Couldn't get your location" : 'No location';
		}
		return wide ? 'No weather for this day' : 'No weather';
	}

	/** The smallest glyph the unavailable state is worth rendering at: under this
	 *  a tile reads as damaged rather than as empty. */
	const EMPTY_GLYPH_MIN_PX = 20;

	/**
	 * The unavailable tile's own budget: a glyph scaled so an empty 616 px cell
	 * still reads as a considered surface rather than a lost thumbnail, and —
	 * only where the shell renders no header to hold it — the refresh.
	 *
	 * `micro` is the sole tier that needs the second half. From `strip` up the
	 * control is already in the header and a copy in the body would be two of
	 * them; below that there is no header at all, and "No weather" with nothing to
	 * press is a dead end in the one state whose only move is to ask again. The
	 * glyph pays for it out of its own height, and only while a FULL
	 * {@link TAP_MIN_PX} target and a legible glyph both survive — under that the
	 * control drops to the next size up (rule 7: never shrink one past that), the
	 * same licence `micro` already takes when the headline leaves it no surplus.
	 */
	function emptyLayout(box: ContentBox): { action: boolean; glyphPx: number } {
		const capH = box.tier === 'nano' ? 0 : CAPTION_PX[box.tier];
		// The control's row, plus the gap above it (`mt-1`).
		const rowH = TAP_MIN_PX + ROW_GAP_PX;
		const action = canRefresh && box.tier === 'micro' && box.h - capH - rowH >= EMPTY_GLYPH_MIN_PX;
		const glyphH = box.h - capH - (action ? rowH : 0);
		return {
			action,
			// Half the region it sits in, never its full height: the caption's real
			// line box depends on which of the five faces is loaded, and a glyph
			// sized to the last pixel would be the thing that overflows when one of
			// the taller ones pushes back.
			glyphPx: Math.round(clamp(EMPTY_GLYPH_MIN_PX, 160, Math.min(box.w * 0.6, glyphH * 0.5)))
		};
	}
</script>

<!-- Passed whenever the plan can be re-polled at all; the SHELL decides which
     sizes render it (its `actionFrom`), so no `{#if}` about size belongs in here.
     The BODY renders the same snippet at `micro` — with a reading and without
     one — because there is no header there to put it in: one control, one
     appearance, whichever half of the tile it lands in.

     Held disabled while a poll is already in flight, so pressing it twice is one
     fetch rather than two — the reason it can be offered without a reading at
     all is that the state it recovers from is often mid-load. -->
{#snippet refresh()}
	<button
		type="button"
		class="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors pointer-coarse:size-9 hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
		title="Refresh the weather"
		aria-label="Refresh the weather"
		disabled={refreshing || editing || loading}
		onclick={reload}
	>
		<RotateCw class="size-3.5 {refreshing ? 'animate-spin' : ''}" />
	</button>
{/snippet}

<!-- The title NAMES THE WIDGET at every tense. On a `rail` the shell drops the icon
     and the chevron, so the title is the only chrome that says what the tile is —
     "That day" said neither the widget nor the fact. The tense that matters rides
     the caption instead ({@link captionOf}). -->
<WidgetShell
	title="Weather"
	{size}
	{editing}
	icon={CloudSun}
	action={canRefresh ? refresh : undefined}
>
	{#snippet children(outer)}
		{@const pager = pagerFor(outer)}
		{@const box = contentBoxOf(outer, pager)}
		{@const L = layoutOf(box)}
		<div class="flex h-full min-h-0 w-full flex-col">
			<div class="flex min-h-0 min-w-0 flex-1 flex-col">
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
									]} text-muted-foreground">{captionOf(box.tier)}</span
								>
							{/if}
						</div>

						<!-- THE FACTS. Length is the row budget's answer, never a tier flag; the
				     rows then stretch into whatever the headline left. Nothing here
				     scrolls: what does not fit is not rendered.

				     The refresh sits on this row's right edge at `micro` (where there is
				     no header to hold it) — a sibling of the list, never inside it: a
				     control is not one of the day's facts, and a screen reader walking
				     the list should hear three rows, not two and a button. -->
						{#if L.facts.length || L.inlineAction}
							<div
								class="flex min-w-0 shrink-0 items-center gap-1.5 {L.side
									? ''
									: 'mt-2 border-t pt-2'}"
								style={L.side ? `width:${L.colW}px` : ''}
							>
								<!-- No facts AND a control is the polar case (a day with neither a
						     stretch nor a sunrise): the button takes the row to itself rather
						     than sitting beside an empty list. -->
								{#if L.facts.length}
									<ul class="flex min-w-0 flex-1 flex-col gap-1">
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
												<span
													class="shrink-0 tabular-nums {FACT_TEXT[box.tier]} text-muted-foreground"
													>{f.time}</span
												>
											</li>
										{/each}
									</ul>
								{:else}
									<span class="flex-1"></span>
								{/if}
								{#if L.inlineAction}
									{@render refresh()}
								{/if}
							</div>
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
				{:else if loading}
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
					{@const E = emptyLayout(box)}
					<div class="flex h-full min-h-0 w-full flex-col text-muted-foreground">
						<div class="flex min-h-0 flex-1 items-center justify-center">
							<CloudFog size={E.glyphPx} class="shrink-0" />
						</div>
						{#if box.tier !== 'nano'}
							<span class="w-full shrink-0 truncate text-center {CAPTION_TEXT[box.tier]}"
								>{emptyLine(box.wide)}</span
							>
						{/if}
						<!-- There is no header at `micro` to hold the refresh and nothing else
				     on an unavailable tile to press, so the one thing the state CAN do
				     takes a row of its own. Above `micro` the header already has it. -->
						{#if E.action}
							<div class="mt-1 flex shrink-0 justify-center">{@render refresh()}</div>
						{/if}
					</div>
				{/if}
			</div>

			<!-- THE PAGER. Dots are the CONTROL, not an indicator — the whole list is
		     reachable by tapping them, on a coarse pointer and with a keyboard
		     alike, which is what makes a swipe (a later change) an accelerator
		     rather than the only door to a place you added.

		     A sibling of the page, never inside it: a screen reader walking this
		     tile should hear a reading and then a set of place buttons, not a
		     reading with buttons wedged among its facts. Toggle buttons rather than
		     ARIA tabs — tabs would owe a `tabpanel`, `aria-controls` and roving
		     arrow keys, and a dot that lies about being a tab is worse for a screen
		     reader than one that honestly says "Porto, pressed". -->

			{#if pager.show}
				<div
					class="flex shrink-0 items-center justify-center gap-1"
					style="height:{pager.h}px"
					role="group"
					aria-label="Places"
				>
					{#each places as p, i (weatherPlaceKey(p))}
						{@const name = weatherPlaceLabel(p, homeLabel) || 'Your location'}
						<button
							type="button"
							aria-pressed={i === page}
							aria-label={name}
							title={name}
							class="grid h-full place-items-center px-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
							onclick={(e) => {
								// Weather declares no detail, so nothing above this is listening
								// today — but a control that pages the tile must not become a
								// press ON the tile the day one is.
								e.stopPropagation();
								page = i;
							}}
						>
							<span
								class="block size-1.5 rounded-full transition-colors {i === page
									? 'bg-foreground'
									: 'bg-muted-foreground/40'}"
							></span>
						</button>
					{/each}
				</div>
			{/if}
		</div>
	{/snippet}
</WidgetShell>

<WeatherConfig
	bind:open={configOpen}
	initial={ctx.config}
	{homeLabel}
	searchPlaces={ctx.searchPlaces}
	currentPosition={ctx.currentPosition}
	onsave={(cfg) => onConfigChange?.({ ...cfg })}
/>
