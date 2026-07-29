<script lang="ts">
	// The product, miniaturized: a day that assembles itself. Energy curve
	// draws in, blocks stagger on, a drizzle band sits where the rain will be,
	// and dinner runs side-by-side with an episode: overlap as a feature.
	// Pointer tilt is ~20 lines of rAF; no animation library earns its bytes here.
	//
	// Both the measure and the write happen inside the rAF callback, and that
	// ordering is the whole point. Reading getBoundingClientRect() in the
	// pointermove handler instead forces a synchronous layout every time the
	// pointer moves: the previous frame's setProperty dirtied layout, so the read
	// cannot be answered from the last computed geometry and the browser has to
	// recompute it on the spot. Pointermove fires far more often than the display
	// refreshes, so that is several forced layouts per frame, and it showed up as
	// tens of milliseconds of reflow in the field data. Inside rAF the browser has
	// already laid out for this frame, so the read is free and the write only
	// dirties the next one.
	let card: HTMLElement | null = $state(null);
	let raf = 0;
	let pointer = { x: 0, y: 0 };

	function tilt(e: PointerEvent) {
		if (!card || e.pointerType !== 'mouse') return;
		pointer = { x: e.clientX, y: e.clientY };
		if (raf) return;
		raf = requestAnimationFrame(() => {
			raf = 0;
			if (!card) return;
			const r = card.getBoundingClientRect();
			const x = (pointer.x - r.left) / r.width - 0.5;
			const y = (pointer.y - r.top) / r.height - 0.5;
			card.style.setProperty('--rx', `${(-y * 4).toFixed(2)}deg`);
			card.style.setProperty('--ry', `${(x * 6).toFixed(2)}deg`);
		});
	}
	function rest() {
		cancelAnimationFrame(raf);
		raf = 0;
		card?.style.setProperty('--rx', '0deg');
		card?.style.setProperty('--ry', '0deg');
	}

	const blocks = [
		{ t: '07:30', title: 'Gentle start', kind: 'movement', row: 1, d: 500 },
		{ t: '09:00', title: 'Deep work', kind: 'work', row: 2, span: 2, d: 650 },
		{ t: '13:30', title: 'Walk before the 16:00 drizzle', kind: 'movement', row: 4, d: 800 },
		{ t: '17:00', title: 'Piano', kind: 'personal', row: 6, d: 950 }
	];
</script>

<div
	bind:this={card}
	onpointermove={tilt}
	onpointerleave={rest}
	class="hero-card relative w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-[0_24px_80px_-32px_oklch(0.3_0.05_55/0.35)]"
	style="transform: perspective(900px) rotateX(var(--rx, 0deg)) rotateY(var(--ry, 0deg))"
	aria-hidden="true"
>
	<div class="mb-4 flex items-center justify-between">
		<div>
			<p class="text-[11px] text-muted-foreground">Thursday</p>
			<p class="font-display text-lg font-semibold">A day that fits</p>
		</div>
		<span
			class="rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-medium text-primary-strong"
		>
			31°C · clear
		</span>
	</div>

	<div class="relative grid grid-cols-[34px_1fr] gap-3">
		<!-- Energy curve, drawing itself along the rail like in the app. -->
		<svg viewBox="0 0 34 320" class="h-full w-[34px]" fill="none">
			<path
				class="draw-path"
				d="M17 6 C 30 40, 28 70, 22 96 S 8 150, 14 180 S 30 240, 24 270 S 14 300, 16 314"
				stroke="var(--primary)"
				stroke-width="2.5"
				stroke-linecap="round"
			/>
			<circle cx="22" cy="96" r="3.5" fill="var(--primary)">
				<animate attributeName="opacity" values="1;0.35;1" dur="2.6s" repeatCount="indefinite" />
			</circle>
		</svg>

		<div class="relative grid auto-rows-[40px] gap-1.5">
			<!-- Drizzle band: weather lives on the timeline. -->
			<div
				class="block-in pointer-events-none absolute inset-x-0 rounded-lg"
				style="--d: 1150ms; top: 208px; height: 56px; background: oklch(0.62 0.08 235 / 0.1); border-left: 2px solid oklch(0.62 0.1 235 / 0.45)"
			>
				<span
					class="absolute top-1 left-2 flex items-center gap-1 text-[10px] text-muted-foreground"
				>
					<svg
						width="10"
						height="10"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
					>
						<path d="M20 16.6A5 5 0 0 0 18 7h-1.3A8 8 0 1 0 4 15.3" />
						<path d="M8 19v2M12 20v2M16 19v2" />
					</svg>
					Drizzle 16:00
				</span>
			</div>

			{#each blocks as b (b.t)}
				<div
					class="block-in flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 text-xs"
					style="--d: {b.d}ms; grid-row: {b.row} / span {b.span ??
						1}; border-left: 2px solid var(--kind-{b.kind})"
				>
					<span class="text-[10px] text-muted-foreground tabular-nums">{b.t}</span>
					<span class="truncate font-medium">{b.title}</span>
				</div>
			{/each}

			<!-- The punchline: dinner and the episode, side by side, on purpose. -->
			<div class="grid grid-cols-2 gap-1.5" style="grid-row: 7">
				<div
					class="block-in flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 text-xs"
					style="--d: 1300ms; border-left: 2px solid var(--kind-meal)"
				>
					<span class="text-[10px] text-muted-foreground tabular-nums">20:00</span>
					<span class="truncate font-medium">Dinner</span>
				</div>
				<div
					class="block-in flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 text-xs"
					style="--d: 1420ms; border-left: 2px solid var(--kind-personal)"
				>
					<span class="text-[10px] text-muted-foreground tabular-nums">20:00</span>
					<span class="truncate font-medium">Ep 12 🍜</span>
				</div>
			</div>

			<div
				class="block-in flex items-center gap-2 rounded-xl border border-border bg-background/60 px-3 text-xs"
				style="--d: 1540ms; grid-row: 8; border-left: 2px solid var(--kind-rest)"
			>
				<span class="text-[10px] text-muted-foreground tabular-nums">22:00</span>
				<span class="truncate font-medium">Wind down</span>
			</div>
		</div>
	</div>

	<p class="block-in mt-4 text-center text-[11px] text-muted-foreground" style="--d: 1700ms">
		watch while you eat. Overlaps are a feature.
	</p>
</div>
