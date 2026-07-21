<script lang="ts">
	// The first thing a new visitor sees: Pendi itself, running inside a phone
	// frame — the product shown, never described (DESIGN.md "Show, don't tell").
	// Four scenes walk the key features on the app's REAL pieces with mock
	// data: a Saturday the deterministic engine actually generated (plus the
	// meetup Pendi planned, avatars and all), the chat landing real anime and
	// game art in the library, the group hangout planner finding everyone's
	// free window, and the home surface made your own (widgets + wallpaper).
	// Auto-advance and every animation are motion-safe; under
	// prefers-reduced-motion the demo sits still on settled states with
	// tappable dots. A dot tap or a swipe hands control to the user for good.
	import { onMount } from 'svelte';
	import { OnboardingProfile, type ChatCard, type GeneratedDayPlan } from '@pendi/types';
	import { generateDayPlan } from '@pendi/engine';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import DayTimeline from '@pendi/ui/day-timeline';
	import PursuitPace from '@pendi/ui/pursuit-pace';
	import { Check, CloudSun, Flame, Globe, LoaderCircle, Sparkles } from '@lucide/svelte';
	import MediaCard from '../pendi-cards/media-card.svelte';
	import { prefs } from '$lib/prefs.svelte.js';
	import './devices.min.css';
	import frierenCover from './assets/frieren-cover.jpg';
	import silksongCover from './assets/silksong-cover.jpg';
	import pfpSam from './assets/pfp-sam.png';
	import pfpMax from './assets/pfp-max.jpg';
	import customizeBg from './assets/customize-bg.jpg';
	import showcaseCat from './assets/showcase-cat.jpg';

	let {
		// eslint-disable-next-line no-useless-assignment -- $bindable: the parent reads it via bind:title
		title = $bindable('Become the best you.'),
		heightBudget = null
	}: {
		title?: string;
		/** Vertical px the host can spare for the WHOLE demo (frame + label +
		 *  dots). When set, the frame shrinks continuously to fit — down to the
		 *  phone baseline scale, below which the host scrolls instead (a smaller
		 *  phone stops being readable). Unset keeps the fixed breakpoint sizes. */
		heightBudget?: number | null;
	} = $props();

	// The marvel iphone-x frame's natural footprint, and the demo's own chrome
	// below it (label + dots + the gaps between) that a height budget must
	// also cover.
	const NAT_W = 427;
	const NAT_H = 864;
	const CHROME_H = 84;
	// The largest the frame ever renders: the previous fixed sizes.
	let smUp = $state(
		typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches
	);
	onMount(() => {
		const mql = window.matchMedia('(min-width: 640px)');
		const sync = () => (smUp = mql.matches);
		mql.addEventListener('change', sync);
		return () => mql.removeEventListener('change', sync);
	});
	const maxScale = $derived(smUp ? 0.73 : 0.61);
	const scale = $derived.by(() => {
		if (heightBudget == null) return maxScale;
		const fit = (heightBudget - CHROME_H) / NAT_H;
		// Never below the phone baseline: past that the HOST scrolls (and shows
		// its scroll hint) rather than shrinking the demo into illegibility.
		return Math.max(0.61, Math.min(maxScale, fit));
	});

	// A believable, fully static person. The engine is keyless and
	// deterministic, so the day scene IS the product running — only Alex is
	// mocked. Amenities ride the legacy string form (the schema normalizes).
	const DEMO_PROFILE = {
		name: 'Alex',
		age: 27,
		sex: 'prefer_not_to_say',
		wake: '07:00',
		sleep: '23:00',
		// A real label: the schema requires one, and an empty string would fail
		// the parse and silently drop the flagship day scene (it did, once).
		location: { label: 'Lisbon' },
		essentials: {},
		amenities: ['Gym membership', 'Running shoes', 'Guitar'],
		commitments: [
			{
				id: 'demo-work',
				type: 'work',
				label: 'Work',
				days: ['MO', 'TU', 'WE', 'TH', 'FR'],
				start: '09:00',
				end: '17:00',
				commuteMin: 0
			}
		],
		goals: [
			{ label: 'Gym', durationMin: 60, preferredWindow: 'morning', byDays: ['SA'] },
			{ label: 'Evening run', durationMin: 30, preferredWindow: 'evening' },
			{ label: 'Guitar practice', durationMin: 25, preferredWindow: 'evening' }
		]
	};

	// The demo day is a SATURDAY — no work blocks, room for the fun the engine
	// places (gym, run, guitar) plus the meetup planned on Pendi itself.
	const saturday = (() => {
		const t = today(getLocalTimeZone());
		const jsDay = new Date(t.year, t.month - 1, t.day).getDay();
		return t.add({ days: (6 - jsDay + 7) % 7 });
	})();

	const plan: GeneratedDayPlan | null = (() => {
		const parsed = OnboardingProfile.safeParse(DEMO_PROFILE);
		if (!parsed.success) return null;
		try {
			const p = generateDayPlan(parsed.data, saturday.toString());
			if (p.blocks.length < 3) return null;
			// The Sam & Max meetup, exactly as the hangout planner would land it:
			// clone a real block so the timestamp format matches the engine's own.
			const ref = p.blocks[0];
			const at = (hms: string) => ref.start.slice(0, 11) + hms + ref.start.slice(19);
			const meetup = {
				...ref,
				id: 'demo-meetup',
				uid: '',
				title: 'Coffee with Sam & Max',
				start: at('16:00:00'),
				end: at('17:30:00'),
				kind: 'connection' as const,
				energy: 'high' as const,
				recommendation: '',
				interest: undefined,
				category: undefined
			};
			// Tonight's episode, exactly as a tracked release lands on the day.
			const episode = {
				...meetup,
				id: 'demo-episode',
				title: 'Frieren · Ep 29',
				start: at('18:00:00'),
				end: at('18:30:00'),
				kind: 'rest' as const,
				energy: 'low' as const
			};
			const blocks = [
				...p.blocks.filter((b) => b.id !== 'demo-meetup' && b.id !== 'demo-episode'),
				meetup,
				episode
			].sort((a, b) => a.start.localeCompare(b.start));
			return { ...p, blocks };
		} catch {
			return null;
		}
	})();

	const ANIME_CARD: Extract<ChatCard, { kind: 'media' }> = {
		kind: 'media',
		title: 'Frieren: Beyond Journey’s End',
		mediaKind: 'anime',
		subtitle: 'Anime · 28 episodes',
		entityId: 'demo-frieren',
		imageUrl: frierenCover
	};
	const GAME_CARD: Extract<ChatCard, { kind: 'media' }> = {
		kind: 'media',
		title: 'Hollow Knight: Silksong',
		mediaKind: 'game',
		subtitle: 'Game · release alerts on',
		entityId: 'demo-silksong',
		imageUrl: silksongCover
	};

	interface Scene {
		id: 'day' | 'chat' | 'playlist' | 'social' | 'yours';
		label: string;
		title: string;
	}
	const scenes: Scene[] = [
		...(plan ? [{ id: 'day', label: 'Your day', title: 'Become the best you.' } as Scene] : []),
		{ id: 'chat', label: 'Your library', title: 'Always be excited, never miss a thing' },
		{ id: 'playlist', label: 'Your playlist', title: 'Always something to look forward to' },
		{ id: 'social', label: 'Your people', title: 'Stay connected' },
		{ id: 'yours', label: 'Make it yours', title: 'Make it yours' }
	];

	// The playlist scene's pursuit-pace graphs: cumulative progress ending on
	// the demo Saturday, so the projection reads current forever.
	const paceDay = (back: number) => saturday.subtract({ days: back }).toString();
	const FRIEREN_PACE = [27, 6, 5, 4, 3, 1, 0].map((back, i) => ({
		at: paceDay(back),
		value: [4, 20, 22, 23, 25, 26, 27][i]
	}));
	const SILKSONG_PACE = [14, 10, 7, 5, 2, 0].map((back, i) => ({
		at: paceDay(back),
		value: [3, 8, 13, 17, 21, 25][i]
	}));

	let active = $state(0);
	let paused = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;
	// The scene strip is a REAL horizontal scroller (snap-mandatory pages), so
	// touch gets native drag-follow, momentum, and flick for free; trackpads
	// scroll it; mouse gets the drag/flick shim below. `active` is derived FROM
	// the scroll position, so every input converges on one source of truth.
	let strip = $state<HTMLElement | null>(null);
	const reducedMotion = () =>
		typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	function scrollToScene(i: number) {
		const el = strip;
		if (!el || el.clientWidth === 0) {
			active = i;
			return;
		}
		el.scrollTo({ left: i * el.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });
	}
	function onStripScroll() {
		const el = strip;
		if (!el || el.clientWidth === 0) return;
		const i = Math.max(0, Math.min(scenes.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
		if (i !== active) active = i;
	}
	// Only advance while the demo is actually on screen. A host can stack it below
	// another full screen (the front door does), and a carousel that keeps turning
	// out of sight means the visitor arrives partway through a story they never saw
	// the start of. Distinct from `paused`, which is permanent once a person takes
	// control; this resumes when they scroll back.
	let onScreen = $state(true);

	function startTimer() {
		clearInterval(timer);
		if (reducedMotion() || scenes.length <= 1) return;
		timer = setInterval(() => {
			if (!paused && onScreen) scrollToScene((active + 1) % scenes.length);
		}, 6500);
	}

	onMount(() => {
		startTimer();

		let io: IntersectionObserver | undefined;
		if (strip && typeof IntersectionObserver !== 'undefined') {
			io = new IntersectionObserver(
				([entry]) => {
					const nowVisible = entry.isIntersecting;
					// Restart on arrival so the first scene gets its full turn rather
					// than however much of the cycle happened to be left.
					if (nowVisible && !onScreen) startTimer();
					onScreen = nowVisible;
				},
				{ threshold: 0.4 }
			);
			io.observe(strip);
		}

		return () => {
			clearInterval(timer);
			io?.disconnect();
		};
	});
	$effect(() => {
		title = scenes[active].title;
	});
	function pick(i: number) {
		paused = true;
		scrollToScene(i);
	}
	// Mouse drag-to-scroll + flick. Touch and pen ride the native scroller and
	// only hand over control here; a mouse drag moves the strip 1:1 (corrected
	// for the frame's scale transform — scrollLeft is layout px, the pointer is
	// visual px) and a fast release advances in the flick's direction. Snap is
	// suspended during the drag (browsers re-snap programmatic scrolls) and
	// restored once the release settles.
	let dragging = $state(false);
	let snapOff = $state(false);
	let dragPointer: number | null = null;
	let lastX = 0;
	let lastT = 0;
	let velocity = 0; // layout px per ms, smoothed
	let snapTimer: ReturnType<typeof setTimeout> | undefined;
	function dragStart(e: PointerEvent) {
		paused = true; // ANY pointer on the strip hands over control for good
		if (e.pointerType !== 'mouse' || !strip) return;
		e.preventDefault(); // no text selection / image ghost-drag mid-swipe
		dragging = true;
		snapOff = true;
		clearTimeout(snapTimer);
		dragPointer = e.pointerId;
		strip.setPointerCapture(e.pointerId);
		lastX = e.clientX;
		lastT = e.timeStamp;
		velocity = 0;
	}
	function dragMove(e: PointerEvent) {
		if (!dragging || e.pointerId !== dragPointer || !strip) return;
		const scale = strip.getBoundingClientRect().width / strip.clientWidth || 1;
		const dx = (e.clientX - lastX) / scale;
		const dt = Math.max(1, e.timeStamp - lastT);
		velocity = 0.8 * velocity + 0.2 * (dx / dt);
		lastX = e.clientX;
		lastT = e.timeStamp;
		strip.scrollLeft -= dx;
	}
	function dragEnd(e: PointerEvent) {
		if (!dragging || e.pointerId !== dragPointer || !strip) return;
		dragging = false;
		dragPointer = null;
		const raw = strip.scrollLeft / strip.clientWidth;
		// A flick (fast release) advances even from a small displacement; a slow
		// release settles on the nearest page.
		let i = Math.round(raw);
		if (velocity < -0.4) i = Math.ceil(raw);
		else if (velocity > 0.4) i = Math.floor(raw);
		scrollToScene(Math.max(0, Math.min(scenes.length - 1, i)));
		// Re-arm snapping once the settle scroll has landed.
		clearTimeout(snapTimer);
		snapTimer = setTimeout(() => (snapOff = false), 450);
	}

	const hour12 = $derived(prefs.current.clock === '12h');
	// The wallpaper image mounts one scene ahead of its own (during 'social'),
	// so it never weighs on first paint yet is loaded by the time it fades in.
	let nearYours = $state(false);
	$effect(() => {
		const id = scenes[active].id;
		if (id === 'social' || id === 'yours') nearYours = true;
	});
	// The meetup sits at 16:00 in a 07:00-23:00 day — pin the avatar chip to
	// that point of the timeline (the demo's geometry is fixed, so this holds).
	const meetupTopPct = ((16 - 7) / (23 - 7)) * 100;
</script>

<div class="flex flex-col items-center gap-4">
	<!-- The frame renders at natural size (427x864) and scales down; the box
	     reserves the SCALED width and height — transforms shrink pixels, not
	     layout, so an unsized box would keep the full 427px footprint and pan
	     the whole page sideways on phones. -->
	<div
		class="overflow-hidden"
		style="height: {Math.round(NAT_H * scale)}px; width: {Math.round(NAT_W * scale)}px"
	>
		<div class="origin-top-left" style="transform: scale({scale})">
			<div class="marvel-device iphone-x">
				<div class="notch">
					<div class="camera"></div>
					<div class="speaker"></div>
				</div>
				<div class="top-bar"></div>
				<div class="sleep"></div>
				<div class="bottom-bar"></div>
				<div class="volume"></div>
				<div class="overflow">
					<div class="shadow shadow--tr"></div>
					<div class="shadow shadow--tl"></div>
					<div class="shadow shadow--br"></div>
					<div class="shadow shadow--bl"></div>
				</div>
				<div class="inner-shadow"></div>
				<!-- Inline background: devices.css hard-paints `.screen` white with
				     higher specificity than any utility class, which reads broken in
				     the dark themes — the style attribute outranks it. -->
				<div class="screen text-left text-foreground" style="background: var(--background)">
					<!-- The scene strip: a real snap-paged horizontal scroller. Touch
					     drags/flicks natively, trackpads scroll it, a mouse drags it via
					     the shim (grab cursor says so); the dots below stay the
					     accessible control. Scrollbar hidden: the dots are the
					     position indicator. -->
					<div
						bind:this={strip}
						class="flex h-full w-full overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden {snapOff
							? ''
							: 'snap-x snap-mandatory'} {dragging ? 'cursor-grabbing select-none' : 'cursor-grab'}"
						role="group"
						aria-label="Feature demo"
						aria-roledescription="carousel"
						onscroll={onStripScroll}
						onpointerdown={dragStart}
						onpointermove={dragMove}
						onpointerup={dragEnd}
						onpointercancel={dragEnd}
					>
						{#each scenes as scene, i (scene.id)}
							<!-- `inert` on off-screen scenes: real components (the timeline's
							     own buttons) must never stay keyboard-reachable off-viewport. -->
							<section
								class="relative h-full w-full shrink-0 snap-start overflow-hidden px-5 pt-14 pb-6"
								aria-hidden={active !== i}
								inert={active !== i}
							>
								{#if scene.id === 'day' && plan}
									<div class="flex h-full flex-col">
										<p class="shrink-0 font-display text-2xl font-semibold tracking-tight">
											Saturday, yours
										</p>
										<!-- A 16-hour day is taller than the phone: the scene PANS from
									     the morning (gym) down to the afternoon meetup instead of
									     hard-cutting at lunch. The pan lives inside ITS OWN clipped
									     box below the heading, so the sliding timeline can never
									     ride under the day name, wearing the shared scroll-edge fade
									     so the day dissolves at both ends instead of hard-clipping
									     mid-row. Non-interactive on purpose (a demo,
									     not a prototype); inert, not just pointer-dead, so the
									     timeline's window toggles are never tab-reachable either
									     (Enter would re-window the axis and de-anchor the chip).
									     Reduced motion parks on the meetup, the scene's point. -->
										<div
											class="scroll-fade-y mt-4 min-h-0 flex-1 overflow-hidden [--scroll-fade:2rem]"
										>
											<div
												inert
												class="pointer-events-none relative {active === i ? 'demo-pan' : ''}"
											>
												<DayTimeline
													blocks={plan.blocks}
													energyCurve={plan.energyCurve}
													date={plan.date}
													wake={DEMO_PROFILE.wake}
													sleep={DEMO_PROFILE.sleep}
													{hour12}
												/>
												<!-- The meetup Pendi planned carries its people. -->
												<div
													class="absolute right-1 flex -translate-y-1/2 items-center gap-1.5 rounded-full border bg-card py-1 pr-2.5 pl-1 shadow-sm"
													style="top: {meetupTopPct}%"
												>
													<span class="flex -space-x-2">
														<img
															src={pfpSam}
															alt="Sam"
															loading="lazy"
															class="size-6 rounded-full border-2 border-card object-cover"
														/>
														<img
															src={pfpMax}
															alt="Max"
															loading="lazy"
															class="size-6 rounded-full border-2 border-card object-cover"
														/>
													</span>
													<span class="text-[11px] font-medium">Sam & Max</span>
												</div>
											</div>
										</div>
									</div>
								{:else if scene.id === 'chat'}
									<p class="font-display text-2xl font-semibold tracking-tight">Pendi AI</p>
									{#if active === i}
										<div class="mt-4 flex flex-col gap-2.5">
											<p class="demo-pop bubble-me" style="animation-delay:.1s">
												add frieren to my watchlist
											</p>
											<p class="demo-pop tool-chip" style="animation-delay:.7s">
												<LoaderCircle
													class="size-3.5 motion-safe:animate-spin"
													aria-hidden="true"
												/>
												Searching AniList…
											</p>
											<div class="demo-pop" style="animation-delay:1.5s">
												<MediaCard card={ANIME_CARD} />
											</div>
											<p class="demo-pop bubble-me" style="animation-delay:2.3s">
												and silksong, the day it drops
											</p>
											<p class="demo-pop tool-chip" style="animation-delay:2.9s">
												<Globe class="size-3.5" aria-hidden="true" />
												Looking up the web…
											</p>
											<div class="demo-pop" style="animation-delay:3.7s">
												<MediaCard card={GAME_CARD} />
											</div>
											<p class="demo-pop bubble-me" style="animation-delay:4.5s">
												find time with sam and max this weekend
											</p>
											<p class="demo-pop tool-chip" style="animation-delay:5.1s">
												<LoaderCircle
													class="size-3.5 motion-safe:animate-spin"
													aria-hidden="true"
												/>
												Checking everyone's free time…
											</p>
										</div>
									{/if}
									<p class="absolute right-5 bottom-4 left-5 text-[11px] text-muted-foreground">
										* Pendi AI chat, for Pendi patrons
									</p>
								{:else if scene.id === 'playlist'}
									<p class="font-display text-2xl font-semibold tracking-tight">Playlist</p>
									{#if active === i}
										<div class="mt-4 flex flex-col gap-2.5">
											<!-- Today's tracked release, already on the evening timeline. -->
											<div
												class="demo-pop widget flex items-center gap-3"
												style="animation-delay:.2s"
											>
												<img
													src={frierenCover}
													alt=""
													class="h-14 w-10 shrink-0 rounded-md border object-cover"
												/>
												<div class="min-w-0">
													<p class="truncate text-sm font-medium">Frieren: Beyond Journey’s End</p>
													<p
														class="mt-0.5 w-fit rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
													>
														Ep 29 · released today
													</p>
													<p class="mt-1 text-[11px] text-muted-foreground">
														On your evening · {hour12 ? '6:00 PM' : '18:00'}
													</p>
												</div>
											</div>
											<!-- Pursuit completion graphs: the real pace projection. -->
											<div class="demo-pop widget" style="animation-delay:.6s">
												<div class="flex items-center gap-2.5">
													<img
														src={frierenCover}
														alt=""
														loading="lazy"
														class="h-10 w-7 shrink-0 rounded border object-cover"
													/>
													<p class="flex flex-1 items-baseline justify-between text-xs font-medium">
														Frieren <span class="text-muted-foreground">27 of 28 eps</span>
													</p>
												</div>
												<div class="mt-2">
													<PursuitPace
														points={FRIEREN_PACE}
														total={28}
														targetDate={saturday.add({ days: 1 }).toString()}
													/>
												</div>
											</div>
											<div class="demo-pop widget" style="animation-delay:1s">
												<div class="flex items-center gap-2.5">
													<img
														src={silksongCover}
														alt=""
														loading="lazy"
														class="h-10 w-7 shrink-0 rounded border object-cover"
													/>
													<p class="flex flex-1 items-baseline justify-between text-xs font-medium">
														Silksong <span class="text-muted-foreground">25 of 40 hours</span>
													</p>
												</div>
												<div class="mt-2">
													<PursuitPace
														points={SILKSONG_PACE}
														total={40}
														projectedDate={saturday.add({ days: 6 }).toString()}
													/>
												</div>
											</div>
										</div>
									{/if}
								{:else if scene.id === 'social'}
									<div class="flex items-center gap-2.5">
										<span class="flex -space-x-2">
											<img
												src={pfpSam}
												alt=""
												loading="lazy"
												class="size-8 rounded-full border-2 border-card object-cover"
											/>
											<img
												src={pfpMax}
												alt=""
												loading="lazy"
												class="size-8 rounded-full border-2 border-card object-cover"
											/>
										</span>
										<div>
											<p class="font-display text-xl font-semibold tracking-tight">Weekend crew</p>
											<p class="text-xs text-muted-foreground">Sam, Max, you</p>
										</div>
									</div>
									{#if active === i}
										<div class="mt-4 flex flex-col gap-2.5">
											<p class="demo-pop bubble-them" style="animation-delay:.2s">
												gym then food on saturday?
											</p>
											<p class="demo-pop bubble-me" style="animation-delay:.9s">
												yes. letting pendi find the window
											</p>
											<!-- The hangout planner unfolds top-to-bottom and works it out. -->
											<div
												class="demo-unfold mt-1 rounded-xl border bg-card p-3"
												style="animation-delay:1.7s"
											>
												<p
													class="text-xs font-medium tracking-wide text-muted-foreground uppercase"
												>
													Hangout planner
												</p>
												<div class="relative mt-2 min-h-16">
													<p class="stage-1 tool-chip absolute top-0 left-0">
														<LoaderCircle
															class="size-3.5 motion-safe:animate-spin"
															aria-hidden="true"
														/>
														Finding a time all three of you are free…
													</p>
													<div class="stage-2 absolute top-0 left-0">
														<p
															class="rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary"
														>
															Saturday 4:00–7:00 PM · everyone's free
														</p>
													</div>
													<div class="stage-3 absolute top-0 left-0 w-full">
														<p class="text-sm font-semibold">Hangout planned · Saturday 4 PM</p>
														<p class="mt-1.5 flex items-center gap-3 text-xs text-muted-foreground">
															<span class="inline-flex items-center gap-1"
																><Check class="size-3 text-primary" />Sam</span
															>
															<span class="inline-flex items-center gap-1"
																><Check class="size-3 text-primary" />Max</span
															>
															<span class="inline-flex items-center gap-1"
																><Check class="size-3 text-primary" />You</span
															>
														</p>
													</div>
												</div>
											</div>
										</div>
									{/if}
								{:else if scene.id === 'yours'}
									<!-- The home surface, made theirs: a library wallpaper under the
									     legibility tint (the real theme-background feature), widgets on top. -->
									<div class="absolute inset-0" aria-hidden="true">
										{#if nearYours}
											<img src={customizeBg} alt="" class="h-full w-full object-cover" />
										{/if}
										<!-- The legibility tint is the THEME's own surface (exactly how
										     the real feature masks), so it stays readable in dusk too;
										     the accent pulse (opacity only, active scene only) shows
										     the tint is tunable without lying about the theme. -->
										<div class="demo-tint absolute inset-0"></div>
										{#if active === i}
											<div class="demo-tint-pulse absolute inset-0"></div>
										{/if}
									</div>
									{#if active === i}
										<div class="relative">
											<p class="font-display text-2xl font-semibold tracking-tight">Home, yours</p>
											<div class="mt-4 grid grid-cols-2 gap-2.5">
												<div class="demo-pop widget" style="animation-delay:.2s">
													<CloudSun class="size-5 text-primary" aria-hidden="true" />
													<p class="mt-1 text-lg font-semibold">24°</p>
													<p class="text-[11px] text-muted-foreground">Clear afternoon</p>
												</div>
												<div class="demo-pop widget" style="animation-delay:.4s">
													<Flame class="size-5 text-primary" aria-hidden="true" />
													<p class="mt-1 text-lg font-semibold">12 days</p>
													<p class="text-[11px] text-muted-foreground">Guitar, going strong</p>
												</div>
												<div
													class="demo-pop widget overflow-hidden p-0"
													style="animation-delay:.6s"
												>
													<img
														src={showcaseCat}
														alt=""
														class="h-full min-h-24 w-full object-cover"
													/>
												</div>
												<div class="demo-pop widget" style="animation-delay:.8s">
													<p
														class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase"
													>
														Gym visits
													</p>
													<div class="mt-2 grid grid-cols-7 gap-1">
														{#each [35, 80, 20, 100, 60, 0, 90, 45, 100, 25, 70, 100, 55, 85] as v, di (di)}
															<span
																class="aspect-square rounded-[3px] bg-primary"
																style="opacity: {Math.max(v, 8)}%"
															></span>
														{/each}
													</div>
												</div>
												<!-- The wallpaper control itself, shown: a label and tint
												     swatches, no sentence about what it does. -->
												<div
													class="demo-pop widget col-span-2 flex items-center justify-between"
													style="animation-delay:1s"
												>
													<p class="flex items-center gap-1.5 text-xs font-medium">
														<Sparkles class="size-3.5 text-primary" aria-hidden="true" />
														Wallpaper
													</p>
													<span class="flex items-center gap-1.5">
														<span class="size-4 rounded-full border-2 border-primary bg-background"
														></span>
														<span class="size-4 rounded-full border bg-[#d97e2f]/60"></span>
														<span class="size-4 rounded-full border bg-[#5b7b9a]/60"></span>
														<span class="size-4 rounded-full border bg-[#7a9b6d]/60"></span>
													</span>
												</div>
											</div>
										</div>
									{/if}
								{/if}
							</section>
						{/each}
					</div>
				</div>
			</div>
		</div>
	</div>

	{#if scenes.length > 1}
		<p class="text-sm text-muted-foreground">{scenes[active].label}</p>
		<div class="flex items-center gap-2">
			{#each scenes as scene, i (scene.id)}
				<button
					type="button"
					class="flex size-6 items-center justify-center"
					aria-label={scene.label}
					aria-current={active === i}
					onclick={() => pick(i)}
				>
					<span
						class="size-2 rounded-full transition-colors {active === i
							? 'bg-primary'
							: 'bg-muted-foreground/30'}"
					></span>
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	/* Chat bubbles + tool chips, in the app's own vocabulary. */
	:global(.bubble-me) {
		margin-left: auto;
		width: fit-content;
		max-width: 85%;
		border-radius: 1rem 1rem 0.25rem 1rem;
		background: var(--primary);
		color: var(--primary-foreground);
		padding: 0.5rem 0.875rem;
		font-size: 0.875rem;
	}
	:global(.bubble-them) {
		width: fit-content;
		max-width: 85%;
		border-radius: 1rem 1rem 1rem 0.25rem;
		border: 1px solid var(--border);
		background: var(--card);
		padding: 0.5rem 0.875rem;
		font-size: 0.875rem;
	}
	:global(.tool-chip) {
		display: flex;
		width: fit-content;
		align-items: center;
		gap: 0.5rem;
		border-radius: 9999px;
		border: 1px solid var(--border);
		background: color-mix(in oklab, var(--muted) 40%, transparent);
		padding: 0.375rem 0.75rem;
		font-size: 0.75rem;
		color: var(--muted-foreground);
	}
	:global(.widget) {
		border-radius: 0.875rem;
		border: 1px solid var(--border);
		background: color-mix(in oklab, var(--card) 88%, transparent);
		padding: 0.75rem;
	}

	/* Staged reveals: pop in, unfold, then the planner's three states. Under
	   reduced motion everything lands settled — no invisible content, ever. */
	:global(.demo-pop) {
		opacity: 0;
		animation: demo-pop 0.3s ease-out forwards;
	}
	:global(.demo-unfold) {
		opacity: 0;
		transform-origin: top;
		animation: demo-unfold 0.35s ease-out forwards;
	}
	:global(.stage-1) {
		opacity: 0;
		animation:
			demo-pop 0.25s ease-out 2.2s forwards,
			demo-fade 0.25s ease-in 3.4s forwards;
	}
	:global(.stage-2) {
		opacity: 0;
		animation:
			demo-pop 0.25s ease-out 3.6s forwards,
			demo-fade 0.25s ease-in 4.8s forwards;
	}
	:global(.stage-3) {
		opacity: 0;
		animation: demo-pop 0.3s ease-out 5s forwards;
	}
	/* The wallpaper tint: the theme's own surface as the legibility mask (what
	   the real feature ships), plus an opacity-only accent pulse while the
	   scene is on — compositor-friendly, and it stops with the scene. */
	:global(.demo-tint) {
		background: color-mix(in srgb, var(--background) 66%, transparent);
	}
	:global(.demo-tint-pulse) {
		background: var(--primary);
		opacity: 0.08;
		animation: demo-tint-pulse 3s ease-in-out infinite alternate;
	}
	@keyframes demo-pop {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
	@keyframes demo-unfold {
		from {
			opacity: 0;
			transform: scaleY(0.2);
		}
		to {
			opacity: 1;
			transform: scaleY(1);
		}
	}
	@keyframes demo-fade {
		to {
			opacity: 0;
		}
	}
	@keyframes demo-tint-pulse {
		to {
			opacity: 0.16;
		}
	}
	/* The day scene pans from the morning down to the afternoon meetup — a
	   16-hour timeline cannot fit an 812px screen, and the meetup is the
	   scene's point. Restarts on each activation; parked on the meetup under
	   reduced motion. */
	:global(.demo-pan) {
		animation: demo-pan 7s ease-in-out forwards;
	}
	@keyframes demo-pan {
		0%,
		30% {
			transform: translateY(0);
		}
		75%,
		100% {
			transform: translateY(-460px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		:global(.demo-pop),
		:global(.demo-unfold),
		:global(.stage-3) {
			opacity: 1;
			animation: none;
			transform: none;
		}
		:global(.stage-1),
		:global(.stage-2) {
			display: none;
			animation: none;
		}
		:global(.demo-tint-pulse) {
			animation: none;
		}
		:global(.demo-pan) {
			animation: none;
			transform: translateY(-460px);
		}
	}
</style>
