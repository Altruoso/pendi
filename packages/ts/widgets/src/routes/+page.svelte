<script lang="ts">
	// THE WIDGET DENSITY GALLERY — the dev harness for `pnpm --filter @pendi/widgets dev`.
	//
	// Every widget in the registry, at every size in its `allowedSizes`, inside a box
	// sized to the REAL pixels the board hands out on a real device. The whole point
	// is that the numbers are not invented: the board is a gridstack of square cells
	// (`cellHeight = boardWidth / columns`), gridstack insets a cell's content by its
	// margin on ALL FOUR sides, so an n-cell span measures `n × cell − 2 × margin`
	// (`spanContentPx`) — the same function the board and the tier tests use.
	//
	// The probe wrapper wears the PRODUCTION cell's chrome (`overflow-x: hidden;
	// overflow-y: auto`, which is gridstack's own rule and wins over anything the
	// board's stylesheet says). That matters: in the app an over-tall widget makes
	// the CELL scroll, and a harness that let content spill instead would show no
	// fault at all for the exact symptom in the bug report.
	//
	// It also FLAGS both failure modes, because a reviewer eyeballing 108 tiles will
	// miss a two-pixel clip AND will not notice a tile that quietly uses a third of
	// its box. Red = content is lost, amber = it scrolls, blue = it underfills
	// (rule 3). The measurement lives in `lib/dev/probe.ts` and is SHARED with
	// `scripts/widget-audit.mjs` — one probe, so the harness and the gallery can
	// never disagree about whether a tile is clean.
	//
	// Every control is also a URL PARAM (`?widget=todos&device=744&editing=1`), which
	// is how the audit script drives it; and the page publishes its scan on
	// `window[GALLERY_BRIDGE]` so the script reads the gallery's own answers rather
	// than re-deriving them.
	//
	// Dev-only: `src/routes` is not in the package's `files`, so none of this ships.
	import { onMount } from 'svelte';
	import { allWidgetTypes } from '$lib/registry.js';
	import {
		ALL_SIZES,
		EDIT_PILL_PX,
		ROW_PX,
		SIZE_SPANS,
		contentTier,
		rowsIn,
		spanContentPx,
		tierAtLeast,
		type WidgetSize
	} from '$lib/sizes.js';
	import { GRID_BY_TYPE, type DashboardType } from '@pendi/widget-sdk';
	import WidgetShell from '$lib/widget-shell.svelte';
	import { mockWidgetCtx, mockWidgetConfig } from '$lib/dev/mock-ctx.js';
	import {
		GALLERY_BRIDGE,
		UNDERFILL_MIN,
		probeCell,
		type CellProbe,
		type CellReport,
		type GalleryBridge
	} from '$lib/dev/probe.js';
	import { ListTodo, Plus } from '@lucide/svelte';

	interface Device {
		id: string;
		label: string;
		type: DashboardType;
		/** The board element's own width — the today page's container minus its
		 *  padding (`max-w-2xl px-5` on phones; full-bleed `px-6` on tablet/desktop,
		 *  less the shell's sidebar). */
		board: number;
		note: string;
	}

	const DEVICES: Device[] = [
		{ id: '320', label: '320 · iPhone SE', type: 'mobile', board: 280, note: '320 − 40 padding' },
		{ id: '360', label: '360 · small Android', type: 'mobile', board: 320, note: '360 − 40' },
		{ id: '390', label: '390 · iPhone 14/15', type: 'mobile', board: 350, note: '390 − 40' },
		{ id: '430', label: '430 · Pro Max', type: 'mobile', board: 390, note: '430 − 40' },
		// The mobile band does NOT stop at 430. `getDeviceType()` puts everything
		// under 768 on the 2-column board, and `max-w-2xl px-5` caps it at 632 — so
		// this is a MOBILE board whose 2×1 is 616 × 300, bigger than a desktop 3×2.
		// No track can fix what it cannot see.
		{
			id: '744',
			label: '744 · iPad mini portrait / unfolded Fold',
			type: 'mobile',
			board: 632,
			note: 'max-w-2xl caps at 672 − 40'
		},
		{ id: 'tablet', label: '834 · tablet', type: 'tablet', board: 786, note: '834 − 48, 4 cols' },
		{
			id: 'desktop',
			label: '1440 · desktop',
			type: 'desktop',
			board: 1152,
			note: '1440 − 240 sidebar − 48, 7 cols'
		}
	];

	const THEMES = ['dawn', 'dusk', 'light', 'dark'] as const;
	/** The shipped font axis. Atkinson and OpenDyslexic are materially WIDER than
	 *  Inter, so "it fits at 124px" is only a claim about the face it was measured
	 *  in — a truncation fix has to hold on all of them. */
	const FONTS = ['default', 'atkinson', 'opendyslexic', 'grotesk', 'apple'] as const;

	// ── URL params ────────────────────────────────────────────────────────────
	// Every control is addressable, so the audit harness (and a bug report) can
	// name an exact board state instead of describing one. Read once at init;
	// `+layout.ts` turns SSR off for this route, so `location` is always there.
	const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
	const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
		const v = params.get(key);
		return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
	};
	const flag = (key: string, fallback: boolean): boolean => {
		const v = params.get(key);
		return v === null ? fallback : v !== '0' && v !== 'false';
	};

	let deviceId = $state(
		pick(
			'device',
			DEVICES.map((d) => d.id),
			'390'
		)
	);
	let theme = $state(pick('theme', THEMES, 'dawn'));
	let font = $state(pick('font', FONTS, 'default'));
	let only = $state(params.get('widget') ?? 'all');
	let flaggedOnly = $state(flag('flagged', false));
	// The board's state, not just its geometry. The complaint was about "the first
	// page the user sees after onboarding" — the SPARSEST board — and every one of
	// these is a state a widget has to fit the same nine boxes in.
	let empty = $state(flag('empty', false));
	let planLoading = $state(flag('loading', false));
	let isToday = $state(flag('today', true));
	let hour12 = $state(flag('hour12', true));
	let editing = $state(flag('editing', false));
	// The Showcase and the Tree have two first-class states; this picks which one
	// is on screen. Configured by default, because the unconfigured state was the
	// only one the fixture could reach and those two layouts went unreviewed.
	let configured = $state(flag('configured', true));
	// The reference `WidgetShell` block. Collapsed by default (it is a primitive,
	// not a widget), but addressable — it is the worked example eleven tracks copy,
	// so it has to be measurable by the same instrument as everything else.
	let shellOpen = $state(flag('shell', false));

	const device = $derived(DEVICES.find((d) => d.id === deviceId) ?? DEVICES[2]);
	const columns = $derived(GRID_BY_TYPE[device.type].columns);
	/** Cell WIDTH is a percentage of the container, so it stays fractional; the
	 *  board sets the ROW height in whole px (`Math.round(width / columns)`). */
	const cellW = $derived(device.board / columns);
	const cellH = $derived(Math.round(device.board / columns));
	const spanW = (n: number) => spanContentPx(cellW, n);
	const spanH = (n: number) => spanContentPx(cellH, n);

	const types = $derived(allWidgetTypes().filter((t) => only === 'all' || t.id === only));

	interface Cell {
		key: string;
		widget: string;
		size: WidgetSize;
		w: number;
		/** The CELL's content box — what gridstack hands the board's item. */
		cellH: number;
		/** The WIDGET's own box: the cell, less the edit-mode drag pill. */
		h: number;
		/** gridstack clamps a span wider than the grid; we do the same and say so. */
		clampedFrom?: WidgetSize;
	}

	function cellsFor(sizes: WidgetSize[], widgetId: string): Cell[] {
		return (
			sizes
				.map((size) => {
					const span = SIZE_SPANS[size];
					const cols = Math.min(span.w, columns);
					const boxH = spanH(span.h);
					return {
						key: `${widgetId}|${size}`,
						widget: widgetId,
						size,
						w: spanW(cols),
						cellH: boxH,
						h: boxH - (editing ? EDIT_PILL_PX : 0),
						clampedFrom: cols === span.w ? undefined : size
					};
				})
				// Shortest first. A wrapped flex line is as tall as its tallest cell, so
				// mixing a 159px tile with a 509px canvas leaves a screen of dead space
				// between rows and makes the harness miserable to read.
				.sort((a, b) => a.h - b.h || a.w - b.w)
		);
	}

	/** Cells grouped into rows of equal height, so no flex line is stretched by a
	 *  cell three times taller than its neighbours. */
	function rowsFor(cells: Cell[]): Cell[][] {
		const rows: Cell[][] = [];
		for (const c of cells) {
			const last = rows.at(-1);
			if (last && last[0].h === c.h) last.push(c);
			else rows.push([c]);
		}
		return rows;
	}

	const px = (n: number) => (Number.isInteger(n) ? `${n}` : n.toFixed(1));
	const pct = (n: number) => `${Math.round(n * 100)}%`;

	// ── the probe ─────────────────────────────────────────────────────────────
	// The measurement itself lives in `lib/dev/probe.ts`; this page owns WHEN it
	// runs and what it does with the answer.
	//
	// A plain record, not a Map: this is a registry of DOM nodes the probe action
	// fills in, never rendered from — reactivity here would just re-run the scan on
	// every mount.
	const nodes: Record<string, { el: HTMLElement; widget: string; size: string }> = {};
	let flags = $state<Record<string, CellProbe>>({});
	// A screenshot has to carry its own provenance: an un-run scan and a clean
	// board look identical, and this page is the review surface for every track.
	// `scannedAt === ''` means NO scan has landed yet — which is the state the
	// header must never render as "0 flagged".
	let scanning = $state(false);
	let scannedAt = $state('');
	let scannedCount = $state(0);

	function probe(node: HTMLElement, meta: { key: string; widget: string; size: string }) {
		nodes[meta.key] = { el: node, widget: meta.widget, size: meta.size };
		return {
			destroy() {
				delete nodes[meta.key];
			}
		};
	}

	const sameFlags = (a: Record<string, CellProbe>, b: Record<string, CellProbe>) => {
		const ka = Object.keys(a);
		if (ka.length !== Object.keys(b).length) return false;
		return ka.every(
			(k) =>
				b[k] &&
				a[k].clipped === b[k].clipped &&
				a[k].scrolls === b[k].scrolls &&
				a[k].underfilled === b[k].underfilled &&
				a[k].fill === b[k].fill
		);
	};

	/** Whichever comes first: a painted frame, or `ms`. Never a bare
	 *  `requestAnimationFrame` — it does not fire in a BACKGROUND tab, and a
	 *  harness that sits on "scanning…" forever when something screenshots it
	 *  headlessly is worse than one that measures a frame early. */
	const settle = (ms = 50) =>
		new Promise<void>((resolve) => {
			let done = false;
			const finish = () => {
				if (done) return;
				done = true;
				resolve();
			};
			requestAnimationFrame(finish);
			setTimeout(finish, ms);
		});

	/**
	 * Scan once the layout has SETTLED, never on a stopwatch. Fonts decide text
	 * metrics (Fraunces and Inter are not Georgia and system-ui), and a scan that
	 * lands before they do measures a page that no longer exists — then reports an
	 * all-clean board a reviewer can screenshot in good faith.
	 */
	async function rescan(): Promise<void> {
		if (scanning) return;
		scanning = true;
		try {
			if (typeof document !== 'undefined' && document.fonts) {
				await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))]);
			}
			await settle();
			await settle();
			const next: Record<string, CellProbe> = {};
			for (const [key, node] of Object.entries(nodes)) {
				// A cell inside a COLLAPSED `<details>` is in the DOM but has no box.
				// Measuring it would report every shell cell as 0% filled forever —
				// a permanent nine-cell lie in the header. Skip it; opening the
				// details mutates an attribute, which re-kicks the scan.
				if (node.el.clientWidth === 0 && node.el.clientHeight === 0) continue;
				next[key] = probeCell(node.el);
			}
			// Only assign on a real change: the flags drive outline classes, and the
			// MutationObserver below would otherwise see its own paint and re-scan
			// forever.
			if (!sameFlags(flags, next)) flags = next;
			scannedCount = Object.keys(next).length;
			scannedAt = new Date().toLocaleTimeString();
		} finally {
			scanning = false;
		}
	}

	let board: HTMLElement | undefined = $state();

	// Re-scan whenever the rendered board actually CHANGES — a resize, a state
	// toggle, or an async ctx method (reminders, releases, feeds) landing and
	// growing a tile. Timeouts were a guess at when that happens; these are the
	// event itself.
	$effect(() => {
		if (!board) return;
		let queued: ReturnType<typeof setTimeout> | undefined;
		let firstKick = 0;
		const kick = () => {
			const now = performance.now();
			if (!firstKick) firstKick = now;
			clearTimeout(queued);
			// Debounced, but never starved: a widget that mutates continuously (a
			// canvas, a ticking clock) would reset a plain debounce forever and the
			// header would never leave "scanning…". After 800 ms of churn, scan
			// anyway.
			queued = setTimeout(
				() => {
					firstKick = 0;
					void rescan();
				},
				now - firstKick > 800 ? 0 : 120
			);
		};
		const mo = new MutationObserver(kick);
		mo.observe(board, { subtree: true, childList: true, characterData: true, attributes: true });
		const ro = new ResizeObserver(kick);
		ro.observe(board);
		kick();
		return () => {
			clearTimeout(queued);
			mo.disconnect();
			ro.disconnect();
		};
	});

	// The bridge the audit harness drives. It reads THIS page's scan rather than
	// running a probe of its own, so a violation in a PNG and a violation in the
	// script's table are the same measurement by construction.
	$effect(() => {
		const bridge: GalleryBridge = {
			ready: () => !scanning && scannedAt !== '',
			report: () =>
				Object.entries(nodes)
					.map(([key, node]): CellReport | null => {
						const f = flags[key];
						if (!f) return null;
						const r = node.el.getBoundingClientRect();
						return {
							key,
							widget: node.widget,
							size: node.size,
							w: Math.round(r.width),
							h: Math.round(r.height),
							tier: contentTier(r.width, r.height),
							...f
						};
					})
					.filter((x): x is CellReport => x !== null),
			board: () => ({
				device: device.id,
				board: device.board,
				columns,
				cell: cellW
			}),
			rescan: async () => {
				scannedAt = '';
				await rescan();
			}
		};
		(window as unknown as Record<string, GalleryBridge>)[GALLERY_BRIDGE] = bridge;
		return () => {
			delete (window as unknown as Record<string, GalleryBridge | undefined>)[GALLERY_BRIDGE];
		};
	});

	onMount(() => {
		const el = document.documentElement;
		el.dataset.accent = 'clementine';
		return () => {
			delete el.dataset.theme;
			delete el.dataset.accent;
			delete el.dataset.appFont;
			el.classList.remove('dark');
		};
	});

	$effect(() => {
		const el = document.documentElement;
		el.dataset.theme = theme;
		el.classList.toggle('dark', theme === 'dusk' || theme === 'dark');
		if (font === 'default') delete el.dataset.appFont;
		else el.dataset.appFont = font;
	});

	const ctx = $derived(mockWidgetCtx({ empty, planLoading, isToday, hour12 }));
	const configs = $derived(mockWidgetConfig(configured));
	const noop = () => {};
	const flagged = (key: string) =>
		flags[key]?.clipped || flags[key]?.scrolls || flags[key]?.underfilled;
	const clippedCount = $derived(Object.values(flags).filter((f) => f.clipped).length);
	const scrollsCount = $derived(Object.values(flags).filter((f) => f.scrolls).length);
	const underCount = $derived(Object.values(flags).filter((f) => f.underfilled).length);

	/** Outline colour for a cell, worst-first: lost content beats a scrollbar
	 *  beats dead space. */
	const outlineOf = (f: CellProbe | undefined) =>
		!f
			? ''
			: f.clipped
				? 'outline-2 outline-offset-2 outline-red-500'
				: f.scrolls
					? 'outline-2 outline-offset-2 outline-amber-500'
					: f.underfilled
						? 'outline-2 outline-offset-2 outline-dashed outline-sky-500'
						: '';

	// ── the reference WidgetShell demo ────────────────────────────────────────
	// This is the worked example eleven tracks copy, so it has to obey the rules
	// it is demonstrating. It used to slice with `box.tall ? 3 : 1` — a bare tier
	// flag standing in for a row budget — which rendered ONE row inside a body
	// that fitted five, and bottom-aligned a number in 143 px at `micro`.
	const DEMO_SOURCE = [
		'Send the studio invoice',
		'Book the dentist',
		'Draft the case-study intro',
		'Reply to Sam about the trip',
		'Order watercolour paper',
		'Renew the library books',
		'Chase the studio deposit',
		'Book the bike service',
		'Print the exhibition list',
		'Water the plants',
		'Back up the shoot',
		'Email the framer'
	];
	/** Deliberately LONGER than any box can hold (a 744-board tower fits 35 rows),
	 *  so what limits the list on screen is always the budget — which is the thing
	 *  being demonstrated. A real widget with four to-dos and room for twenty has a
	 *  different problem, and it is rule 3's: fill the remainder on purpose (a
	 *  larger row, a summary, an empty line), never leave the dead space. */
	const DEMO_ROWS = Array.from({ length: 48 }, (_, i) => DEMO_SOURCE[i % DEMO_SOURCE.length]);
	/** The "+N more" line's own height (10px line box + `pt-1`) — what rule 2's
	 *  `reserve` means: fixed chrome the widget puts in the body, which `box.h`
	 *  includes and the row budget must not spend twice. */
	const DEMO_FOOT_PX = 17;
</script>

<svelte:head><title>Widget gallery — @pendi/widgets</title></svelte:head>

<div class="min-h-dvh bg-background text-foreground">
	<header class="sticky top-0 z-10 border-b bg-background/95 px-5 py-3 backdrop-blur">
		<div class="flex flex-wrap items-end gap-x-5 gap-y-2">
			<div>
				<h1 class="font-display text-lg font-semibold tracking-tight">Widget gallery</h1>
				<p class="text-xs text-muted-foreground">
					Every widget at every size, in the board's real pixel boxes.
				</p>
			</div>

			<label class="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground uppercase">
				Device
				<select
					class="rounded-md border bg-card px-2 py-1 text-sm text-foreground"
					bind:value={deviceId}
				>
					{#each DEVICES as d (d.id)}<option value={d.id}>{d.label}</option>{/each}
				</select>
			</label>

			<label class="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground uppercase">
				Widget
				<!-- Named, because the audit harness reads the registry OUT of this select
				     rather than hard-coding a list that goes stale on the twelfth widget —
				     and an unnamed `select option` sweep picks up the theme and font
				     options too, then reports "no cells rendered" for `opendyslexic`. -->
				<select
					data-select="widget"
					class="rounded-md border bg-card px-2 py-1 text-sm text-foreground"
					bind:value={only}
				>
					<option value="all">All ({allWidgetTypes().length})</option>
					{#each allWidgetTypes() as t (t.id)}<option value={t.id}>{t.title}</option>{/each}
				</select>
			</label>

			<label class="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground uppercase">
				Theme
				<select
					class="rounded-md border bg-card px-2 py-1 text-sm text-foreground"
					bind:value={theme}
				>
					{#each THEMES as t (t)}<option value={t}>{t}</option>{/each}
				</select>
			</label>

			<label class="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground uppercase">
				Font
				<select
					class="rounded-md border bg-card px-2 py-1 text-sm text-foreground"
					bind:value={font}
				>
					{#each FONTS as f (f)}<option value={f}>{f}</option>{/each}
				</select>
			</label>

			<button
				type="button"
				class="mb-0.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-muted"
				onclick={rescan}>Re-scan</button
			>
		</div>

		<!-- BOARD STATE. Every one of these is a board a real user sees, and the
		     sparsest one is the board the bug report is about. -->
		<div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
			<span class="text-[11px] font-medium text-muted-foreground uppercase">State</span>
			<label class="flex items-center gap-1.5">
				<input type="checkbox" bind:checked={empty} /> Empty day
			</label>
			<label class="flex items-center gap-1.5">
				<input type="checkbox" bind:checked={planLoading} /> Loading
			</label>
			<label class="flex items-center gap-1.5">
				<input type="checkbox" checked={!isToday} onchange={() => (isToday = !isToday)} /> Past day
			</label>
			<label class="flex items-center gap-1.5">
				<input type="checkbox" checked={!hour12} onchange={() => (hour12 = !hour12)} /> 24-hour
			</label>
			<label class="flex items-center gap-1.5">
				<input type="checkbox" bind:checked={editing} /> Edit mode (−{EDIT_PILL_PX}px pill)
			</label>
			<label class="flex items-center gap-1.5">
				<input type="checkbox" bind:checked={configured} /> Showcase + Tree configured
			</label>
			<label class="flex items-center gap-1.5">
				<input type="checkbox" bind:checked={flaggedOnly} /> Flagged only
			</label>
		</div>

		<p class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
			<span>
				board <b class="text-foreground">{device.board}px</b> ({device.note}) ÷
				<b class="text-foreground">{columns}</b> cols = cell
				<b class="text-foreground">{px(cellW)}px</b> → 1-span
				<b class="text-foreground">{px(spanW(1))}</b>, 2-span
				<b class="text-foreground">{px(spanW(2))}</b>, 3-span
				<b class="text-foreground">{px(spanW(3))}</b>
			</span>
			<span class="inline-flex items-center gap-1">
				<span class="inline-block size-2.5 rounded-sm bg-red-500"></span> clipped — content is lost
			</span>
			<span class="inline-flex items-center gap-1">
				<span class="inline-block size-2.5 rounded-sm bg-amber-500"></span> scrolls — only OK for an unbounded
				list
			</span>
			<span class="inline-flex items-center gap-1">
				<span class="inline-block size-2.5 rounded-sm bg-sky-500"></span> underfilled — reaches &lt;
				{pct(UNDERFILL_MIN)} of the box
			</span>
			<span class={scannedAt ? '' : 'font-medium text-amber-600 dark:text-amber-400'}>
				{#if !scannedAt}
					scanning…
				{:else}
					scanned <b class="text-foreground">{scannedCount}</b> cells ·
					<b class:text-red-600={clippedCount > 0} class:dark:text-red-400={clippedCount > 0}
						>{clippedCount}</b
					>
					clipped ·
					<b class:text-amber-600={scrollsCount > 0} class:dark:text-amber-400={scrollsCount > 0}
						>{scrollsCount}</b
					>
					scrolls ·
					<b class:text-sky-600={underCount > 0} class:dark:text-sky-400={underCount > 0}
						>{underCount}</b
					>
					underfilled · {scannedAt}{scanning ? ' · rescanning…' : ''}
				{/if}
			</span>
		</p>
	</header>

	<main bind:this={board} class="space-y-8 px-5 py-6">
		<!-- The shared frame, at every size, so the primitive the tracks adopt is
		     visible next to the widgets that will adopt it: the header suppresses
		     itself at micro/nano, the padding steps down with the tier, and the
		     body fills whatever is left.

		     Read this as the REFERENCE for rules 2 and 6: the list length comes from
		     `rowsIn(box, { reserve })`, never from a tier flag, and both branches
		     let their content own the height instead of pinning it to an edge. -->
		<details open={shellOpen} class="rounded-lg border px-3 py-2">
			<summary class="cursor-pointer text-sm font-medium">
				Widget shell
				<code class="text-xs font-normal text-muted-foreground">lib/widget-shell.svelte</code>
				<span class="text-xs font-normal text-muted-foreground"
					>— the shared frame (reference, not a registered widget)</span
				>
			</summary>
			<div class="mt-3 flex flex-wrap items-start gap-x-5 gap-y-6">
				{#each cellsFor(ALL_SIZES, '__shell') as c (c.key)}
					{@const f = flags[c.key]}
					<figure class="flex flex-col gap-1">
						<!-- The PRODUCTION cell: gridstack's own overflow, and the drag pill
						     above the widget in edit mode. -->
						<div
							use:probe={{ key: c.key, widget: c.widget, size: c.size }}
							data-cell={c.key}
							data-widget={c.widget}
							data-size={c.size}
							style="width:{c.w}px;height:{c.cellH}px"
							class="shrink-0 overflow-x-hidden overflow-y-auto rounded-xl {outlineOf(f)}"
						>
							<div class="flex h-full flex-col">
								{#if editing}
									<div class="mb-0.5 h-6 shrink-0 rounded-md border bg-muted/80"></div>
								{/if}
								<div class="min-h-0 flex-1">
									<WidgetShell
										title="On your plate"
										icon={ListTodo}
										chevron
										size={c.size}
										{editing}
										onActivate={noop}
										actionFrom="card"
									>
										<!-- The tier gate is `actionFrom`, NOT an `{#if}` in here. A
										     snippet is truthy whatever its body emits, so a shell that
										     read `!!action` took `role="button"` off tiles whose action
										     had correctly dropped itself — and a 36 px Add button does
										     not fit a 124 px strip, so it really does drop below `card`
										     (rule 7; adding is still reachable at every larger size). -->
										{#snippet action()}
											<button
												type="button"
												class="grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
												aria-label="Add"
												onclick={noop}><Plus class="size-4" /></button
											>
										{/snippet}
										{#snippet children(box)}
											{#if box.tier === 'nano' || box.tier === 'micro'}
												<!-- ONE headline fact. The number's OWN element takes the
												     height (`flex-1`) and centres inside it — it does not
												     hug its content and pin the lump to an edge. That is
												     the difference between filling a box and floating in
												     one (rule 6), and it is exactly what the underfill
												     probe measures. -->
												<div class="flex h-full min-h-0 w-full flex-col">
													<p
														class="flex min-h-0 flex-1 items-center justify-center text-4xl leading-none font-semibold tabular-nums"
													>
														4
													</p>
													<p
														class="shrink-0 truncate text-center text-[10px] text-muted-foreground"
													>
														on your plate
													</p>
												</div>
											{:else}
												<!-- Rule 2, as the API states it: the list is as long as the
												     BOX allows, after the footer this body also renders.
												     Never `box.tall ? 3 : 1` — a tier flag is not a budget. -->
												{@const foot = tierAtLeast(box.tier, 'card')}
												{@const n = rowsIn(box, { reserve: foot ? DEMO_FOOT_PX : 0 })}
												{@const rest = DEMO_ROWS.length - n}
												<div class="flex h-full min-h-0 flex-col">
													<ul class="flex min-h-0 flex-1 flex-col gap-1 text-xs">
														<!-- Keyed by INDEX: the demo list repeats on purpose (it has to
														     out-run the biggest box), so the text is not a key. -->
														{#each DEMO_ROWS.slice(0, n) as row, i (i)}
															<li
																class="flex min-w-0 shrink-0 items-center gap-1.5"
																style="height:{ROW_PX[box.tier]}px"
															>
																<span class="size-3.5 shrink-0 rounded-full border"></span>
																<span class="truncate">{row}</span>
															</li>
														{/each}
													</ul>
													{#if foot && rest > 0}
														<p class="shrink-0 truncate pt-1 text-[10px] text-muted-foreground">
															+{rest} more
														</p>
													{/if}
												</div>
											{/if}
										{/snippet}
									</WidgetShell>
								</div>
							</div>
						</div>
						<figcaption
							class="flex max-w-full flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground"
							style="width:{c.w}px"
						>
							<b class="text-foreground">{c.size}</b>
							<span>{px(c.w)}×{px(c.h)}</span>
							<span class="rounded-sm bg-muted px-1 font-medium">{contentTier(c.w, c.h)}</span>
							{#if c.clampedFrom}
								<span class="text-amber-600 dark:text-amber-400">clamped to {columns} col</span>
							{/if}
							{#if f?.clipped}<span class="font-semibold text-red-600 dark:text-red-400"
									>clipped</span
								>{/if}
							{#if f?.scrolls}<span class="text-amber-600 dark:text-amber-400">scrolls</span>{/if}
							{#if f?.underfilled}<span class="text-sky-600 dark:text-sky-400"
									>fills {pct(f.fill)}</span
								>{/if}
						</figcaption>
					</figure>
				{/each}
			</div>
		</details>

		{#each types as t (t.id)}
			{@const C = t.component}
			{@const cells = cellsFor(t.allowedSizes, t.id)}
			{@const shown = flaggedOnly ? cells.filter((c) => flagged(c.key)) : cells}
			{#if shown.length}
				<section>
					<h2 class="mb-3 flex items-baseline gap-2 border-b pb-1">
						<span class="font-display text-base font-semibold tracking-tight">{t.title}</span>
						<code class="text-xs text-muted-foreground">{t.id}</code>
						{#if t.description}
							<span class="truncate text-xs text-muted-foreground">— {t.description}</span>
						{/if}
					</h2>

					<div class="space-y-6">
						{#each rowsFor(shown) as row (row[0].key)}
							<div class="flex flex-wrap items-start gap-x-5 gap-y-6">
								{#each row as c (c.key)}
									{@const f = flags[c.key]}
									<figure class="flex flex-col gap-1">
										<div
											use:probe={{ key: c.key, widget: c.widget, size: c.size }}
											data-cell={c.key}
											data-widget={c.widget}
											data-size={c.size}
											style="width:{c.w}px;height:{c.cellH}px"
											class="shrink-0 overflow-x-hidden overflow-y-auto rounded-xl {outlineOf(f)}"
										>
											<div class="flex h-full flex-col">
												{#if editing}
													<div class="mb-0.5 h-6 shrink-0 rounded-md border bg-muted/80"></div>
												{/if}
												<div class="min-h-0 flex-1">
													<C
														size={c.size}
														ctx={{ ...ctx, config: configs[t.id] ?? {} }}
														{editing}
														onOpen={noop}
														configuring={false}
														onConfigureDone={noop}
														onConfigChange={noop}
													/>
												</div>
											</div>
										</div>
										<figcaption
											class="flex max-w-full flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground"
											style="width:{c.w}px"
										>
											<b class="text-foreground">{c.size}</b>
											<span>{px(c.w)}×{px(c.h)}</span>
											<span class="rounded-sm bg-muted px-1 font-medium"
												>{contentTier(c.w, c.h)}</span
											>
											{#if c.clampedFrom}
												<span class="text-amber-600 dark:text-amber-400"
													>clamped to {columns} col</span
												>
											{/if}
											{#if f?.clipped}<span class="font-semibold text-red-600 dark:text-red-400"
													>clipped</span
												>{/if}
											{#if f?.scrolls}<span class="text-amber-600 dark:text-amber-400">scrolls</span
												>{/if}
											{#if f?.underfilled}<span class="text-sky-600 dark:text-sky-400"
													>fills {pct(f.fill)}</span
												>{/if}
										</figcaption>
									</figure>
								{/each}
							</div>
						{/each}
					</div>
				</section>
			{/if}
		{/each}
	</main>
</div>
