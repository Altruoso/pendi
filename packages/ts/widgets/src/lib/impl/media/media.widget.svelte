<script lang="ts">
	// The Showcase widget — shows one or many images/videos the user picks from
	// their library. One item renders statically; several become a slideshow
	// (ordered or shuffled, with a transition). Stored bytes are full-fidelity (no
	// transcode), so APNG, animated WebP, alpha GIF, static images and video all
	// render true. The chosen ids + slideshow options live in this placement's
	// `config`; the app resolves each id to a stable, cacheable url via
	// `ctx.resolveMedia` (the package never touches the API).
	//
	// DENSITY (DESIGN.md, "Widgets"). The picture IS the content, so the configured
	// tile carries no chrome at all and fills its box at every size by
	// construction. The two states that do carry words — "nothing picked yet" and
	// "that item is gone" — used to centre a 24 px icon and a four-word label in
	// whatever box they were handed: at 124 px the label wrapped to three lines,
	// and in the 744-board's 300 × 300 tile the pair reached 8% of the cell, which
	// is rule 6's dead-40% failure with room to spare. Both now render an EMPTY
	// PICTURE FRAME that OWNS the box — the frame is the affordance, not a line of
	// text floating in the middle of nothing — with the inset, the icon and the
	// type stepped by `box.tier` and the wording SHORTENED on a single-cell-wide
	// box instead of wrapped. Shortened, never dropped: "that item is gone" is a
	// FACT and the Showcase has nowhere else to put it (no `detail`, and its config
	// opens straight into the picker), so every tier that has words says it.
	//
	// The frame is `WidgetShell` in `bare` mode with no title: the Showcase is one
	// of the two widgets DESIGN.md names as legitimately edge-to-edge, so it takes
	// the shell for the measurement and the border and opts out of the padding and
	// the header. Nothing here re-derives a `cw < 150`.
	//
	// THE PRIMARY ACTION (DESIGN.md rule 8) is "change what this shows" — it is the
	// only thing the Showcase exists to let you do, and it had exactly one door: a
	// 16 px gear in the board's edit pill, under `TAP_MIN_PX` and invisible until
	// you enter edit mode. Worse, the two states disagreed: an EMPTY tile opened the
	// picker on a tap, a CONFIGURED one did nothing, with no visual difference
	// between the surfaces — rule 8's "one gesture meaning two things". Both now
	// open the picker, and both say so:
	//
	//  - Empty / missing: the frame IS the button already (the dashed slot), so the
	//    shell stays inert and the slot keeps the role. The words are the affordance.
	//  - Configured: the SHELL takes `onActivate`, so the whole tile is the target
	//    (rule 7's floor is met by construction — the smallest tile is 124 px square)
	//    and a corner chip makes it visible. The chip is `aria-hidden` and
	//    `pointer-events-none` DELIBERATELY: a real `<button>` nested inside the
	//    shell's `role="button"` frame is invalid ARIA and swallows its keydown, and
	//    `action` (the shell's sanctioned control slot) renders in a header this
	//    widget deliberately has none of. So the chip affords, the tile acts.
	import type { WidgetProps, ResolvedMedia, MediaTransition } from '../../types.js';
	import { MEDIA_TRANSITIONS } from '../../types.js';
	import { ImageOff, ImagePlus } from '@lucide/svelte';
	import MediaSlideshow from '../../media-slideshow.svelte';
	import WidgetShell from '../../widget-shell.svelte';
	import { TIER_BREAKPOINTS, type ContentBox, type ContentTier } from '../../sizes.js';
	import MediaConfig from './config.svelte';

	let { ctx, size, editing, configuring, onConfigureDone, onConfigChange }: WidgetProps = $props();

	// The widget OWNS its config UI: the board's edit-mode gear flips `configuring`
	// (open on its rising edge); any close releases the board's request. An empty
	// cell also opens it directly.
	let pickerOpen = $state(false);
	const openPicker = () => (pickerOpen = true);
	$effect(() => {
		if (configuring) pickerOpen = true;
	});
	let prevOpen = false;
	$effect(() => {
		if (prevOpen && !pickerOpen) onConfigureDone?.();
		prevOpen = pickerOpen;
	});

	// Prefer the slideshow list; fall back to the legacy single id.
	const ids = $derived.by<string[]>(() => {
		const list = ctx.config.libraryItemIds;
		if (Array.isArray(list) && list.length) {
			return list.filter((x): x is string => typeof x === 'string');
		}
		const single = ctx.config.libraryItemId;
		return typeof single === 'string' ? [single] : [];
	});
	const order = $derived(ctx.config.order === 'random' ? 'random' : 'sequential');
	const transition = $derived(
		typeof ctx.config.transition === 'string' &&
			MEDIA_TRANSITIONS.includes(ctx.config.transition as MediaTransition)
			? (ctx.config.transition as MediaTransition)
			: 'fade'
	);
	const intervalMs = $derived(
		typeof ctx.config.intervalMs === 'number' && ctx.config.intervalMs > 0
			? ctx.config.intervalMs
			: 6000
	);
	const contain = $derived(ctx.config.fit === 'contain');
	const objectFit = $derived(contain ? 'object-contain' : 'object-cover');

	// undefined → resolving; null → missing/deleted. Keep only what can render.
	const resolved = $derived(ids.map((id) => ctx.resolveMedia?.(id)));
	const slides = $derived(resolved.filter((m): m is ResolvedMedia => !!m));
	const anyLoading = $derived(resolved.some((m) => m === undefined));

	// The four states, named once. Which one is on screen decides WHO the button is
	// (see the note at the top): the two wordless states render their own `<button>`
	// and the shell must stay a plain frame around it, so `onActivate` is handed
	// over only while a picture is actually showing. `loading` is a momentary
	// skeleton with nothing to press.
	type View = 'empty' | 'loading' | 'gone' | 'showing';
	const view = $derived<View>(
		!ids.length ? 'empty' : slides.length ? 'showing' : anyLoading ? 'loading' : 'gone'
	);

	// ── The placeholder's ladder ──────────────────────────────────────────────
	// One layout, six steps. The tier is the shared calibration (`contentTier`
	// via the shell), so these tables are a type ramp on top of it and not a
	// second set of breakpoints: every box gets the same picture frame, and only
	// how big the frame's furniture is changes with how much room there is.
	//
	// `inset` stays small on the one-cell boxes because a 4 px ring is already
	// 6% of a 124 px tile, and grows on the boxes that can carry a real matte.
	const SLOT_INSET: Record<ContentTier, string> = {
		nano: 'inset-1',
		micro: 'inset-1',
		strip: 'inset-1.5',
		rail: 'inset-1',
		card: 'inset-2',
		rich: 'inset-2.5'
	};
	const SLOT_ICON: Record<ContentTier, string> = {
		nano: 'size-4',
		micro: 'size-5',
		strip: 'size-5',
		rail: 'size-5',
		card: 'size-8',
		rich: 'size-10'
	};
	const SLOT_TEXT: Record<ContentTier, string> = {
		nano: 'text-[10px]',
		micro: 'text-[11px]',
		strip: 'text-xs',
		rail: 'text-[11px]',
		card: 'text-xs',
		rich: 'text-sm'
	};
	// Padding is generous only where the label has width to spare. At 124 px the
	// widest shipped face (OpenDyslexic, ~40% wider than Inter) ellipsed "Choose
	// phot…" with `px-2`, so the one-cell boxes keep their gutter thin and take
	// the SHORT label instead.
	const SLOT_PAD: Record<ContentTier, string> = {
		nano: 'px-1',
		micro: 'px-1.5',
		strip: 'px-3',
		rail: 'px-1.5',
		card: 'px-3',
		rich: 'px-4'
	};
	const SLOT_GAP: Record<ContentTier, string> = {
		nano: 'gap-0.5',
		micro: 'gap-1',
		strip: 'gap-1.5',
		rail: 'gap-1',
		card: 'gap-2',
		rich: 'gap-3'
	};
	// How the label fails when a face is wider than measured. One line and an
	// ellipsis where a second line would not fit (a `strip` in edit mode is
	// 264 × 98, and two two-line blocks under an icon overrun it); a balanced
	// second line on the two tiers with height to burn, which is what DESIGN.md
	// rule 5 means by "`line-clamp-*` for multi-line text".
	const SLOT_CLAMP: Record<ContentTier, string> = {
		nano: 'truncate',
		micro: 'truncate',
		strip: 'truncate',
		rail: 'truncate',
		card: 'line-clamp-2 text-balance',
		rich: 'line-clamp-2 text-balance'
	};

	// The configured tile's corner chip — the VISIBLE half of the primary action
	// (the tap target is the whole tile). It steps with the same ladder as the
	// placeholder's furniture, because a 24 px chip that reads right over a 124 px
	// tile disappears in a 616 px one. It never has to reach `TAP_MIN_PX` — it is
	// not the target — so the small tiers keep it at 24 px and leave the picture
	// the tile.
	const CHIP: Record<ContentTier, string> = {
		nano: 'right-1 bottom-1 size-5',
		micro: 'right-1.5 bottom-1.5 size-6',
		strip: 'right-1.5 bottom-1.5 size-6',
		rail: 'right-1.5 bottom-1.5 size-6',
		card: 'right-2 bottom-2 size-8',
		rich: 'right-2.5 bottom-2.5 size-9'
	};
	const CHIP_ICON: Record<ContentTier, string> = {
		nano: 'size-3',
		micro: 'size-3.5',
		strip: 'size-3.5',
		rail: 'size-3.5',
		card: 'size-4',
		rich: 'size-5'
	};
</script>

<!-- The placeholder both wordless states share: an empty picture frame, tappable
     edge to edge. `kind` is the only thing that differs — which icon, and whether
     there is a line saying the pick went missing.

     `box.wide` (two grid cells across), never the tier ladder, decides how long a
     line may be: `rail` outranks `strip` on the ladder and is the NARROWEST box on
     the board, so asking the ladder about width is how "Choose photos or videos"
     ended up wrapped inside 124 px. Width picks the PHRASING; HEIGHT decides
     whether the missing-media line renders at all — and every real board box has
     the height, so it renders everywhere the tile has words. -->
{#snippet slot(box: ContentBox, kind: 'empty' | 'gone')}
	{@const tier = box.tier}
	<!-- `rich` spans 304 × 464 to 616 × 932 — a four-fold range of area — so it
	     takes ONE sub-decision, keyed off an exported breakpoint rather than a
	     fresh number (the SDK exports `TIER_BREAKPOINTS` for exactly this): once
	     the SHORT side alone is longer than the whole long side `rich` starts at,
	     the furniture steps up so a 40 px icon isn't lost in a 616 px frame.
	     Pre-measure both sides are 0, so this reads false and the smaller step
	     wins — the fallback can never be the largest layout. -->
	{@const huge = tier === 'rich' && Math.min(box.w, box.h) >= TIER_BREAKPOINTS.richLong}
	{@const Icon = kind === 'empty' ? ImagePlus : ImageOff}
	{@const gone = kind === 'gone'}
	<!-- "Your pick is gone" is the whole reason this tile looks different from the
	     never-configured one, and the Showcase has NO `detail` surface (DESIGN.md
	     rule 4) and a config that opens straight into the picker — so a size that
	     drops the line drops the fact everywhere, not just from the tile. It was
	     gated on `box.wide`, which is a WIDTH answer to a HEIGHT question: the
	     narrow boxes it excluded are `micro` (124 × 98 at its very smallest, in edit
	     mode) and `rail` (124 × 238), and a 20 px icon plus two 11 px lines is ~59 px
	     in both. Only `nano` — a single glyph, below any real board cell — has no
	     words at all. Width still picks the PHRASING, which is what it is good for. -->
	{@const status =
		gone && tier !== 'nano' ? (box.wide ? 'That media is gone' : "That's gone") : undefined}
	{@const label = gone ? 'Pick again' : box.wide ? 'Choose photos or videos' : 'Add photos'}
	<!-- The accessible name is always a SUPERSET of whatever is visible, so WCAG
	     2.5.3 "label in name" holds at every tier: at `nano` nothing renders and the
	     name carries the whole sentence; elsewhere it is the visible lines joined,
	     so a speech user says what they can read. -->
	{@const name =
		tier === 'nano'
			? gone
				? 'That media is gone. Choose photos or videos'
				: 'Choose photos or videos'
			: status
				? `${status}. ${label}`
				: label}
	{@const iconClass = huge ? 'size-14' : SLOT_ICON[tier]}
	{@const textClass = huge ? 'text-base' : SLOT_TEXT[tier]}
	<button
		type="button"
		class="group relative block size-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
		aria-label={name}
		onclick={openPicker}
	>
		<!-- The frame OWNS the box. A centred icon-plus-label pair reaches 8% of a
		     300 px tile; this reaches the edges at every size, which is what rule 6
		     asks for and what makes the whole tile visibly a target (rule 8) rather
		     than a beige rectangle with some words in it. -->
		<span
			class="absolute {SLOT_INSET[
				tier
			]} rounded-lg border-2 border-dashed border-muted-foreground/20 bg-muted/40 transition-colors group-hover:border-muted-foreground/35 group-hover:bg-muted/60"
		></span>
		<span
			class="relative flex size-full flex-col items-center justify-center {SLOT_GAP[
				tier
			]} {SLOT_PAD[tier]} text-center"
		>
			<Icon class="{iconClass} shrink-0" />
			{#if tier !== 'nano'}
				{#if status}
					<span class="max-w-full {SLOT_CLAMP[tier]} {textClass} font-medium">{status}</span>
				{/if}
				<span
					class="max-w-full {SLOT_CLAMP[tier]} {textClass} {status ? 'opacity-70' : 'font-medium'}"
					>{label}</span
				>
			{/if}
		</span>
	</button>
{/snippet}

<!-- `bare`, and no title: the picture is the widget, so the shell contributes the
     border, the measurement and the filling body, and contributes no padding and
     no header for the media to sit under. `contain` gets a matte — without one a
     letterboxed portrait shows the page through the tile, which reads as a
     rendering fault rather than as the fit the user chose. -->
<WidgetShell
	{size}
	{editing}
	bare
	class={view === 'showing' ? 'group' : ''}
	bodyClass={contain ? 'bg-muted/40' : ''}
	onActivate={view === 'showing' ? openPicker : undefined}
	label="Change what the Showcase shows"
>
	{#snippet children(box)}
		{#if view === 'empty'}
			<!-- Empty: invite a pick (the body CTA works in or out of edit mode; edit
			     mode also exposes the gear in the title pill). -->
			{@render slot(box, 'empty')}
		{:else if view === 'loading'}
			<div class="size-full animate-pulse bg-muted/50"></div>
		{:else if view === 'gone'}
			{@render slot(box, 'gone')}
		{:else}
			<div class="relative size-full">
				<MediaSlideshow
					media={slides}
					{order}
					{transition}
					{intervalMs}
					{objectFit}
					paused={editing}
				/>
				{#if !editing}
					<!-- The visible half of the primary action. The whole tile is the tap
					     target (the shell's `onActivate` above), so this chip only has to
					     be SEEN, not hit — which is why it can stay small enough to leave
					     the picture the tile at every tier, and why it is inert to both
					     the pointer and the accessibility tree. Hidden while editing: the
					     shell suppresses activation there so drag owns the cell, and an
					     affordance for something that no longer happens is a lie (the pill's
					     gear is the door in that mode). `bg-background/75` + `backdrop-blur`
					     so it reads over a bright photo and a dark one alike, and the same
					     `ImagePlus` the empty tile uses, because it opens the same picker. -->
					<span
						aria-hidden="true"
						class="pointer-events-none absolute {CHIP[
							box.tier
						]} grid place-items-center rounded-full bg-background/75 text-foreground/75 shadow-sm ring-1 ring-border/40 backdrop-blur-sm transition-colors group-hover:bg-background/90 group-hover:text-foreground"
					>
						<ImagePlus class={CHIP_ICON[box.tier]} />
					</span>
				{/if}
			</div>
		{/if}
	{/snippet}
</WidgetShell>

<MediaConfig
	bind:open={pickerOpen}
	library={ctx.library}
	initial={ctx.config}
	onsave={(cfg) => onConfigChange?.({ ...cfg })}
/>
