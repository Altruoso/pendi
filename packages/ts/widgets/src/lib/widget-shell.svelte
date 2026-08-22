<script lang="ts">
	// The shared widget frame: the measurement, tier-scaled padding, a self-
	// suppressing single-line header, and a body that fills. DESIGN.md §"The shared
	// frame" is the doc of record — the two boxes it measures, and which element
	// carries the opener's role. Strictly OPT-IN; the gallery at `/` is the
	// worked example.
	import type { Component, Snippet } from 'svelte';
	import { ChevronRight } from '@lucide/svelte';
	import {
		contentBox,
		contentTier,
		fallbackTierOf,
		tierAtLeast,
		type ContentBox,
		type ContentTier,
		type WidgetSize
	} from './sizes.js';
	import {
		SHELL_HEAD_ICON,
		SHELL_HEAD_TEXT,
		SHELL_PAD,
		shellActionShows,
		shellOpener,
		shellShowsMark
	} from './shell-metrics.js';

	interface Props {
		/** Header title. One line, always truncated — never phrase it as a sentence. */
		title?: string;
		/** Leading lucide icon. Dropped with the header below `headerFrom`. */
		icon?: Component<{ class?: string }>;
		/** A leading MARK that is DATA rather than a glyph — the emoji a user gave
		 *  their own tracker. Takes the icon's slot when present, so `icon` stays
		 *  the fallback. */
		iconText?: string;
		/** Smallest tier that still renders the header. Default `strip`, i.e. the
		 *  header is suppressed at `micro`/`nano`. Pass `'card'` when the widget's
		 *  strip layout is itself one horizontal row with no room above it.
		 *
		 *  A LADDER comparison, so `'strip'` also admits `rail` — the 124 px-wide
		 *  column. A rail keeps the title and drops the icon and chevron. */
		headerFrom?: ContentTier;
		/** Hard override: `false` never renders a header, `true` renders it whenever
		 *  there is a title (still never at `nano`, where nothing but a glyph fits). */
		header?: boolean;
		/** Show the "this opens a detail" chevron. Suppressed with the header, and on
		 *  a narrow (single-cell-wide) box. The tile itself stays tappable. */
		chevron?: boolean;
		/** Trailing header control slot, handed the same {@link ContentBox} the body
		 *  gets. Tap targets stay ≥ `TAP_MIN_PX` on coarse pointers — drop the control
		 *  rather than shrinking it past that (DESIGN.md, rule 7), and make sure what
		 *  it does is still reachable at a larger size, in the detail, or in config. */
		action?: Snippet<[ContentBox]>;
		/** Smallest tier that still renders the `action`. Default `nano`: wherever
		 *  the header renders, so does the action.
		 *
		 *  THE SHELL APPLIES THIS. Never gate the snippet's own body with an
		 *  `{#if tierAtLeast(…)}` — a snippet prop is truthy whatever it emits, so
		 *  the shell would believe an action is on screen and take `role="button"`
		 *  off the tile to make room for nothing. For a condition that is not about
		 *  size, pass no snippet: `action={canAdd ? addButton : undefined}`. */
		actionFrom?: ContentTier;
		/** Open the widget (usually `onOpen`). A body with its OWN buttons should put
		 *  its opener here too: the press guards already behave, but `role="button"`
		 *  around an interactive descendant is invalid ARIA whatever the handlers do. */
		onActivate?: () => void;
		/** Accessible name for the opener. Falls back to `title`. */
		label?: string;
		/** Board edit mode — activation is suppressed so drag/resize owns the cell. */
		editing?: boolean;
		/** The widget's size token, if it has one. Used ONLY to pick the pre-measure
		 *  fallback tier (`fallbackTierOf`, `sizes.js`). */
		size?: WidgetSize;
		/** Extra classes on the frame (background, ring, view-transition-name…). */
		class?: string;
		/** Extra classes on the body region (usually a flex direction + gap). */
		bodyClass?: string;
		/** Drop the frame's own padding — for a widget that paints edge to edge and
		 *  pads its own content (media, the tree canvas). */
		bare?: boolean;
		children: Snippet<[ContentBox]>;
	}

	let {
		title,
		icon: Icon,
		iconText,
		headerFrom = 'strip',
		header,
		chevron = false,
		action,
		actionFrom = 'nano',
		onActivate,
		label,
		editing = false,
		size,
		class: klass = '',
		bodyClass = '',
		bare = false,
		children
	}: Props = $props();

	const fallback = $derived(size ? fallbackTierOf(size) : 'micro');

	// `fw`/`fh` are the FRAME's pixels — the box the CELL handed this widget. The
	// tier and the padding both come from here: the ladder is calibrated against
	// `n × cell − 2 × margin`, and deriving the padding from the body would make
	// the body's size depend on a value derived from the body's size.
	// `bw`/`bh` are the BODY's — the region `children` paints into, and the row
	// budget and aspect on `box`.
	let fw = $state(0);
	let fh = $state(0);
	let bw = $state(0);
	let bh = $state(0);
	const tier = $derived(contentTier(fw, fh, fallback));
	const box = $derived<ContentBox>(contentBox(bw, bh, fallback, { w: fw, h: fh }));

	// `nano` is a single glyph by definition, so it never gets a header even when
	// one is forced on; otherwise the explicit override wins over the tier gate.
	const showHeader = $derived(
		!!title && tier !== 'nano' && (header ?? tierAtLeast(tier, headerFrom))
	);
	/** Whether the header has the width for its icon and chevron. Shared with any
	 *  widget that also draws the mark in its body — see `shellShowsMark`. */
	const wideHead = $derived(shellShowsMark(tier, true));

	// Where the opener lives, decided by whether the action is really ON SCREEN
	// (`shellActionShows`, which the markup below obeys too, so the two cannot
	// disagree) — never by whether a snippet was passed.
	const openable = $derived(!!onActivate && !editing);
	const hasAction = $derived(
		shellActionShows({ action: !!action, header: showHeader, tier, actionFrom })
	);
	const opener = $derived(
		shellOpener({ openable, action: !!action, header: showHeader, tier, actionFrom })
	);
	/** The frame carries the role — only when nothing interactive is nested in it. */
	const wholeTile = $derived(opener === 'frame');
	/** The header carries the role — it and the action are siblings, so neither
	 *  swallows the other's Enter. */
	const headerOpener = $derived(opener === 'header');
	// Spread rather than inline attributes: a conditional `role`/`tabindex` pair
	// the compiler cannot see through reads to it as a tabbable non-interactive div.
	const activation = $derived(
		wholeTile ? { role: 'button', tabindex: 0, 'aria-label': label ?? title } : {}
	);

	/** Everything that owns its own press: an event starting inside one of these
	 *  belongs to the CONTROL, not to the tile. The `[role=…]` matches have to
	 *  exclude the frame itself, which IS `role="button"` in the whole-tile case
	 *  and would otherwise swallow every click on its own content. */
	const OWN_PRESS =
		'a[href],button,input,select,textarea,label,summary,[role="button"],[role="link"],[role="checkbox"],[role="switch"],[role="menuitem"],[role="tab"],[contenteditable="true"]';

	function fromOwnControl(e: Event): boolean {
		const t = e.target as Element | null;
		if (!t || t === e.currentTarget) return false;
		const hit = t.closest?.(OWN_PRESS) ?? null;
		return !!hit && hit !== e.currentTarget;
	}

	function open() {
		if (openable) onActivate?.();
	}
	function onclick(e: MouseEvent) {
		if (!openable || fromOwnControl(e)) return;
		onActivate?.();
	}
	function onkeydown(e: KeyboardEvent) {
		if (!wholeTile) return;
		// keydown BUBBLES. Without this guard, Enter on any control the body
		// renders would open the tile instead of pressing the control — the frame
		// is only ever activating ITSELF.
		if (e.target !== e.currentTarget) return;
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			onActivate?.();
		}
	}
</script>

<div
	bind:clientWidth={fw}
	bind:clientHeight={fh}
	class="flex h-full w-full min-w-0 flex-col overflow-hidden rounded-xl border {bare
		? ''
		: SHELL_PAD[tier].class} {openable
		? 'cursor-pointer transition-colors hover:bg-muted/40'
		: ''} {klass}"
	{...activation}
	{onclick}
	{onkeydown}
>
	{#if showHeader}
		<!-- `min-w-0` on the flex parent is what lets the title truncate instead of
		     pushing the chevron out of the box. -->
		<div class="flex min-w-0 shrink-0 items-center gap-1.5 {tier === 'strip' ? 'mb-1' : 'mb-1.5'}">
			{#if headerOpener}
				<!-- `self-stretch` + `pointer-coarse:min-h-9`: a header line is 16–20 px
				     against rule 7's 36 px floor, and stretching it to the row the action
				     already makes 36 px tall costs no layout. `text-left` because a
				     button centres its text by default. -->
				<button
					type="button"
					class="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-sm text-left transition-colors pointer-coarse:min-h-9 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					aria-label={label ?? title}
					onclick={open}
				>
					{#if iconText && wideHead}
						<span
							class="grid shrink-0 place-items-center {SHELL_HEAD_ICON[tier]}"
							aria-hidden="true"><span class="text-[0.9em] leading-none">{iconText}</span></span
						>
					{:else if Icon && wideHead}
						<Icon class="{SHELL_HEAD_ICON[tier]} shrink-0 text-primary" />
					{/if}
					<span
						class="min-w-0 flex-1 truncate font-medium text-muted-foreground {SHELL_HEAD_TEXT[
							tier
						]}">{title}</span
					>
					{#if chevron && wideHead}
						<ChevronRight class="{SHELL_HEAD_ICON[tier]} shrink-0 text-muted-foreground/70" />
					{/if}
				</button>
			{:else}
				{#if iconText && wideHead}
					<span class="grid shrink-0 place-items-center {SHELL_HEAD_ICON[tier]}" aria-hidden="true"
						><span class="text-[0.9em] leading-none">{iconText}</span></span
					>
				{:else if Icon && wideHead}
					<Icon class="{SHELL_HEAD_ICON[tier]} shrink-0 text-primary" />
				{/if}
				<span
					class="min-w-0 flex-1 truncate font-medium text-muted-foreground {SHELL_HEAD_TEXT[tier]}"
					>{title}</span
				>
			{/if}
			<!-- `hasAction`, not `action`: below `actionFrom` the snippet is not
			     rendered at all, so no empty wrapper is left behind taking the gap. -->
			{#if hasAction && action}
				<span class="flex shrink-0 items-center gap-0.5">{@render action(box)}</span>
			{/if}
			{#if chevron && wideHead && !headerOpener}
				<ChevronRight class="{SHELL_HEAD_ICON[tier]} shrink-0 text-muted-foreground/70" />
			{/if}
		</div>
	{/if}

	<!-- `min-h-0` is load-bearing: without it a flex child refuses to shrink below
	     its content and the overflow reappears one level down. -->
	<div bind:clientWidth={bw} bind:clientHeight={bh} class="min-h-0 min-w-0 flex-1 {bodyClass}">
		{@render children(box)}
	</div>
</div>
