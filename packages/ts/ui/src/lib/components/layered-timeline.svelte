<script module lang="ts">
	import type { EnergyLevel, GoalCategory, NatureTag, TimeKind } from '@pendi/types';
	import type { BlockPrecision } from '$lib/internal/precision.js';

	/**
	 * One thing on the timeline, at whatever scale. A commitment, an allocation
	 * inside it, a project session, a step: the primitive does not care which,
	 * because depth is the only difference between them.
	 */
	export interface LayeredNode {
		/** Stable id. Another node's `parentUid` points at this. */
		uid: string;
		/** The container this node declares. A hint: containment also derives
		 *  from time, and degrades to a sibling when this is stale or missing. */
		parentUid?: string;
		title: string;
		/** Minutes from midnight. */
		startMin: number;
		endMin: number;
		kind?: TimeKind;
		energy?: EnergyLevel;
		category?: GoalCategory;
		/** Explicit granularity. Absent falls back to the register (`natures`). */
		precision?: BlockPrecision;
		natures?: NatureTag[];
		/** A short fact for the right of the bar, e.g. "3 steps" or "2 left". */
		meta?: string;
		/** Finished. Rendered quietly, never as a score. */
		done?: boolean;
		/** Waiting on something, named. */
		blockedBy?: string;
	}
</script>

<script lang="ts">
	import { MediaQuery } from 'svelte/reactivity';
	import { fmtClock } from '@pendi/types';
	import { Check, ChevronLeft, ChevronRight, Hourglass, Layers } from '@lucide/svelte';
	import { cn } from '$lib/utils.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { ENERGY_BORDER, GOAL_ICON, KIND_CLASS, KIND_ICON } from '$lib/internal/activity-style.js';
	import { packGeometry, resolveContainment } from '$lib/internal/containment.js';
	// `BlockPrecision` is already imported by the module script above.
	import { resolvePrecision, windowFor, windowLabel } from '$lib/internal/precision.js';

	/**
	 * A timeline where DEPTH IS PROGRESSIVE DISCLOSURE.
	 *
	 * L0 the day frame → L1 the coarse declared time ("a nine-hour workday") →
	 * L2 the split within it → L3 the task list. One layer at a time on a phone,
	 * tap to descend; several at once where there is room. Nothing is dropped:
	 * everything not on screen is exactly one level away, and the trail at the
	 * top says where you are and takes you back.
	 *
	 * This is also the fix for a flattened Gantt: lanes explode because every
	 * scale is forced to one depth. Here each layer only ever draws its own
	 * container's children, so a row's lane count is bounded by what genuinely
	 * overlaps AT THAT SCALE.
	 */
	let {
		nodes,
		frame,
		frameLabel = 'The day',
		hour12 = false,
		layers,
		open = $bindable(null),
		onSelect,
		onMove,
		precisionOf,
		stepMin = 15,
		emptyLabel = 'Nothing declared here yet.'
	}: {
		nodes: LayeredNode[];
		/** L0: the day frame (wake → sleep). Defaults to the extent of `nodes`. */
		frame?: { startMin: number; endMin: number };
		frameLabel?: string;
		hour12?: boolean;
		/** How many layers to show at once. Default: 1 on a phone, 3 above it. */
		layers?: number;
		/** uid of the open container, `null` for the day frame. Bindable. */
		open?: string | null;
		/** A node with nothing inside it was tapped. */
		onSelect?: (node: LayeredNode) => void;
		/** Hold-to-engage drag finished. Absent = the timeline is read-only. */
		onMove?: (node: LayeredNode, startMin: number) => void;
		/** Override how a node's time granularity is decided. Default: the node's
		 *  own `precision`, falling back to its declared register
		 *  (`@pendi/ui/precision`). Same escape hatch `day-timeline` offers. */
		precisionOf?: (node: LayeredNode) => BlockPrecision;
		/** Grid the drag snaps to. */
		stepMin?: number;
		emptyLabel?: string;
	} = $props();

	/** Bars are the primary affordance of a mobile-first primitive, so they meet
	 *  the same ≥44px target DESIGN.md sets for navigation chrome. */
	const BAR_H = 44;
	const BAR_GAP = 4;
	/** Below this many pixels a bar shows its icon only; prose would be a lie. */
	const TITLE_PX = 56;
	const META_PX = 120;
	/** Minimum room one axis label needs before the next one may exist. */
	const TICK_PX = 58;

	const wide = new MediaQuery('(min-width: 640px)');
	const layerCount = $derived(Math.max(1, layers ?? (wide.current ? 3 : 1)));

	const hhmm = (min: number): string => fmtClock(Math.floor(min / 60) % 24, min % 60, hour12);

	// ── The tree ─────────────────────────────────────────────────────────────
	const containment = $derived(
		resolveContainment(
			nodes.map((n) => ({
				uid: n.uid,
				parentUid: n.parentUid,
				start: n.startMin,
				end: n.endMin
			})),
			// The trail already carries depth; the tree itself may be as deep as
			// the data is, because only one container's children are ever drawn.
			{ maxDepth: Number.MAX_SAFE_INTEGER }
		)
	);
	const indexOfUid = $derived(new Map(nodes.map((n, i) => [n.uid, i])));
	const precisions = $derived(
		nodes.map((n) => (precisionOf ? precisionOf(n) : resolvePrecision(n)))
	);

	const dayFrame = $derived.by(() => {
		if (frame) return frame;
		if (!nodes.length) return { startMin: 6 * 60, endMin: 22 * 60 };
		return {
			startMin: Math.min(...nodes.map((n) => n.startMin)),
			endMin: Math.max(...nodes.map((n) => n.endMin))
		};
	});

	/** Every node's own minutes. EVERYTHING geometric runs on these. */
	const nominal = $derived(
		nodes.map((n) => ({ start: n.startMin, end: Math.max(n.endMin, n.startMin) }))
	);
	/**
	 * The rough stretch a `window` node lives in, drawn as a halo behind its bar.
	 *
	 * It is deliberately NOT what lanes pack against — `packGeometry` takes the
	 * nominal spans, always (see internal/containment.ts). Pack the widened ones
	 * and a 19:00 guitar hour and a 20:30 film, which do not overlap by a single
	 * minute, come out as a two-lane conflict because their 30-minute-rounded
	 * windows touch: an invented clash between two leisure items, on the one
	 * register the whole rule exists to protect.
	 */
	const halos = $derived(
		nodes.map((n, i) => {
			if (precisions[i] !== 'window') return nominal[i];
			const p = containment.parent[i];
			const bounds =
				p == null
					? { start: dayFrame.startMin, end: dayFrame.endMin }
					: { start: nominal[p].start, end: nominal[p].end };
			return windowFor(nominal[i], { bounds });
		})
	);
	/** Sibling lane packing for the whole tree, on nominal spans. */
	const places = $derived(packGeometry(nominal, containment));

	/** The open container's ancestry, outermost first. `[]` = the day frame. */
	const trail = $derived.by(() => {
		let i = open == null ? undefined : indexOfUid.get(open);
		const out: number[] = [];
		// `resolveContainment` already cut any cycle, so the walk terminates; the
		// step budget is belt and braces against a malformed tree, never a limit
		// on how deep a real one may go.
		let budget = nodes.length + 1;
		while (i != null && budget-- > 0) {
			out.unshift(i);
			const p = containment.parent[i];
			i = p == null ? undefined : p;
		}
		return out;
	});

	interface Row {
		key: string;
		/** Index of the container, or `null` for the day frame. */
		host: number | null;
		title: string;
		span: { start: number; end: number };
		/** Rough rather than clocked: the container is itself a window. */
		rough: boolean;
		kids: number[];
	}

	const rows = $derived.by(() => {
		const out: Row[] = [
			{
				key: 'frame',
				host: null,
				title: frameLabel,
				span: { start: dayFrame.startMin, end: Math.max(dayFrame.endMin, dayFrame.startMin + 60) },
				rough: false,
				kids: containment.roots
			}
		];
		for (const i of trail) {
			out.push({
				key: nodes[i].uid,
				host: i,
				title: nodes[i].title,
				// A window container's ROW spans its halo: the row is a canvas, not a
				// claim, and a rough container should give its children rough room.
				span: { start: halos[i].start, end: Math.max(halos[i].end, halos[i].start + 15) },
				rough: precisions[i] === 'window',
				kids: containment.children[i] ?? []
			});
		}
		return out;
	});
	/** Only the deepest few rows are drawn; the trail keeps the rest reachable. */
	const visibleRows = $derived(rows.slice(Math.max(0, rows.length - layerCount)));

	/** Row headings by key, so focus has somewhere to land after a level change. */
	let headings = $state<Record<string, HTMLElement | null>>({});
	/** Set only by a user's own descend/ascend, so we never steal focus on a
	 *  plain data update. */
	let moveFocus = $state(false);

	function descend(i: number) {
		if ((containment.children[i]?.length ?? 0) > 0) {
			open = nodes[i].uid;
			moveFocus = true;
		} else onSelect?.(nodes[i]);
	}
	function ascend(to: number | null) {
		open = to == null ? null : nodes[to].uid;
		moveFocus = true;
	}

	$effect(() => {
		// Descending removes the very button that was activated, which would drop
		// focus to <body> in silence. Follow it to the new level's heading.
		void open;
		if (!moveFocus) return;
		moveFocus = false;
		const key = rows[rows.length - 1]?.key;
		if (key) headings[key]?.focus();
	});

	const levelAnnouncement = $derived.by(() => {
		const row = rows[rows.length - 1];
		if (!row) return '';
		// No count on a leisure container, the same way neither visual path shows
		// one: an ungated tally on time taken for its own sake is the §4.1 harm,
		// and a screen reader is not a loophole in that rule.
		if (row.rough || row.kids.length === 0) return row.title;
		return `${row.title}, ${row.kids.length === 1 ? '1 thing' : `${row.kids.length} things`} inside`;
	});

	// ── Axis ticks: one collision-free strip per row ─────────────────────────
	const TICK_STEPS = [15, 30, 60, 120, 180, 360, 720];
	function ticksFor(span: { start: number; end: number }, widthPx: number) {
		const dur = Math.max(1, span.end - span.start);
		const room = Math.max(2, Math.floor((widthPx || 320) / TICK_PX));
		const step = TICK_STEPS.find((s) => dur / s <= room) ?? TICK_STEPS[TICK_STEPS.length - 1];
		const out: number[] = [];
		for (let m = Math.ceil(span.start / step) * step; m <= span.end; m += step) out.push(m);
		return out;
	}

	/** How many lanes a row needs — only this container's children can collide. */
	function laneCountFor(kids: number[]) {
		return Math.max(1, ...kids.map((i) => places[i]?.cols ?? 1));
	}

	// ── Hold-to-engage drag ──────────────────────────────────────────────────
	// Same discipline as day-timeline: the track is wide and scrollable, so an
	// immediate drag would hijack every swipe. Hold still ~350ms to pick a bar
	// up; move first and the browser keeps the gesture. A tap still descends.
	const HOLD_MS = 350;
	const HOLD_SLOP_PX = 10;
	const snap = (m: number) => Math.round(m / stepMin) * stepMin;

	let drag = $state<null | {
		i: number;
		startX: number;
		pxPerMin: number;
		base: number;
		cur: number;
		moved: boolean;
	}>(null);
	let pending: null | { i: number; x: number; y: number; pxPerMin: number } = null;
	let holdTimer: ReturnType<typeof setTimeout> | undefined;

	function clearPending() {
		clearTimeout(holdTimer);
		pending = null;
		window.removeEventListener('pointermove', onPendingMove);
		window.removeEventListener('pointerup', onPendingUp);
		window.removeEventListener('pointercancel', clearPending);
	}
	function onPendingMove(e: PointerEvent) {
		if (!pending) return;
		if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP_PX) clearPending();
	}
	function onPendingUp() {
		const tapped = pending;
		clearPending();
		if (tapped) descend(tapped.i);
	}
	function blockScroll(ev: TouchEvent) {
		if (drag) ev.preventDefault();
	}

	function startDrag(e: PointerEvent, i: number, pxPerMin: number) {
		if (!onMove) return;
		if (e.pointerType === 'touch') {
			if (pending || drag) return;
			pending = { i, x: e.clientX, y: e.clientY, pxPerMin };
			window.addEventListener('pointermove', onPendingMove, { passive: true });
			window.addEventListener('pointerup', onPendingUp);
			window.addEventListener('pointercancel', clearPending);
			holdTimer = setTimeout(() => {
				const armed = pending;
				clearPending();
				if (armed) engage(armed.x, armed.i, armed.pxPerMin, true);
			}, HOLD_MS);
			return;
		}
		e.preventDefault();
		engage(e.clientX, i, pxPerMin, false);
	}
	function engage(clientX: number, i: number, pxPerMin: number, touch: boolean) {
		drag = {
			i,
			startX: clientX,
			pxPerMin: pxPerMin || 1,
			base: nodes[i].startMin,
			cur: nodes[i].startMin,
			moved: false
		};
		window.addEventListener('pointermove', onDragMove);
		window.addEventListener('pointerup', onDragEnd);
		window.addEventListener('pointercancel', onDragEnd);
		if (touch) window.addEventListener('touchmove', blockScroll, { passive: false });
	}
	function onDragMove(e: PointerEvent) {
		if (!drag) return;
		const dx = e.clientX - drag.startX;
		if (Math.abs(dx) > 4) drag.moved = true;
		const dur = nodes[drag.i].endMin - nodes[drag.i].startMin;
		drag.cur = Math.max(0, Math.min(1440 - dur, snap(drag.base + dx / drag.pxPerMin)));
	}
	function onDragEnd() {
		window.removeEventListener('pointermove', onDragMove);
		window.removeEventListener('pointerup', onDragEnd);
		window.removeEventListener('pointercancel', onDragEnd);
		window.removeEventListener('touchmove', blockScroll);
		const d = drag;
		drag = null;
		if (!d) return;
		if (!d.moved) descend(d.i);
		else onMove?.(nodes[d.i], d.cur);
	}

	/** Live NOMINAL span for a bar, so a drag moves it instead of only reporting. */
	function liveSpan(i: number) {
		if (drag?.i !== i) return nominal[i];
		const shift = drag.cur - drag.base;
		return { start: nominal[i].start + shift, end: nominal[i].end + shift };
	}
	/** The halo behind a bar, travelling with an in-progress drag. */
	function liveHalo(i: number) {
		if (drag?.i !== i) return halos[i];
		const shift = drag.cur - drag.base;
		return { start: halos[i].start + shift, end: halos[i].end + shift };
	}

	/** Measured width per row, so bar content and axis density follow the box. */
	let widths = $state<Record<string, number>>({});
</script>

<div class="flex flex-col gap-3">
	<!-- The trail: where you are, and every way back. One row, scrollable, so a
	     deep position never wraps into a wall on a phone. -->
	<nav class="flex items-center gap-0.5 overflow-x-auto" aria-label="Timeline depth">
		<Button
			variant={open == null ? 'secondary' : 'ghost'}
			size="sm"
			class="h-11 shrink-0 gap-1 px-3 text-xs"
			onclick={() => ascend(null)}
		>
			<Layers class="size-3.5" />
			{frameLabel}
		</Button>
		{#each trail as i, k (nodes[i].uid)}
			<ChevronRight class="text-muted-foreground size-3.5 shrink-0" />
			<Button
				variant={k === trail.length - 1 ? 'secondary' : 'ghost'}
				size="sm"
				class="h-11 max-w-40 shrink-0 px-3 text-xs"
				onclick={() => ascend(i)}
			>
				<span class="truncate">{nodes[i].title}</span>
			</Button>
		{/each}
	</nav>

	<!-- Descending replaces the button that was activated, so focus would land
	     on <body> in silence. The deepest row's heading takes focus instead, and
	     this says out loud what just happened. -->
	<p class="sr-only" aria-live="polite">{levelAnnouncement}</p>

	{#each visibleRows as row (row.key)}
		{@const host = row.host}
		{@const laneCount = laneCountFor(row.kids)}
		{@const dur = Math.max(1, row.span.end - row.span.start)}
		{@const w = widths[row.key] ?? 0}
		{@const pxPerMin = w / dur}
		<section class="border-border/70 rounded-xl border p-2">
			<header class="mb-1.5 flex items-center gap-2">
				{#if host != null}
					<button
						type="button"
						class="text-muted-foreground hover:text-foreground -m-1.5 flex size-11 shrink-0 items-center justify-center rounded"
						aria-label="Out of {nodes[host].title}"
						onclick={() => ascend(containment.parent[host] ?? null)}
					>
						<ChevronLeft class="size-4" />
					</button>
				{/if}
				<h3
					class="truncate text-sm font-medium outline-none"
					tabindex="-1"
					bind:this={headings[row.key]}
				>
					{row.title}
				</h3>
				{#if host != null && row.rough}
					<!-- A window container says WHERE, not WHEN (WELLBEING_EVIDENCE §4.2). -->
					<span
						class="text-muted-foreground flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap"
					>
						<Hourglass class="size-3" />
						{windowLabel({ start: nodes[host].startMin, end: nodes[host].endMin }, row.span)}
					</span>
				{:else}
					<span class="text-muted-foreground shrink-0 text-[11px] tabular-nums whitespace-nowrap">
						{hhmm(row.span.start)}–{hhmm(row.span.end)}
					</span>
				{/if}
				{#if row.kids.length > 0 && !row.rough}
					<!-- Never a bare "0" (DESIGN.md, remove-empty chrome), and never a
					     count on a leisure-register container: an ungated counter on
					     time someone takes for its own sake is the §4.1 harm. -->
					<span class="text-muted-foreground ml-auto shrink-0 text-[11px] whitespace-nowrap">
						{row.kids.length} inside
					</span>
				{/if}
			</header>

			{#if row.kids.length === 0}
				<p class="text-muted-foreground px-1 py-3 text-center text-xs">{emptyLabel}</p>
			{:else}
				<div
					class="relative overflow-hidden"
					style="height:{laneCount * BAR_H + (laneCount - 1) * BAR_GAP}px"
					bind:clientWidth={widths[row.key]}
				>
					<!-- Gridlines behind everything. -->
					<div class="pointer-events-none absolute inset-0" aria-hidden="true">
						{#each ticksFor(row.span, w) as t (t)}
							<div
								class="border-border/30 absolute inset-y-0 border-l"
								style="left:{((t - row.span.start) / dur) * 100}%"
							></div>
						{/each}
					</div>

					<!-- Window halos: the rough stretch a leisure or break node lives
					     in, drawn behind the bars and out of every calculation, so it
					     says "somewhere in here" without the bar below it ever claiming
					     a start time (WELLBEING_EVIDENCE §4.2). A TINT, not a bordered
					     box: a dashed rectangle around other things is this component's
					     grammar for containment, and a halo contains nothing. -->
					{#each row.kids as idx (nodes[idx].uid + '-halo')}
						{#if precisions[idx] === 'window'}
							{@const h = liveHalo(idx)}
							{@const lane = places[idx] ?? { col: 0, cols: 1 }}
							{@const hs = Math.max(h.start, row.span.start)}
							{@const he = Math.min(h.end, row.span.end)}
							{#if he > hs}
								<div
									class="pointer-events-none absolute rounded-md"
									style="left:{((hs - row.span.start) / dur) * 100}%; width:max({((he - hs) / dur) *
										100}%, 10px); top:{lane.col *
										(BAR_H +
											BAR_GAP)}px; height:{BAR_H}px; background: color-mix(in oklch, var(--muted) 45%, transparent); z-index:0"
									aria-hidden="true"
								></div>
							{/if}
						{/if}
					{/each}

					{#each row.kids as idx (nodes[idx].uid)}
						{@const n = nodes[idx]}
						{@const sp = liveSpan(idx)}
						{@const lane = places[idx] ?? { col: 0, cols: 1 }}
						{@const rough = precisions[idx] === 'window'}
						{@const kidCount = containment.children[idx]?.length ?? 0}
						{@const leftPct = ((sp.start - row.span.start) / dur) * 100}
						{@const widthPct = ((sp.end - sp.start) / dur) * 100}
						{@const barPx = (widthPct / 100) * w}
						{@const Icon = n.done
							? Check
							: n.category
								? GOAL_ICON[n.category]
								: KIND_ICON[n.kind ?? 'personal']}
						<button
							type="button"
							data-uid={n.uid}
							class={cn(
								'absolute flex items-center gap-1 overflow-hidden rounded-md border border-l-4 px-1 text-left transition-colors',
								KIND_CLASS[n.kind ?? 'personal'],
								ENERGY_BORDER[n.energy ?? 'medium'],
								rough && 'border-dashed',
								n.done && 'opacity-60',
								n.blockedBy && 'border-dashed opacity-80',
								drag?.i === idx && 'z-20 shadow-lg',
								onMove && 'select-none [-webkit-touch-callout:none]',
								'hover:ring-primary-mark/40 hover:ring-1'
							)}
							style="left:{leftPct}%; width:max({widthPct}%, 10px); top:{lane.col *
								(BAR_H + BAR_GAP)}px; height:{BAR_H}px"
							aria-label="{n.title} · {rough
								? windowLabel({ start: n.startMin, end: n.endMin }, sp)
								: `${hhmm(n.startMin)}–${hhmm(n.endMin)}`}{n.done ? ' · done' : ''}{n.meta && !rough
								? ` · ${n.meta}`
								: ''}{n.blockedBy ? ` · waits on ${n.blockedBy}` : ''}{kidCount > 0 && !rough
								? ` · ${kidCount} inside`
								: ''}"
							onpointerdown={(e) => startDrag(e, idx, pxPerMin)}
							onclick={() => {
								if (!onMove) descend(idx);
							}}
							onkeydown={(e) => {
								// With a drag wired up, pointerdown owns the mouse path and the
								// click handler stands down; the keyboard still needs a way in.
								if (onMove && (e.key === 'Enter' || e.key === ' ')) {
									e.preventDefault();
									descend(idx);
								}
							}}
						>
							<span class="flex size-5 shrink-0 items-center justify-center">
								<Icon class="size-3.5" />
							</span>
							{#if barPx >= TITLE_PX}
								<span class={cn('truncate text-xs font-medium', n.done && 'line-through')}>
									{n.title}
								</span>
							{/if}
							{#if barPx >= META_PX}
								<span
									class="text-muted-foreground ml-auto shrink-0 pr-0.5 text-[10px] whitespace-nowrap"
								>
									{#if rough}
										<!-- Never `meta` here: a count or a tally on leisure-register
										     time is the ungated counter §4.1 keeps out of the default.
										     Reachable on tap, like every other detail. -->
										{windowLabel({ start: n.startMin, end: n.endMin }, sp)}
									{:else if n.meta}
										{n.meta}
									{:else}
										{hhmm(n.startMin)}
									{/if}
								</span>
							{/if}
							{#if kidCount > 0 && barPx >= TITLE_PX}
								<ChevronRight class="ml-auto size-3.5 shrink-0 opacity-70" />
							{/if}
						</button>
					{/each}
				</div>

				<!-- The one axis strip for this row. Its density follows the measured
				     box, so labels can never collide or wrap. -->
				<div class="relative mt-1 h-4" aria-hidden="true">
					{#each ticksFor(row.span, w) as t (t)}
						<span
							class="text-muted-foreground/70 absolute -translate-x-1/2 text-[10px] tabular-nums"
							style="left:{((t - row.span.start) / dur) * 100}%"
						>
							{hhmm(t)}
						</span>
					{/each}
				</div>
			{/if}
		</section>
	{/each}
</div>
