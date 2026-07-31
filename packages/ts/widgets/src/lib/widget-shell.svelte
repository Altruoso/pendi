<script lang="ts">
	// The shared widget frame. Every widget hand-rolled `flex h-full w-full flex-col
	// overflow-hidden rounded-xl border p-3` plus its own header, and those headers
	// are exactly what wrapped to three lines inside a 124 px phone tile. This owns
	// the four things that were being re-derived (and mis-derived) per widget:
	//
	//   1. THE MEASUREMENT. Two boxes, because they answer different questions:
	//      the FRAME's pixels decide the tier (the ladder is calibrated against
	//      `n × cell − 2 × margin`, i.e. the cell), and the BODY's pixels are what
	//      the content paints into — the row budget and the aspect. A widget stops
	//      writing `const tiny = cw < 150 && ch < 150` AND stops re-binding a second
	//      `clientWidth` on its own inner div to get a number it can size from.
	//      `box.h` is a row budget: `rowsIn(box, { reserve: myChromeH })`.
	//   2. THE FRAME. Border, radius, overflow, and padding that SCALES with the
	//      tier (a 124 px box cannot spare 12 px a side).
	//   3. THE HEADER. Icon + title + optional action + optional chevron, on ONE
	//      line, truncated, and AUTOMATICALLY SUPPRESSED below `headerFrom`
	//      (default `strip`) — so micro and nano never render one at all, and a
	//      narrow `rail` renders the title without the icon and chevron.
	//   4. THE BODY. A `min-h-0 flex-1` region that fills whatever is left, so a
	//      layout fills the box instead of floating in it (DESIGN.md, rule 6).
	//
	// Strictly OPT-IN: nothing in `impl/` is required to use it. Adopt it where it
	// removes code, keep a bespoke frame where the widget genuinely is the frame
	// (the Showcase's edge-to-edge media, the Tree's canvas).
	//
	// ```svelte
	// <WidgetShell title="On your plate" icon={ListTodo} chevron onActivate={onOpen} {editing} {size}
	//   actionFrom="card">
	//   {#snippet action()}
	//     <button class="grid size-9 place-items-center rounded-md …">…</button>
	//   {/snippet}
	//   {#snippet children(box)}
	//     {#if box.tier === 'micro'}
	//       <p class="text-3xl font-semibold tabular-nums">{open.length}</p>
	//     {:else}
	//       …open.slice(0, rowsIn(box, { reserve: inputH })) …
	//     {/if}
	//   {/snippet}
	// </WidgetShell>
	// ```
	//
	// WHO IS THE BUTTON. A `role="button"` wrapper around an interactive descendant
	// is an ARIA violation and, worse, its keydown handler SWALLOWS the descendant's:
	// keydown bubbles, so pressing Enter on the `action` button used to open the tile
	// instead of pressing the button. WCAG 2.2 AA is a floor (PRODUCT.md), so the rule
	// is structural — but it moves the ROLE, never the tap target. Two decisions, and
	// they are separate on purpose:
	//
	//   1. THE POINTER TARGET IS ALWAYS THE WHOLE TILE (whenever it opens at all). A
	//      press anywhere in the frame that did not land on a control opens the
	//      widget. Handing the opener to the header ALONE made the only tap target a
	//      306 × 17 line — under `TAP_MIN_PX` (rule 7) — with 320 × 140 px of the tile
	//      dead below it.
	//   2. WHO CARRIES THE ROLE depends on whether an `action` really RENDERS, which
	//      is `actionFrom`'s job and NOT the presence of the snippet: a snippet prop
	//      is truthy even when its body emits nothing, so keying off `!!action` took
	//      the role away from tiles whose action had correctly dropped itself.
	//        - Nothing interactive inside (no action rendered, or no header to render
	//          one in at micro/nano): the FRAME is the button — `role="button"
	//          tabindex="0"`, Enter and Space.
	//        - An action renders: the frame keeps only its guarded click and the
	//          HEADER becomes a real `<button>` (icon + title + chevron), stretched to
	//          the header's full height and ≥ `TAP_MIN_PX` on a coarse pointer. The
	//          action is its SIBLING, so Tab reaches both and neither swallows the
	//          other.
	//
	// Either way the opener is a real button, so `onActivate` is always reachable by
	// keyboard — and pointer and keyboard agree: both ignore an event that a control
	// inside the tile owns (`fromOwnControl`, and the keydown's `currentTarget`
	// check), so a checkbox in the body is pressed and the tile does NOT open, with a
	// mouse exactly as with Enter. A widget whose BODY has its own controls should
	// still put its opener in `action`: the guard makes the behaviour right, but a
	// `role="button"` wrapping a control is invalid ARIA whatever the handlers do.
	//
	// The frame paints NO background on purpose: adoption is per-widget and
	// gradual, and a shell that added `bg-card` would leave the board a patchwork
	// of opaque and transparent tiles until the last widget converted. A widget
	// that wants a surface passes it in `class`.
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
		/**
		 * A leading MARK that is text rather than a glyph — an emoji the user chose.
		 * Takes the icon's slot and box when present, so `icon` stays the fallback.
		 *
		 * For the widgets whose header names a user's own thing rather than the
		 * widget: the Tracker header reads "📺 Episodes", where the registry's chart
		 * glyph would only have said "a tracker" — which the shape of the tile
		 * already says. A glyph cannot carry that, because the mark is data.
		 */
		iconText?: string;
		/** Smallest tier that still renders the header. Default `strip`, i.e. the
		 *  header is suppressed at `micro`/`nano`. Pass `'card'` when the widget's
		 *  strip layout is itself one horizontal row with no room above it.
		 *
		 *  Note this is a LADDER comparison, so it includes `rail` — a 124 px-wide
		 *  column. A rail keeps its title (it has the height to spend) but loses the
		 *  icon and the chevron: 14 px + 6 px each is a quarter of that width, and
		 *  the title is the only part that says what the tile is. */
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
		 *  it does is still reachable at a larger size, in the detail, or in config.
		 *
		 *  Where it renders MOVES the opener's role (not the tap target — that stays
		 *  the whole tile): the frame stops being a `role="button"` and the header
		 *  itself becomes the `<button>`, so this control and the opener are siblings
		 *  and Enter on one cannot fire the other. Which sizes it renders at is
		 *  `actionFrom`'s job — the shell has to KNOW, and it cannot see inside a
		 *  snippet. */
		action?: Snippet<[ContentBox]>;
		/** Smallest tier that still renders the `action`. The SHELL applies this, so
		 *  don't wrap the snippet's body in your own `{#if tierAtLeast(…)}` — the
		 *  shell would then believe an action is on screen when it is not, and take
		 *  `role="button"` off the tile to make room for nothing. Default `nano`:
		 *  wherever the header renders, so does the action.
		 *
		 *  A control that can't hold `TAP_MIN_PX` on the smaller boxes belongs at
		 *  `'card'` (see the gallery's reference shell) — and the capability it drops
		 *  has to exist at a larger size, in the detail, or in config.
		 *
		 *  For a condition that is NOT about size (read-only, nothing to add yet),
		 *  pass no snippet at all — `action={canAdd ? addButton : undefined}` — rather
		 *  than an `{#if}` inside one, for the same reason. */
		actionFrom?: ContentTier;
		/** Open the widget (usually `onOpen`). The whole tile is the pointer target;
		 *  the keyboard opener is the frame itself when nothing interactive is nested
		 *  in it, and the header button when an `action` renders.
		 *
		 *  A body with its OWN buttons should put the opener in `action` too — a
		 *  press inside a control never reaches `onActivate` (pointer or keyboard),
		 *  but `role="button"` around an interactive descendant is invalid ARIA. */
		onActivate?: () => void;
		/** Accessible name for the opener. Falls back to `title`. */
		label?: string;
		/** Board edit mode — activation is suppressed so drag/resize owns the cell. */
		editing?: boolean;
		/** The widget's size token, if it has one. Used ONLY for the pre-measure
		 *  frame: `fallbackTierOf(size)` is the token's shape capped at `card`, so
		 *  the first paint is closer without ever being larger than what follows. */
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

	// TWO measurements, and they are different boxes on purpose.
	//
	// `fw`/`fh` are the FRAME's — the box the CELL handed this widget. They decide
	// the TIER, the padding, and whether a header fits. The tier has to come from
	// here: TIER_BREAKPOINTS is calibrated against `n × cell − 2 × margin`, so
	// asking the body (which has already lost a border, two paddings and a header)
	// reads a 320-phone `tall` as `nano` and a desktop `panel` as `card` — every
	// widget obeying the documented ladder would then render one number inside a
	// 98 × 356 box. Padding has to come from here too, or the body's size would
	// depend on a value derived from the body's size.
	//
	// `bw`/`bh` are the BODY's — the region `children` actually paints into. That
	// is the box a widget budgets rows from ("do three rows fit?") and reads the
	// aspect of, so those are the pixels on `box`. Handing it the frame's numbers
	// overstated the room by 2×padding plus the whole header row (~26 px at
	// `card`) — over a list row's worth of lie.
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
	// A single-cell-wide header (a `rail`) is 124 px on the narrowest phone. The
	// icon and the chevron cost ~20 px each there — a third of the line — and the
	// title is the only part that carries meaning, so they drop and it keeps the
	// full width. Nothing is lost: the opener is still the whole header.
	// One predicate, shared with any widget that also draws the mark in its body
	// (the Tracker's emoji) — see `shellShowsMark`.
	const wideHead = $derived(shellShowsMark(tier, true));

	// Where the opener lives — see WHO IS THE BUTTON above. Decided by whether the
	// action is really ON SCREEN (`shellActionShows`, which the markup below obeys
	// too, so the two cannot disagree), never by whether a snippet was passed.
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
	// Spread rather than inline attributes: the frame is a button ONLY in the
	// whole-tile case, and a conditional `role`/`tabindex` pair the compiler can't
	// see through reads to it as a tabbable non-interactive div.
	const activation = $derived(
		wholeTile ? { role: 'button', tabindex: 0, 'aria-label': label ?? title } : {}
	);

	/** Everything that owns its own press. A pointer event that started inside one
	 *  of these belongs to the CONTROL, not to the tile — the same thing the
	 *  keydown guard says with `e.target !== e.currentTarget`, so a body checkbox
	 *  behaves identically under a mouse and under Enter. `[role=…]` matches have
	 *  to exclude the frame itself, which IS `role="button"` in the whole-tile
	 *  case and would otherwise swallow every click on its own content. */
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
		<!-- One line, always. `min-w-0` on the flex parent is what actually lets the
		     title truncate instead of pushing the chevron out of the box. -->
		<div class="flex min-w-0 shrink-0 items-center gap-1.5 {tier === 'strip' ? 'mb-1' : 'mb-1.5'}">
			{#if headerOpener}
				<!-- A REAL button, and a sibling of the action rather than its ancestor.
				     `self-stretch` + `pointer-coarse:min-h-9` because a header line is
				     16–20 px and rule 7's floor is `TAP_MIN_PX` = 36: stretching it to the
				     row the action already makes 36 px tall costs no layout at all.
				     `text-left` because a button centres its text by default and a title
				     that suddenly centres itself at `card` is a visible regression. -->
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

	<!-- The body FILLS, and MEASURES ITSELF. `min-h-0` is load-bearing: without it a
	     flex child refuses to shrink below its content and the overflow reappears one
	     level down. The bindings are what make `box.w`/`box.h` the content's own
	     pixels rather than the frame's — see the two-measurement note in the script. -->
	<div bind:clientWidth={bw} bind:clientHeight={bh} class="min-h-0 min-w-0 flex-1 {bodyClass}">
		{@render children(box)}
	</div>
</div>
