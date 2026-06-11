<script lang="ts">
	import { onMount } from 'svelte';
	import type { DayScene } from '$lib/scene';

	const APP_URL = 'https://app.pendi.io';

	let skyCanvas: HTMLCanvasElement;
	let clockEl: HTMLElement;
	let cursorDot: HTMLElement;
	let cursorHalo: HTMLElement;
	let heroH: HTMLElement;
	let gridSec: HTMLElement;
	let gridBox: HTMLElement;
	let gridH: HTMLElement;
	let peakSec: HTMLElement;
	let peakPath: SVGPathElement;
	let peakDot: SVGCircleElement;
	let peakH: HTMLElement;
	let dipSec: HTMLElement;
	let dipH: HTMLElement;
	let rainSec: HTMLElement;
	let runCard: HTMLElement;
	let saberCard: HTMLElement;
	let rainH: HTMLElement;
	let lapSec: HTMLElement;
	let lapLeft: HTMLElement;
	let lapRight: HTMLElement;
	let lapCap: HTMLElement;
	let nightSec: HTMLElement;
	let ctaBtn: HTMLElement;
	let ctaWrap: HTMLElement;

	/** Wrap a heading's words/chars in spans; returns the char elements. */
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

	const fmtClock = (p: number): string => {
		const min = Math.round(5 * 60 + p * 18 * 60); // 05:00 → 23:00
		return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
	};

	onMount(() => {
		let scene: DayScene | undefined;
		let lenis: { destroy(): void } | undefined;
		let cleanupFns: (() => void)[] = [];
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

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
				// A calm, still mid-morning for reduced motion; content stays static.
				scene.setDay(0.28);
				clockEl.textContent = '09:30';
				return;
			}

			// ── Butter scroll ──────────────────────────────────────────────────
			const { default: Lenis } = await import('lenis');
			const l = new Lenis({ lerp: 0.1 });
			lenis = l;
			l.on('scroll', ScrollTrigger.update);
			gsap.ticker.add((t) => l.raf(t * 1000));
			gsap.ticker.lagSmoothing(0);

			// ── Master: scroll → time of day, sky, ink, rain ───────────────────
			const root = document.documentElement;
			ScrollTrigger.create({
				start: 0,
				end: () => document.body.scrollHeight - innerHeight,
				scrub: true,
				onUpdate(self) {
					const p = self.progress;
					scene?.setDay(p);
					clockEl.textContent = fmtClock(p);
					// Rain owns the window around the storm beat.
					const rain =
						Math.min(1, Math.max(0, (p - 0.5) / 0.045)) *
						Math.min(1, Math.max(0, (0.66 - p) / 0.045));
					scene?.setRain(Math.min(1, rain * 1.4));
					// Ink flips to warm white past golden hour.
					const dark = p > 0.585;
					root.style.setProperty('--ink', dark ? 'oklch(0.94 0.012 80)' : 'oklch(0.22 0.02 60)');
					root.style.setProperty(
						'--ink-soft',
						dark ? 'oklch(0.94 0.012 80 / 0.62)' : 'oklch(0.22 0.02 60 / 0.66)'
					);
					root.style.setProperty(
						'--veil',
						dark ? 'oklch(0.16 0.02 70 / 0.42)' : 'oklch(0.99 0.01 80 / 0.5)'
					);
				}
			});

			// ── Hero: title rises char by char at dawn ─────────────────────────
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

			// ── The grid breaks (your day isn't a spreadsheet) ─────────────────
			const cells = Array.from(gridBox.children) as HTMLElement[];
			gsap
				.timeline({
					scrollTrigger: { trigger: gridSec, start: 'top top', end: '+=130%', scrub: 0.6, pin: true }
				})
				.to(cells, {
					x: () => gsap.utils.random(-360, 360),
					y: () => gsap.utils.random(-260, 260),
					rotation: () => gsap.utils.random(-70, 70),
					opacity: 0,
					stagger: { each: 0.012, from: 'random' },
					ease: 'power2.in'
				})
				.from(
					split(gridH),
					{ yPercent: 110, opacity: 0, stagger: 0.025, ease: 'power3.out' },
					'<35%'
				);

			// ── Energy peak: the curve draws, a marker rides it ────────────────
			const len = peakPath.getTotalLength();
			peakPath.style.strokeDasharray = `${len}`;
			peakPath.style.strokeDashoffset = `${len}`;
			gsap
				.timeline({
					scrollTrigger: { trigger: peakSec, start: 'top top', end: '+=160%', scrub: 0.6, pin: true }
				})
				.to(peakPath, { strokeDashoffset: 0, ease: 'none', duration: 1 })
				.to(
					{ t: 0 },
					{
						t: 1,
						ease: 'none',
						duration: 1,
						onUpdate() {
							const pt = peakPath.getPointAtLength(len * (this.targets()[0] as { t: number }).t);
							peakDot.setAttribute('cx', String(pt.x));
							peakDot.setAttribute('cy', String(pt.y));
						}
					},
					'<'
				)
				.from(split(peakH), { yPercent: 110, opacity: 0, stagger: 0.03 }, '<25%');

			// ── The dip: typography sags ───────────────────────────────────────
			const dipChars = split(dipH);
			gsap
				.timeline({
					scrollTrigger: { trigger: dipSec, start: 'top top', end: '+=130%', scrub: 0.6, pin: true }
				})
				.from(dipChars, { opacity: 0, yPercent: 60, stagger: 0.02 })
				.to(dipChars, {
					y: (i) => 14 + (i % 4) * 16,
					rotation: (i) => (i % 2 ? 5 : -4),
					fontWeight: 320,
					opacity: 0.7,
					stagger: { each: 0.02, from: 'center' },
					ease: 'sine.inOut'
				});

			// ── Rain: the run gets rescued ─────────────────────────────────────
			gsap
				.timeline({
					scrollTrigger: { trigger: rainSec, start: 'top top', end: '+=160%', scrub: 0.6, pin: true }
				})
				.from(split(rainH), { yPercent: 110, opacity: 0, stagger: 0.025 })
				.from(runCard, { y: 40, opacity: 0 }, '<40%')
				.to(runCard, { rotation: -7, y: 130, opacity: 0.15, ease: 'power2.in' }, '+=0.15')
				.from(saberCard, { y: 80, opacity: 0, scale: 0.9, ease: 'back.out(1.6)' }, '<45%');

			// ── The overlap: dinner docks with the episode ─────────────────────
			gsap
				.timeline({
					scrollTrigger: { trigger: lapSec, start: 'top top', end: '+=150%', scrub: 0.6, pin: true }
				})
				.from(lapLeft, { xPercent: -160, rotation: -10, ease: 'power2.out' })
				.from(lapRight, { xPercent: 160, rotation: 10, ease: 'power2.out' }, '<')
				.from(lapCap, { opacity: 0, y: 30 }, '>-0.15');

			// ── Night: quiet stars, soft promise ───────────────────────────────
			gsap.from(nightSec.querySelectorAll('[data-night]'), {
				scrollTrigger: { trigger: nightSec, start: 'top 70%', end: 'top 20%', scrub: 0.6 },
				opacity: 0,
				y: 50,
				stagger: 0.12
			});

			// ── Cursor + magnetic CTA ──────────────────────────────────────────
			const haloX = gsap.quickTo(cursorHalo, 'x', { duration: 0.35, ease: 'power3' });
			const haloY = gsap.quickTo(cursorHalo, 'y', { duration: 0.35, ease: 'power3' });
			const onMove = (e: PointerEvent) => {
				if (e.pointerType !== 'mouse') return;
				cursorDot.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
				haloX(e.clientX);
				haloY(e.clientY);
				const overLink = (e.target as HTMLElement).closest('a, button') !== null;
				document.body.classList.toggle('cursor-grow', overLink);
			};
			addEventListener('pointermove', onMove);
			cleanupFns.push(() => removeEventListener('pointermove', onMove));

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
			cleanupFns.push(() => removeEventListener('pointermove', onMag));

			ScrollTrigger.refresh();
		})();

		return () => {
			cleanupFns.forEach((f) => f());
			lenis?.destroy();
			scene?.dispose();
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
<header class="fixed inset-x-0 top-0 z-50 flex items-center justify-between px-5 py-4 sm:px-10">
	<a href="/" class="font-display text-xl font-semibold" style="color: var(--ink)">Pendi</a>
	<div class="flex items-center gap-4">
		<span bind:this={clockEl} class="clock font-display text-xl font-medium sm:text-2xl" style="color: var(--ink)">
			05:00
		</span>
		<a
			href={APP_URL}
			class="rounded-full px-4 py-2 text-sm font-medium backdrop-blur"
			style="background: var(--veil); color: var(--ink)"
		>
			Open the app
		</a>
	</div>
</header>

<main>
	<!-- 05:00 — dawn -->
	<section class="relative flex min-h-[150svh] flex-col items-center justify-start pt-[26svh]">
		<p class="mb-5 text-sm tracking-[0.3em] uppercase" style="color: var(--ink-soft)">
			05:00 · before the city wakes
		</p>
		<h1
			bind:this={heroH}
			class="font-display max-w-5xl px-5 text-center text-[13vw] leading-[0.95] font-semibold tracking-tight sm:text-[8vw]"
			style="color: var(--ink)"
		>
			Every day has a shape.
		</h1>
		<p class="mt-8 max-w-md px-5 text-center text-lg" style="color: var(--ink-soft)">
			Scroll through one. Pendi is the planner that knows yours.
		</p>
		<div class="mt-14 flex flex-col items-center gap-2" style="color: var(--ink-soft)" aria-hidden="true">
			<span class="text-xs tracking-widest uppercase">scroll</span>
			<span class="block h-10 w-px animate-pulse" style="background: var(--ink-soft)"></span>
		</div>
	</section>

	<!-- 08:00 — the grid breaks -->
	<section bind:this={gridSec} class="relative flex min-h-svh items-center justify-center overflow-hidden">
		<div bind:this={gridBox} class="absolute grid grid-cols-5 gap-2 opacity-70" aria-hidden="true">
			{#each Array(25) as _, i (i)}
				<div
					class="h-14 w-20 rounded-md border sm:h-16 sm:w-28"
					style="border-color: var(--ink-soft); background: var(--veil)"
				></div>
			{/each}
		</div>
		<h2
			bind:this={gridH}
			class="font-display relative px-5 text-center text-[11vw] leading-none font-semibold sm:text-[6.5vw]"
			style="color: var(--ink)"
		>
			Yours isn’t a grid.
		</h2>
	</section>

	<!-- 10:00 — the peak -->
	<section bind:this={peakSec} class="relative flex min-h-svh flex-col items-center justify-center">
		<h2
			bind:this={peakH}
			class="font-display px-5 text-center text-[10vw] leading-[1.02] font-semibold sm:text-[5.5vw]"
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
		<p class="mt-6 px-5 text-center text-sm" style="color: var(--ink-soft)">
			A two-process circadian model decides — not a template.
		</p>
	</section>

	<!-- 14:00 — the dip -->
	<section bind:this={dipSec} class="relative flex min-h-svh items-center justify-center">
		<h2
			bind:this={dipH}
			class="font-display px-5 text-center text-[11vw] leading-none font-semibold sm:text-[7vw]"
			style="color: var(--ink)"
		>
			The 2pm dip is real.
		</h2>
		<p class="absolute bottom-[18svh] px-5 text-center text-sm" style="color: var(--ink-soft)">
			So nothing demanding lives there. Ever.
		</p>
	</section>

	<!-- 16:00 — rain -->
	<section bind:this={rainSec} class="relative flex min-h-svh flex-col items-center justify-center">
		<h2
			bind:this={rainH}
			class="font-display px-5 text-center text-[10vw] leading-[1.02] font-semibold sm:text-[5.5vw]"
			style="color: var(--ink)"
		>
			It moved your run before the first drop.
		</h2>
		<div class="relative mt-12 h-28">
			<div
				bind:this={runCard}
				class="absolute left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-2xl border px-6 py-4 text-lg font-medium backdrop-blur"
				style="border-color: var(--ink-soft); background: var(--veil); color: var(--ink)"
			>
				🏃 Evening run <span class="text-sm line-through opacity-60">17:30</span>
			</div>
			<div
				bind:this={saberCard}
				class="absolute top-16 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-2xl border px-6 py-4 text-lg font-medium whitespace-nowrap backdrop-blur"
				style="border-color: var(--accent); background: var(--veil); color: var(--ink)"
			>
				🥽 Beat Saber — cardio, indoors <span class="text-sm opacity-70">17:30</span>
			</div>
		</div>
	</section>

	<!-- 20:00 — the overlap -->
	<section bind:this={lapSec} class="relative flex min-h-svh flex-col items-center justify-center overflow-hidden">
		<p class="mb-6 text-sm tracking-[0.3em] uppercase" style="color: var(--ink-soft)">20:00</p>
		<div class="flex w-full max-w-3xl items-stretch justify-center gap-3 px-5">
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
			class="font-display mt-10 px-5 text-center text-[8vw] leading-tight font-semibold sm:text-[4vw]"
			style="color: var(--ink)"
		>
			At the same time. On purpose.
		</h2>
		<p class="mt-3 px-5 text-center text-sm" style="color: var(--ink-soft)">
			Overlaps aren’t conflicts. They’re how evenings actually work.
		</p>
	</section>

	<!-- 22:30 — night -->
	<section bind:this={nightSec} class="relative flex min-h-[120svh] flex-col items-center justify-center">
		<h2
			data-night
			class="font-display px-5 text-center text-[10vw] leading-[1.05] font-semibold sm:text-[5.5vw]"
			style="color: var(--ink)"
		>
			No streaks. No guilt.
		</h2>
		<p data-night class="font-display mt-4 text-2xl sm:text-3xl" style="color: var(--ink-soft)">
			Just tomorrow.
		</p>
	</section>

	<!-- 23:00 — sleep / CTA -->
	<section class="relative flex min-h-svh flex-col items-center justify-center">
		<div class="w-full overflow-hidden py-6 opacity-60" aria-hidden="true">
			<div class="marquee-track gap-8 text-sm tracking-widest uppercase" style="color: var(--ink-soft)">
				{#each Array(2) as _, half (half)}
					<span class="flex shrink-0 gap-8">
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
		<p class="px-5 text-center text-sm" style="color: var(--ink-soft)">
			app.pendi.io — a day actually worth living.
		</p>
	</section>
</main>
