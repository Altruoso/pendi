<script lang="ts">
	import { onMount } from 'svelte';
	import type { DayScene } from '$lib/scene';

	const APP_URL = 'https://app.pendi.io';

	// ── One source of truth: each panel owns a time of day. Sky, clock, rain,
	//    ruler marker and panel choreography ALL derive from master progress
	//    through this table — nothing can drift out of sync again.
	const PANELS = [
		{ id: 'hero', hour: 5.5 },
		{ id: 'timetable', hour: 8 },
		{ id: 'peak', hour: 10.5 },
		{ id: 'dip', hour: 14 },
		{ id: 'rain', hour: 16.5 },
		{ id: 'social', hour: 18.5 },
		{ id: 'overlap', hour: 20 },
		{ id: 'night', hour: 22 }
	] as const;
	const N = PANELS.length;
	const dayOf = (hour: number) => (hour - 5) / 18; // 05:00 → 0, 23:00 → 1

	/** Piecewise-linear time of day for a master progress p (panel i centers at i/(N-1)). */
	function dayAt(p: number): number {
		const x = p * (N - 1);
		const i = Math.max(0, Math.min(N - 2, Math.floor(x)));
		const f = x - i;
		return dayOf(PANELS[i].hour) + (dayOf(PANELS[i + 1].hour) - dayOf(PANELS[i].hour)) * f;
	}
	/** Rain pours only across the rain panel's window (ramps in, drains out). */
	function rainAt(p: number): number {
		const c = PANELS.findIndex((s) => s.id === 'rain') / (N - 1);
		const up = Math.min(1, Math.max(0, (p - (c - 0.085)) / 0.05));
		const down = Math.min(1, Math.max(0, (c + 0.085 - p) / 0.05));
		return Math.min(up, down);
	}
	const fmtClock = (day: number): string => {
		const min = Math.round((5 + day * 18) * 60);
		return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
	};

	const HOURS = [6, 9, 12, 15, 18, 21];
	const xOf = (h: number) => dayOf(h) * 1000; // ruler svg coordinate

	let skyCanvas: HTMLCanvasElement;
	let stage: HTMLElement;
	let track: HTMLElement;
	let clockEl: HTMLElement;
	let rulerMarker: HTMLElement;
	let rulerTime: HTMLElement;
	let rulerCurve: SVGPathElement;
	let cursorDot: HTMLElement;
	let cursorHalo: HTMLElement;

	let heroH: HTMLElement;
	let ttBox: HTMLElement;
	let ttH: HTMLElement;
	let peakPath: SVGPathElement;
	let peakDot: SVGCircleElement;
	let peakH: HTMLElement;
	let dipH: HTMLElement;
	let rainH: HTMLElement;
	let runCard: HTMLElement;
	let saberCard: HTMLElement;
	let socialH: HTMLElement;
	let colA: HTMLElement;
	let colB: HTMLElement;
	let colC: HTMLElement;
	let freeGlow: HTMLElement;
	let meetChip: HTMLElement;

	// Three calendars, one common free row (21:00) — squad night material.
	const SQUAD = [
		{ name: 'you', slots: ['19:00 busy', '20:00 busy', 'free', '22:00 busy'] },
		{ name: 'ari', slots: ['19:00 busy', 'free', 'free', '22:00 busy'] },
		{ name: 'sam', slots: ['busy', 'busy', 'free', 'busy'] }
	] as const;
	const FREE_ROW = 2;
	let lapLeft: HTMLElement;
	let lapRight: HTMLElement;
	let lapCap: HTMLElement;
	let nightSec: HTMLElement;
	let ctaBtn: HTMLElement;
	let ctaWrap: HTMLElement;
	let ctaSec: HTMLElement;
	let headerCta: HTMLElement;

	const TIMETABLE = [
		['09:00', 'Meeting'],
		['10:00', 'Meeting'],
		['11:00', 'Deep work?'],
		['12:00', 'Meeting'],
		['14:00', 'Important thing'],
		['16:00', 'More meetings'],
		['18:00', 'Gym (skipped)'],
		['21:00', 'Life, allegedly']
	] as const;

	function split(el: HTMLElement): HTMLElement[] {
		const words = (el.textContent ?? '').split(' ');
		el.textContent = '';
		const chars: HTMLElement[] = [];
		words.forEach((w, wi) => {
			const word = document.createElement('span');
			word.className = 'word';
			for (const c of w) {
				const s = document.createElement('span');
				s.className = 'char';
				s.textContent = c;
				word.appendChild(s);
				chars.push(s);
			}
			el.appendChild(word);
			if (wi < words.length - 1) el.appendChild(document.createTextNode(' '));
		});
		return chars;
	}

	onMount(() => {
		// A scroll film must start at frame zero — a reload restored mid-day
		// scroll positions, stranding the pinned stage in a half-told story.
		history.scrollRestoration = 'manual';
		scrollTo(0, 0);

		let scene: DayScene | undefined;
		let lenis: { destroy(): void } | undefined;
		const cleanup: (() => void)[] = [];
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
		const desktop = matchMedia('(min-width: 1024px) and (hover: hover)').matches;
		if (desktop) document.documentElement.classList.add('h-mode');

		// Crossing the layout breakpoint mid-session re-choreographs everything —
		// a reload is the honest move for a showcase page.
		const bp = matchMedia('(min-width: 1024px) and (hover: hover)');
		const onBp = () => location.reload();
		bp.addEventListener('change', onBp);
		cleanup.push(() => bp.removeEventListener('change', onBp));

		void (async () => {
			const [{ createScene }, gsapMod, stMod] = await Promise.all([
				import('$lib/scene'),
				import('gsap'),
				import('gsap/ScrollTrigger')
			]);
			const gsap = gsapMod.gsap;
			const ScrollTrigger = stMod.ScrollTrigger;
			gsap.registerPlugin(ScrollTrigger);
			scene = createScene(skyCanvas);

			if (reduced) {
				scene.setDay(0.28);
				clockEl.textContent = '10:00';
				return;
			}

			const { default: Lenis } = await import('lenis');
			const l = new Lenis({ lerp: 0.1 });
			lenis = l;
			l.on('scroll', ScrollTrigger.update);
			gsap.ticker.add((t) => l.raf(t * 1000));
			gsap.ticker.lagSmoothing(0);

			// ── Per-panel choreography as PAUSED timelines, driven by master progress ──
			const heroChars = split(heroH);
			gsap.from(heroChars, {
				yPercent: 120,
				opacity: 0,
				rotation: () => gsap.utils.random(-8, 8),
				duration: 1.1,
				ease: 'power4.out',
				stagger: 0.035,
				delay: 0.25
			});

			type PanelTl = { progress(v: number): unknown; pause(): unknown };
			const win = (tl: PanelTl) => tl.pause();
			const tls: (PanelTl | null)[] = PANELS.map(() => null);

			// timetable: rigid rows shatter, headline lands.
			{
				const rows = Array.from(ttBox.children) as HTMLElement[];
				const tl = gsap.timeline({ paused: true });
				tl.to(
					rows,
					{
						x: (i) => (i % 2 ? 1 : -1) * gsap.utils.random(180, 420),
						y: () => gsap.utils.random(-160, 220),
						rotation: () => gsap.utils.random(-45, 45),
						opacity: 0,
						stagger: { each: 0.03, from: 'random' },
						ease: 'power2.in',
						duration: 0.5
					},
					0.12
				).from(
					split(ttH),
					{ yPercent: 110, opacity: 0, stagger: 0.02, duration: 0.3 },
					0.3
				);
				win(tl);
				tls[1] = tl;
			}

			// peak: the curve draws; the marker rides it.
			{
				const len = peakPath.getTotalLength();
				peakPath.style.strokeDasharray = `${len}`;
				peakPath.style.strokeDashoffset = `${len}`;
				const ride = { t: 0 };
				const tl = gsap.timeline({ paused: true });
				tl.from(split(peakH), { yPercent: 110, opacity: 0, stagger: 0.02, duration: 0.25 }, 0.08)
					.to(peakPath, { strokeDashoffset: 0, ease: 'none', duration: 0.55 }, 0.18)
					.to(
						ride,
						{
							t: 1,
							ease: 'none',
							duration: 0.55,
							onUpdate() {
								const pt = peakPath.getPointAtLength(len * ride.t);
								peakDot.setAttribute('cx', String(pt.x));
								peakDot.setAttribute('cy', String(pt.y));
							}
						},
						0.18
					);
				win(tl);
				tls[2] = tl;
			}

			// dip: letters arrive, then sag.
			{
				const chars = split(dipH);
				const tl = gsap.timeline({ paused: true });
				tl.from(chars, { opacity: 0, yPercent: 60, stagger: 0.015, duration: 0.25 }, 0.08).to(
					chars,
					{
						y: (i) => 14 + (i % 4) * 16,
						rotation: (i) => (i % 2 ? 5 : -4),
						fontWeight: 320,
						opacity: 0.72,
						stagger: { each: 0.012, from: 'center' },
						ease: 'sine.inOut',
						duration: 0.4
					},
					0.42
				);
				win(tl);
				tls[3] = tl;
			}

			// rain: heading first, THEN the run drowns, THEN the rescue —
			// the shader pour (rainAt) peaks exactly across this window.
			{
				const tl = gsap.timeline({ paused: true });
				tl.from(split(rainH), { yPercent: 110, opacity: 0, stagger: 0.02, duration: 0.22 }, 0.05)
					.from(runCard, { y: 40, opacity: 0, duration: 0.15 }, 0.22)
					.to(runCard, { rotation: -7, y: 130, opacity: 0.12, ease: 'power2.in', duration: 0.2 }, 0.45)
					.from(
						saberCard,
						{ y: 80, opacity: 0, scale: 0.9, ease: 'back.out(1.6)', duration: 0.2 },
						0.6
					);
				win(tl);
				tls[4] = tl;
			}

			// social: three days meet, the row everyone's free ignites, a plan is
			// PROPOSED — it lands when the whole squad says yes.
			{
				const tl = gsap.timeline({ paused: true });
				tl.from(split(socialH), { yPercent: 110, opacity: 0, stagger: 0.02, duration: 0.22 }, 0.08)
					.from(colA, { xPercent: -30, autoAlpha: 0, ease: 'power2.out', duration: 0.25 }, 0.25)
					.from(colC, { xPercent: 30, autoAlpha: 0, ease: 'power2.out', duration: 0.25 }, 0.25)
					.from(colB, { y: 26, autoAlpha: 0, ease: 'power2.out', duration: 0.25 }, 0.3)
					.from(
						freeGlow,
						{ scaleX: 0, transformOrigin: 'left center', autoAlpha: 0, ease: 'power3.out', duration: 0.22 },
						0.58
					)
					.from(meetChip, { y: 26, autoAlpha: 0, scale: 0.9, ease: 'back.out(1.6)', duration: 0.2 }, 0.74);
				win(tl);
				tls[5] = tl;
			}

			// overlap: dock the two blocks, then the caption.
			{
				const tl = gsap.timeline({ paused: true });
				tl.from(
					lapLeft,
					{ xPercent: -120, rotation: -8, autoAlpha: 0, ease: 'power2.out', duration: 0.35 },
					0.4
				)
					.from(
						lapRight,
						{ xPercent: 120, rotation: 8, autoAlpha: 0, ease: 'power2.out', duration: 0.35 },
						0.4
					)
					.from(lapCap, { opacity: 0, y: 30, duration: 0.2 }, 0.72);
				win(tl);
				tls[6] = tl;
			}

			// night: soft lines.
			{
				const tl = gsap.timeline({ paused: true });
				tl.from(nightSec.querySelectorAll('[data-night]'), {
					opacity: 0,
					y: 50,
					stagger: 0.15,
					duration: 0.4
				});
				win(tl);
				tls[7] = tl;
			}

			// cta: button pops (its own vertical trigger — see below).
			const ctaTl = gsap.timeline({ paused: true });
			ctaTl.from(ctaWrap, { opacity: 0, scale: 0.85, ease: 'back.out(1.7)', duration: 0.5 }, 0.2);

			// ── Master progress: one number drives the world ──
			const root = document.documentElement;
			const curveLen = rulerCurve?.getTotalLength() ?? 0;
			const applyDay = (day: number) => {
				scene?.setDay(day);
				const t = fmtClock(day);
				clockEl.textContent = t;
				if (rulerTime) rulerTime.textContent = t;
				if (rulerMarker && rulerCurve) {
					const pt = rulerCurve.getPointAtLength(curveLen * day);
					rulerMarker.style.left = `${(pt.x / 1000) * 100}%`;
					rulerMarker.style.bottom = `${18 + (120 - pt.y) * 0.45}px`;
				}
				// Ink follows the light: a smooth blend across golden hour instead
				// of a one-pixel flip — scrub-reversible because it derives from
				// `day`, not from a CSS transition.
				const k = Math.min(1, Math.max(0, (day - 0.54) / (0.66 - 0.54)));
				const m = k * k * (3 - 2 * k);
				const lerp = (a: number, b: number) => a + (b - a) * m;
				root.style.setProperty(
					'--ink',
					`oklch(${lerp(0.22, 0.94)} ${lerp(0.02, 0.012)} ${lerp(60, 80)})`
				);
				root.style.setProperty(
					'--ink-soft',
					`oklch(${lerp(0.22, 0.94)} ${lerp(0.02, 0.012)} ${lerp(60, 80)} / ${lerp(0.66, 0.62)})`
				);
				root.style.setProperty(
					'--veil',
					`oklch(${lerp(0.99, 0.16)} ${lerp(0.01, 0.02)} ${lerp(80, 70)} / ${lerp(0.5, 0.42)})`
				);
			};
			const apply = (p: number) => {
				applyDay(dayAt(p));
				scene?.setRain(rainAt(p));
				// Each panel's timeline tracks its own window of the master scroll.
				const x = p * (N - 1);
				tls.forEach((tl, i) => {
					if (!tl) return;
					tl.progress(Math.min(1, Math.max(0, x - i + 0.85)));
				});
			};

			if (desktop) {
				// The day runs LEFT → RIGHT: the track translates horizontally
				// under a pinned stage while the wheel keeps its natural feel.
				const dist = () => track.scrollWidth - innerWidth;
				gsap.to(track, {
					x: () => -dist(),
					ease: 'none',
					scrollTrigger: {
						trigger: stage,
						start: 'top top',
						end: () => `+=${dist()}`,
						pin: true,
						scrub: 0.8,
						invalidateOnRefresh: true,
						onUpdate: (self) => apply(self.progress)
					}
				});
			} else {
				ScrollTrigger.create({
					trigger: track,
					start: 'top top',
					end: 'bottom bottom',
					scrub: 0.8,
					onUpdate: (self) => apply(self.progress)
				});
			}
			// The closing section scrolls VERTICALLY on every device; the day
			// finishes its last hour (22:00 → 23:00) on the way down.
			ScrollTrigger.create({
				trigger: ctaSec,
				start: 'top bottom',
				end: 'bottom bottom',
				scrub: 0.8,
				onUpdate: (self) => {
					applyDay(dayOf(22) + (1 - dayOf(22)) * self.progress);
					ctaTl.progress(self.progress);
					if (!desktop) {
						const o = Math.max(0, 1 - self.progress * 2.2);
						headerCta.style.opacity = String(o);
						headerCta.style.pointerEvents = o < 0.3 ? 'none' : '';
					}
				}
			});
			apply(0);

			// ── Cursor + magnetic CTA ──
			const haloX = gsap.quickTo(cursorHalo, 'x', { duration: 0.35, ease: 'power3' });
			const haloY = gsap.quickTo(cursorHalo, 'y', { duration: 0.35, ease: 'power3' });
			const onMove = (e: PointerEvent) => {
				if (e.pointerType !== 'mouse') return;
				cursorDot.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
				haloX(e.clientX);
				haloY(e.clientY);
				document.body.classList.toggle(
					'cursor-grow',
					(e.target as HTMLElement).closest('a, button') !== null
				);
			};
			addEventListener('pointermove', onMove);
			cleanup.push(() => removeEventListener('pointermove', onMove));

			const magX = gsap.quickTo(ctaBtn, 'x', { duration: 0.3, ease: 'power3' });
			const magY = gsap.quickTo(ctaBtn, 'y', { duration: 0.3, ease: 'power3' });
			const onMag = (e: PointerEvent) => {
				const r = ctaWrap.getBoundingClientRect();
				const dx = e.clientX - (r.left + r.width / 2);
				const dy = e.clientY - (r.top + r.height / 2);
				const within = Math.hypot(dx, dy) < r.width;
				magX(within ? dx * 0.22 : 0);
				magY(within ? dy * 0.22 : 0);
			};
			addEventListener('pointermove', onMag);
			cleanup.push(() => removeEventListener('pointermove', onMag));

			ScrollTrigger.refresh();
		})();

		return () => {
			cleanup.forEach((f) => f());
			lenis?.destroy();
			scene?.dispose();
			document.documentElement.classList.remove('h-mode');
		};
	});
</script>

<svelte:head>
	<title>Pendi — every day has a shape</title>
	<meta
		name="description"
		content="Scroll through a day with Pendi: dawn to night, energy peaks to rainy rescues — a planner that fits how you actually feel."
	/>
	<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
	<meta property="og:title" content="Pendi — every day has a shape" />
	<meta property="og:description" content="Scroll through a day. Dawn to night. Yours." />
</svelte:head>

<canvas bind:this={skyCanvas} class="sky" aria-hidden="true"></canvas>
<div class="grain" aria-hidden="true"></div>
<div bind:this={cursorDot} class="cursor-dot" aria-hidden="true"></div>
<div bind:this={cursorHalo} class="cursor-halo" aria-hidden="true"></div>

<!-- Fixed chrome -->
<!-- 1fr | auto | 1fr: the clock's digit widths can breathe all they want —
     the logo stays pinned left and the button pinned right regardless. -->
<header
	class="fixed inset-x-0 top-0 z-50 grid grid-cols-[1fr_auto_1fr] items-center px-5 py-4 sm:px-10"
>
	<a href="/" class="col-start-1 justify-self-start font-display text-xl font-semibold" style="color: var(--ink)">
		Pendi
	</a>
	<span
		bind:this={clockEl}
		class="clock font-display col-start-2 justify-self-center text-center text-xl font-medium sm:text-2xl"
		style="color: var(--ink)"
	>
		05:30
	</span>
	<a
		bind:this={headerCta}
		href={APP_URL}
		class="col-start-3 justify-self-end rounded-full px-4 py-2 text-sm font-medium backdrop-blur"
		style="background: var(--veil); color: var(--ink)"
	>
		Open the app
	</a>
</header>

<!-- Desktop timeline ruler: the whole day, the energy line, and where you are in it. -->
<div class="ruler" aria-hidden="true">
	<svg viewBox="0 0 1000 130" class="w-full" preserveAspectRatio="none" style="height: 86px">
		<path
			bind:this={rulerCurve}
			d="M0,100 C 100,105 200,30 300,26 S 440,78 500,80 S 660,42 730,46 S 920,95 1000,105"
			fill="none"
			stroke="var(--accent)"
			stroke-width="2.5"
			opacity="0.85"
		/>
		<line x1="0" y1="124" x2="1000" y2="124" stroke="var(--ink-soft)" stroke-width="1" opacity="0.5" />
		{#each HOURS as h (h)}
			<line x1={xOf(h)} y1="118" x2={xOf(h)} y2="130" stroke="var(--ink-soft)" stroke-width="1" />
		{/each}
	</svg>
	<div class="relative -mt-1 h-4 text-[10px]" style="color: var(--ink-soft)">
		{#each HOURS as h (h)}
			<span class="absolute -translate-x-1/2" style="left: {dayOf(h) * 100}%">
				{String(h).padStart(2, '0')}:00
			</span>
		{/each}
	</div>
	<div bind:this={rulerMarker} class="ruler-marker" style="left: 0%">
		<span
			bind:this={rulerTime}
			class="font-display block rounded-full px-2 py-0.5 text-xs font-semibold backdrop-blur"
			style="background: var(--veil); color: var(--ink)"
		>
			05:30
		</span>
		<span
			class="mx-auto mt-1 block size-2.5 rounded-full"
			style="background: var(--accent); box-shadow: 0 0 12px var(--accent)"
		></span>
	</div>
</div>

<main bind:this={stage} class="stage">
	<div bind:this={track} class="track">
		<!-- 05:30 — dawn -->
		<section class="panel flex flex-col items-center justify-center px-5">
			<p class="mb-5 text-sm tracking-[0.3em] uppercase" style="color: var(--ink-soft)">
				05:30 · before the city wakes
			</p>
			<h1
				bind:this={heroH}
				class="font-display max-w-5xl text-center text-[13vw] leading-[0.95] font-semibold tracking-tight lg:text-[7.5vw]"
				style="color: var(--ink)"
			>
				Every day has a shape.
			</h1>
			<p class="mt-8 max-w-md text-center text-lg" style="color: var(--ink-soft)">
				Pendi helps you shape yours — and adjusts when life does.
			</p>
			<!-- No instructions — a ping plus a falling dash point the way down. -->
			<div class="mt-14 flex flex-col items-center" aria-hidden="true">
				<div class="relative flex size-10 items-center justify-center">
					<span
						class="absolute inline-flex size-full animate-ping rounded-full motion-reduce:hidden"
						style="background: var(--accent); opacity: 0.3"
					></span>
					<span
						class="absolute inline-flex size-6 animate-ping rounded-full motion-reduce:hidden"
						style="background: var(--accent); opacity: 0.25; animation-delay: 0.6s"
					></span>
					<span class="relative inline-flex size-2.5 rounded-full" style="background: var(--accent)"></span>
				</div>
				<div class="relative mt-1 h-10 w-px overflow-hidden">
					<span class="absolute inset-0" style="background: var(--ink-soft); opacity: 0.25"></span>
					<span class="cue-drip absolute top-0 h-4 w-px" style="background: var(--accent)"></span>
				</div>
			</div>
		</section>

		<!-- 08:00 — the timetable breaks -->
		<section class="panel flex items-center justify-center overflow-hidden px-5">
			<div bind:this={ttBox} class="absolute flex flex-col gap-2 opacity-75" aria-hidden="true">
				{#each TIMETABLE as [t, label] (t)}
					<div
						class="tt-row flex w-64 items-center gap-3 rounded-lg border px-4 py-2.5 text-sm sm:w-80"
						style="border-color: var(--ink-soft); background: var(--veil); color: var(--ink)"
					>
						<span class="tabular-nums opacity-60">{t}</span>
						<span class="font-medium">{label}</span>
					</div>
				{/each}
			</div>
			<h2
				bind:this={ttH}
				class="font-display relative text-center text-[11vw] leading-[1.04] font-semibold lg:text-[5.5vw]"
				style="color: var(--ink)"
			>
				A day is not a timetable.
			</h2>
		</section>

		<!-- 10:30 — the peak -->
		<section class="panel flex flex-col items-center justify-center px-5">
			<h2
				bind:this={peakH}
				class="font-display text-center text-[10vw] leading-[1.02] font-semibold lg:text-[5vw]"
				style="color: var(--ink)"
			>
				Deep work, where your mind peaks.
			</h2>
			<svg viewBox="0 0 900 260" class="mt-10 w-[92vw] max-w-4xl" fill="none" aria-hidden="true">
				<path
					bind:this={peakPath}
					d="M10 220 C 140 240, 180 70, 300 60 S 480 150, 580 170 S 760 90, 890 130"
					stroke="var(--accent)"
					stroke-width="5"
					stroke-linecap="round"
				/>
				<circle bind:this={peakDot} cx="10" cy="220" r="9" fill="var(--accent)" />
			</svg>
			<p class="mt-6 text-center text-sm" style="color: var(--ink-soft)">
				A two-process circadian model decides — not a template.
			</p>
		</section>

		<!-- 14:00 — the dip -->
		<section class="panel flex flex-col items-center justify-center px-5">
			<h2
				bind:this={dipH}
				class="font-display text-center text-[11vw] leading-none font-semibold lg:text-[6.5vw]"
				style="color: var(--ink)"
			>
				The 2pm dip is real.
			</h2>
			<p class="mt-16 text-center text-sm" style="color: var(--ink-soft)">
				So nothing demanding lives there. Ever.
			</p>
		</section>

		<!-- 16:30 — rain -->
		<section class="panel flex flex-col items-center justify-center overflow-hidden px-5">
			<h2
				bind:this={rainH}
				class="font-display text-center text-[10vw] leading-[1.02] font-semibold lg:text-[5vw]"
				style="color: var(--ink)"
			>
				Pendi moves your run before the first drop.*
			</h2>
			<div class="relative mt-12 h-44 w-full max-w-xl sm:h-32">
				<div
					bind:this={runCard}
					class="absolute left-1/2 flex w-max max-w-[88vw] -translate-x-1/2 items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-medium backdrop-blur sm:gap-3 sm:px-6 sm:py-4 sm:text-lg sm:whitespace-nowrap"
					style="border-color: var(--ink-soft); background: var(--veil); color: var(--ink)"
				>
					🏃 Evening run <span class="text-xs line-through opacity-60 sm:text-sm">17:30</span>
				</div>
				<div
					bind:this={saberCard}
					class="absolute top-20 left-1/2 flex w-max max-w-[88vw] -translate-x-1/2 items-center gap-2 rounded-2xl border px-4 py-3 text-sm font-medium backdrop-blur sm:top-16 sm:gap-3 sm:px-6 sm:py-4 sm:text-lg sm:whitespace-nowrap"
					style="border-color: var(--accent); background: var(--veil); color: var(--ink)"
				>
					🏸 Indoor badminton — same cardio, dry <span class="text-xs opacity-70 sm:text-sm">17:30</span>
				</div>
			</div>
		</section>

		<!-- 18:30 — the circle -->
		<section class="panel flex flex-col items-center justify-center px-5">
			<h2
				bind:this={socialH}
				class="font-display text-center text-[10vw] leading-[1.02] font-semibold lg:text-[5vw]"
				style="color: var(--ink)"
			>
				Free at the same time. Finally.
			</h2>
			<div class="relative mt-10 w-full max-w-2xl" aria-hidden="true">
				<!-- The row ALL THREE share lights up beneath the columns. -->
				<div
					bind:this={freeGlow}
					class="absolute -inset-x-2 rounded-2xl"
					style="top: calc(1.75rem + {FREE_ROW} * (2.9rem + 0.5rem)); height: 2.9rem; background: var(--accent); opacity: 0.22; box-shadow: 0 0 36px var(--accent)"
				></div>
				<div class="relative grid grid-cols-3 gap-3 sm:gap-6">
					<div bind:this={colA} class="flex flex-col gap-2">
						<p class="h-5 text-center text-xs tracking-widest uppercase" style="color: var(--ink-soft)">
							{SQUAD[0].name}
						</p>
						{#each SQUAD[0].slots as slot, i (i)}
							<div
								class="flex h-[2.9rem] items-center justify-center rounded-xl border px-2 text-center text-xs backdrop-blur sm:text-sm"
								style="border-color: {slot === 'free' ? 'var(--accent)' : 'var(--ink-soft)'}; background: var(--veil); color: var(--ink); opacity: {slot === 'free' ? 1 : 0.55}"
							>
								{slot === 'free' ? (i === FREE_ROW ? '21:00 — free' : 'free') : slot}
							</div>
						{/each}
					</div>
					<div bind:this={colB} class="flex flex-col gap-2">
						<p class="h-5 text-center text-xs tracking-widest uppercase" style="color: var(--ink-soft)">
							{SQUAD[1].name}
						</p>
						{#each SQUAD[1].slots as slot, i (i)}
							<div
								class="flex h-[2.9rem] items-center justify-center rounded-xl border px-2 text-center text-xs backdrop-blur sm:text-sm"
								style="border-color: {slot === 'free' ? 'var(--accent)' : 'var(--ink-soft)'}; background: var(--veil); color: var(--ink); opacity: {slot === 'free' ? 1 : 0.55}"
							>
								{slot === 'free' ? (i === FREE_ROW ? '21:00 — free' : 'free') : slot}
							</div>
						{/each}
					</div>
					<div bind:this={colC} class="flex flex-col gap-2">
						<p class="h-5 text-center text-xs tracking-widest uppercase" style="color: var(--ink-soft)">
							{SQUAD[2].name}
						</p>
						{#each SQUAD[2].slots as slot, i (i)}
							<div
								class="flex h-[2.9rem] items-center justify-center rounded-xl border px-2 text-center text-xs backdrop-blur sm:text-sm"
								style="border-color: {slot === 'free' ? 'var(--accent)' : 'var(--ink-soft)'}; background: var(--veil); color: var(--ink); opacity: {slot === 'free' ? 1 : 0.55}"
							>
								{slot === 'free' ? (i === FREE_ROW ? '21:00 — free' : 'free') : slot}
							</div>
						{/each}
					</div>
				</div>
			</div>
			<div
				bind:this={meetChip}
				class="mt-8 flex items-center gap-3 rounded-2xl border px-6 py-4 text-base font-medium backdrop-blur sm:text-lg"
				style="border-color: var(--accent); background: var(--veil); color: var(--ink)"
			>
				🎮 Co-op night, 21:00 — proposed. It lands when all three say yes.
			</div>
			<p class="mt-5 max-w-xl text-center text-sm" style="color: var(--ink-soft)">
				Free/busy is shared only with friends you approve, for a window you choose — an evening,
				a month, or forever. Never what you're doing. Never why.
			</p>
		</section>

		<!-- 20:00 — the overlap -->
		<section class="panel flex flex-col items-center justify-center overflow-hidden px-5">
			<p class="mb-6 text-sm tracking-[0.3em] uppercase" style="color: var(--ink-soft)">20:00</p>
			<div class="flex w-full max-w-3xl items-stretch justify-center gap-3">
				<div
					bind:this={lapLeft}
					class="flex-1 rounded-3xl border p-6 backdrop-blur sm:p-8"
					style="border-color: var(--ink-soft); background: var(--veil); color: var(--ink)"
				>
					<p class="text-xs opacity-70">20:00 – 20:45</p>
					<p class="font-display mt-1 text-2xl font-semibold sm:text-4xl">Dinner 🍜</p>
				</div>
				<div
					bind:this={lapRight}
					class="flex-1 rounded-3xl border p-6 backdrop-blur sm:p-8"
					style="border-color: var(--accent); background: var(--veil); color: var(--ink)"
				>
					<p class="text-xs opacity-70">20:00 – 20:24</p>
					<p class="font-display mt-1 text-2xl font-semibold sm:text-4xl">Episode 12 📺</p>
				</div>
			</div>
			<h2
				bind:this={lapCap}
				class="font-display mt-10 text-center text-[8vw] leading-tight font-semibold lg:text-[3.5vw]"
				style="color: var(--ink)"
			>
				At the same time. On purpose.
			</h2>
			<p class="mt-3 text-center text-sm" style="color: var(--ink-soft)">
				Overlaps aren’t conflicts. They’re how evenings actually work.
			</p>
		</section>

		<!-- 22:00 — night -->
		<section bind:this={nightSec} class="panel flex flex-col items-center justify-center px-5">
			<h2
				data-night
				class="font-display text-center text-[10vw] leading-[1.05] font-semibold lg:text-[5vw]"
				style="color: var(--ink)"
			>
				No streaks. No guilt.
			</h2>
			<p data-night class="font-display mt-4 text-2xl sm:text-3xl" style="color: var(--ink-soft)">
				Just tomorrow.
			</p>
		</section>

	</div>
</main>

<!-- 23:00 — the close. Vertical on every device: after the day runs out
     left-to-right, the night settles downward. -->
<section bind:this={ctaSec} class="relative flex min-h-[140svh] flex-col items-center justify-center px-5">
	<div class="marquee-wrap w-full overflow-hidden py-6 opacity-60" aria-hidden="true">
		<div class="marquee-track gap-8 text-sm tracking-widest uppercase" style="color: var(--ink-soft)">
			{#each Array(4) as _, rep (rep)}
				<span class="flex shrink-0 gap-8 pr-8">
					<span>energy-aware</span><span>·</span><span>weather-true</span><span>·</span>
					<span>backlog-sized</span><span>·</span><span>overlap-friendly</span><span>·</span>
					<span>research-grounded</span><span>·</span><span>guilt-free</span><span>·</span>
				</span>
			{/each}
		</div>
	</div>
	<div bind:this={ctaWrap} class="my-10 p-10">
		<a
			bind:this={ctaBtn}
			href={APP_URL}
			class="font-display inline-block rounded-full px-12 py-6 text-2xl font-semibold sm:text-3xl"
			style="background: var(--accent); color: oklch(0.99 0.012 75); box-shadow: 0 24px 80px -24px var(--accent)"
		>
			Open Pendi
		</a>
	</div>
	<p class="text-center text-sm" style="color: var(--ink-soft)">
		app.pendi.io — a day actually worth living.
	</p>
	<p class="mt-10 max-w-xl px-5 text-center text-xs leading-relaxed" style="color: var(--ink-soft)">
		*Everyday planning is fully algorithmic and runs with your data on your device. For
		adjustments like the rainy-day swap, Pendi can ask an AI model — local or online, your
		choice — and it only ever does so with your approval. Recommendations and replacements
		draw only on what you've chosen to share with Pendi — never anything else.
	</p>
</section>
