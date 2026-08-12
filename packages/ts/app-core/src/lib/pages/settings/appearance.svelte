<script lang="ts">
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { Button } from '@pendi/ui/button';
	import Slider from '@pendi/ui/slider';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { cn } from '@pendi/ui';
	import { Check, ImagePlus } from '@lucide/svelte';
	import { MediaLibraryPicker, type WidgetLibrary } from '@pendi/widgets';
	import type { LibraryItemKind } from '@pendi/types';
	import {
		prefs,
		isThemeDefaultMask,
		themeDefaultMask,
		MIN_MASK_OPACITY,
		BACKGROUND_ROTATE_OPTIONS,
		BACKGROUND_TRANSITION_LABELS,
		THEME_LABELS,
		ACCENT_LABELS,
		APP_FONT_LABELS,
		CLOCK_LABELS,
		STYLE_LABELS,
		TODAY_VIEW_LABELS,
		type TodayView,
		type Accent,
		type AppFont,
		type Style,
		type BackgroundMask,
		type BackgroundPrefs,
		type BackgroundTransition,
		type Clock,
		type Theme
	} from '$lib/prefs.svelte.js';
	import { api } from '$lib/api.js';
	import { mediaLibrary } from '$lib/media-library.svelte.js';
	import { saveLibraryMediaItem } from '$lib/message-attachments.js';
	import { bionicText } from '$lib/bionic.js';

	// Swatches mirror the theme tokens in @pendi/ui app.css. Color only — the
	// edge language is the `style` axis below and applies to every one of these.
	const themes: { id: Theme; bg: string; fg: string }[] = [
		{ id: 'dawn', bg: 'oklch(0.965 0.012 75)', fg: 'oklch(0.3 0.02 60)' },
		{ id: 'dusk', bg: 'oklch(0.24 0.012 70)', fg: 'oklch(0.9 0.013 80)' },
		{ id: 'light', bg: 'oklch(1 0 0)', fg: 'oklch(0.129 0.042 264.7)' },
		{ id: 'dark', bg: 'oklch(0.129 0.042 264.7)', fg: 'oklch(0.984 0.003 247.9)' },
		{ id: 'contrast', bg: 'oklch(0.97 0.005 90)', fg: 'oklch(0.16 0.01 60)' },
		{ id: 'sand', bg: 'oklch(0.9 0.03 92)', fg: 'oklch(0.24 0.02 65)' },
		{ id: 'umber', bg: 'oklch(0.21 0.03 70)', fg: 'oklch(0.92 0.03 88)' },
		// Follows the OS appearance live — the split swatch hints light↔dark.
		{
			id: 'system',
			bg: 'linear-gradient(135deg, oklch(1 0 0) 0 50%, oklch(0.129 0.042 264.7) 50% 100%)',
			fg: 'oklch(0.55 0.02 265)'
		}
	];

	// The same mix app.css derives the neobrutalist edge from, so the preview
	// tile tracks the live theme instead of hard-coding one palette's ink.
	const NEO_INK = 'color-mix(in oklab, var(--foreground) 88%, var(--background))';

	// Style previews draw themselves from the LIVE theme's own tokens, so each
	// tile shows what that style would look like on whatever palette is active
	// right now — the whole point of splitting the axes. Written inline rather
	// than with utility classes because the tile must show the style it names,
	// not the style currently applied to the page around it.
	const styles: { id: Style; box: string; hint: string }[] = [
		{
			id: 'default',
			box: 'border:1px solid var(--border);border-radius:0.75rem;box-shadow:0 1px 3px 0 oklch(0 0 0 / 0.1)',
			hint: 'Soft edges, gentle depth'
		},
		{
			id: 'neobrutalist',
			box: `border:2px solid ${NEO_INK};border-right-width:4px;border-bottom-width:4px;border-radius:0.5rem`,
			hint: 'Ink edges, hard shadows'
		}
	];

	const accents: { id: Accent; color: string }[] = [
		{ id: 'clementine', color: 'oklch(0.68 0.16 55)' },
		{ id: 'sage', color: 'oklch(0.6 0.08 150)' },
		{ id: 'terracotta', color: 'oklch(0.58 0.13 40)' },
		{ id: 'sky', color: 'oklch(0.62 0.11 235)' },
		{ id: 'lavender', color: 'oklch(0.6 0.11 300)' },
		{ id: 'honey', color: 'oklch(0.74 0.13 85)' },
		{ id: 'slate', color: 'oklch(0.5 0.02 265)' }
	];

	const fonts: { id: AppFont; family: string; hint: string }[] = [
		{ id: 'default', family: 'var(--font-sans)', hint: 'Inter + Fraunces headings' },
		{
			id: 'atkinson',
			family: "'Atkinson Hyperlegible', sans-serif",
			hint: 'Designed for low vision, unambiguous letterforms'
		},
		{
			id: 'opendyslexic',
			family: "'OpenDyslexic', sans-serif",
			hint: 'Weighted bottoms help dyslexic readers keep place'
		},
		{
			id: 'apple',
			family: "-apple-system, 'SF Pro Text', system-ui, sans-serif",
			hint: 'SF Pro, the native macOS / iOS system font'
		},
		{
			id: 'grotesk',
			family: "'Space Grotesk Variable', 'Space Grotesk', sans-serif",
			hint: 'Geometric grotesque — made for the Neobrutalist style'
		}
	];

	const PREVIEW = 'A calm morning, a good plan, and a day worth living.';

	const clocks: { id: Clock; eg: string }[] = [
		{ id: '24h', eg: '14:30' },
		{ id: '12h', eg: '2:30 PM' }
	];

	// Simple first: it's the default, and reading the calm option first is the
	// point of it. Switching costs nothing — the board arrangement is kept either
	// way, so Advanced comes back exactly as it was left.
	const todayViews: { id: TodayView; hint: string }[] = [
		{ id: 'simple', hint: 'Just your day, on a timeline' },
		{ id: 'advanced', hint: 'Widgets you arrange yourself' }
	];

	// ── Background ────────────────────────────────────────────────────────────
	// The app behind this page IS the preview: every slider writes straight to
	// the prefs store, and the backdrop behind the settings re-renders live.
	const background = $derived(prefs.current.background);
	const transitions: BackgroundTransition[] = ['fade', 'slide', 'zoom'];

	// The same asset capability the Showcase picker runs on (list/upload/delete
	// with cache coherence); the tree studio is never offered from here.
	const backgroundLibrary: WidgetLibrary = {
		list: (kinds?: LibraryItemKind[]) => api.listLibraryItems(kinds),
		uploadMedia: async (file, onProgress) => {
			const created = await saveLibraryMediaItem(file, onProgress);
			mediaLibrary.prime(created);
			return created;
		},
		deleteItem: async (id) => {
			await api.deleteLibraryItem(id);
			mediaLibrary.invalidate(id);
		},
		openTreeStudio: () => {}
	};

	let pickerOpen = $state(false);
	let draftIds = $state<string[]>([]);

	function openPicker() {
		draftIds = [...(prefs.current.background?.itemIds ?? [])];
		pickerOpen = true;
	}

	function applyPicker() {
		const cur = prefs.current.background;
		if (!draftIds.length) {
			prefs.set('background', null);
		} else if (cur) {
			prefs.set('background', { ...cur, itemIds: [...draftIds] });
		} else {
			// First pick: the mask starts from the active theme's surface tone, so
			// the result already looks composed before touching a slider.
			prefs.set('background', {
				itemIds: [...draftIds],
				mask: themeDefaultMask(prefs.current.theme),
				imageOpacity: 100,
				rotate: 30,
				transition: 'fade'
			});
		}
		pickerOpen = false;
	}

	// Switching theme re-seeds the mask ONLY when it is still a shipped default
	// (the user never tuned it) — Dawn's linen default over Dusk would fall to
	// ~1.4:1 against the light foreground, and the AA guarantee only holds for
	// the preset tuned to the active theme. A hand-tuned mask is theirs to keep.
	function pickTheme(id: Theme) {
		prefs.set('theme', id);
		const bg = prefs.current.background;
		if (bg && isThemeDefaultMask(bg.mask)) {
			prefs.set('background', { ...bg, mask: themeDefaultMask(id) });
		}
	}

	function patchBackground(patch: Partial<BackgroundPrefs>) {
		const cur = prefs.current.background;
		if (cur) prefs.set('background', { ...cur, ...patch });
	}

	function patchMask(key: keyof BackgroundMask, value: number) {
		const cur = prefs.current.background;
		if (cur) prefs.set('background', { ...cur, mask: { ...cur.mask, [key]: value } });
	}
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Appearance & accessibility</h1>
	<p class="text-sm text-muted-foreground">
		How Pendi looks and reads. These apply on this device.
	</p>
</header>

<div class="space-y-6">
	<!-- Theme -->
	<section class="space-y-3 rounded-xl border p-4">
		<Label class="text-sm font-medium">Theme</Label>
		<div class="grid grid-cols-3 gap-3 sm:grid-cols-5">
			{#each themes as t (t.id)}
				<button
					type="button"
					onclick={() => pickTheme(t.id)}
					aria-pressed={prefs.current.theme === t.id}
					class="group space-y-1.5 text-left focus-visible:outline-none"
				>
					<span
						class={cn(
							'relative flex aspect-[5/3] items-center justify-center rounded-lg border-2 transition',
							prefs.current.theme === t.id
								? 'border-primary'
								: 'border-border group-hover:border-foreground/30 group-focus-visible:border-foreground/40'
						)}
						style={`background:${t.bg};color:${t.fg}`}
					>
						<span class="text-lg leading-none" aria-hidden="true">Aa</span>
						{#if prefs.current.theme === t.id}
							<span
								class="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
							>
								<Check class="size-3" />
							</span>
						{/if}
					</span>
					<span
						class={cn(
							'block truncate text-center text-xs',
							prefs.current.theme === t.id ? 'font-medium text-foreground' : 'text-muted-foreground'
						)}
					>
						{THEME_LABELS[t.id]}
					</span>
				</button>
			{/each}
		</div>
	</section>

	<!-- Style — independent of theme: this is how surfaces are DRAWN, not their color -->
	<section class="space-y-3 rounded-xl border p-4">
		<div class="space-y-0.5">
			<Label class="text-sm font-medium">Style</Label>
			<p class="text-xs text-muted-foreground">
				How edges and depth are drawn. Works with any theme above.
			</p>
		</div>
		<div class="grid grid-cols-2 gap-3 sm:max-w-md">
			{#each styles as s (s.id)}
				<button
					type="button"
					onclick={() => prefs.set('style', s.id)}
					aria-pressed={prefs.current.style === s.id}
					class="group space-y-1.5 text-left focus-visible:outline-none"
				>
					<span
						class={cn(
							'relative flex aspect-[5/3] items-center justify-center rounded-lg border-2 transition',
							prefs.current.style === s.id
								? 'border-primary'
								: 'border-border group-hover:border-foreground/30 group-focus-visible:border-foreground/40'
						)}
					>
						<!-- The tile inside is the actual preview; the frame around it is
						     just the selection affordance, shared with the theme grid. -->
						<span class="size-3/5 bg-card" style={s.box}></span>
						{#if prefs.current.style === s.id}
							<span
								class="absolute -top-1.5 -right-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
							>
								<Check class="size-3" />
							</span>
						{/if}
					</span>
					<span class="block space-y-0.5">
						<span
							class={cn(
								'block truncate text-center text-xs',
								prefs.current.style === s.id
									? 'font-medium text-foreground'
									: 'text-muted-foreground'
							)}
						>
							{STYLE_LABELS[s.id]}
						</span>
						<span class="block truncate text-center text-[0.6875rem] text-muted-foreground">
							{s.hint}
						</span>
					</span>
				</button>
			{/each}
		</div>
	</section>

	<!-- Accent -->
	<section class="space-y-3 rounded-xl border p-4">
		<Label class="text-sm font-medium">Accent</Label>
		<div class="flex flex-wrap gap-3">
			{#each accents as a (a.id)}
				<button
					type="button"
					onclick={() => prefs.set('accent', a.id)}
					aria-pressed={prefs.current.accent === a.id}
					title={ACCENT_LABELS[a.id]}
					aria-label={ACCENT_LABELS[a.id]}
					class={cn(
						// Plain `border`, no color class: these swatches are hand-rolled, so
						// the neobrutalist style has no data-slot to hook and they were the
						// one edgeless thing on this page. Left uncolored so the base layer's
						// `* { border-color: var(--border) }` supplies it — a hairline rim
						// under the default style (matching the theme swatches' own border
						// above) and the 2px ink edge under Neobrutalist, from one class.
						'flex size-9 items-center justify-center rounded-full border ring-offset-2 ring-offset-background transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
						prefs.current.accent === a.id ? 'ring-2 ring-foreground' : 'hover:scale-110'
					)}
					style={`background:${a.color}`}
				>
					{#if prefs.current.accent === a.id}
						<Check class="size-4 text-white" />
					{/if}
				</button>
			{/each}
		</div>
	</section>

	<!-- Background -->
	<section class="space-y-3 rounded-xl border p-4">
		<div class="flex items-center justify-between gap-4">
			<div class="space-y-0.5">
				<Label class="text-sm font-medium">Background</Label>
				<p class="text-xs text-muted-foreground">Your own photos behind the whole app.</p>
			</div>
			{#if background}
				<Button variant="ghost" size="sm" onclick={() => prefs.set('background', null)}>
					Reset to theme
				</Button>
			{/if}
		</div>

		{#if prefs.resolvedTheme === 'contrast'}
			<p class="rounded-lg bg-muted/50 px-3 py-2.5 text-sm text-muted-foreground">
				The high-contrast theme keeps a plain background.
			</p>
		{:else}
			<div class="flex flex-wrap items-center gap-2">
				{#each background?.itemIds ?? [] as id (id)}
					{@const m = mediaLibrary.resolve(id)}
					{#if m}
						<span class="block size-12 overflow-hidden rounded-lg border">
							{#if m.isVideo}
								<video
									src={m.url}
									muted
									playsinline
									preload="metadata"
									class="size-full object-cover"
								></video>
							{:else}
								<img src={m.url} alt="" class="size-full object-cover" />
							{/if}
						</span>
					{/if}
				{/each}
				<Button variant="outline" size="sm" onclick={openPicker}>
					<ImagePlus class="size-4" />
					{background ? 'Change photos' : 'Choose photos'}
				</Button>
			</div>

			{#if background}
				<div class="grid gap-x-6 gap-y-3 pt-1 sm:grid-cols-2">
					<div class="space-y-1">
						<div class="flex items-baseline justify-between">
							<Label class="text-xs font-medium text-muted-foreground">Tint hue</Label>
							<span class="text-xs tabular-nums text-muted-foreground"
								>{Math.round(background.mask.h)}°</span
							>
						</div>
						<Slider
							min={0}
							max={360}
							aria-label="Tint hue"
							bind:value={() => background?.mask.h ?? 0, (v) => patchMask('h', v)}
						/>
					</div>
					<div class="space-y-1">
						<div class="flex items-baseline justify-between">
							<Label class="text-xs font-medium text-muted-foreground">Tint saturation</Label>
							<span class="text-xs tabular-nums text-muted-foreground"
								>{Math.round(background.mask.s)}%</span
							>
						</div>
						<Slider
							min={0}
							max={100}
							aria-label="Tint saturation"
							bind:value={() => background?.mask.s ?? 0, (v) => patchMask('s', v)}
						/>
					</div>
					<div class="space-y-1">
						<div class="flex items-baseline justify-between">
							<Label class="text-xs font-medium text-muted-foreground">Tint lightness</Label>
							<span class="text-xs tabular-nums text-muted-foreground"
								>{Math.round(background.mask.l)}%</span
							>
						</div>
						<Slider
							min={0}
							max={100}
							aria-label="Tint lightness"
							bind:value={() => background?.mask.l ?? 0, (v) => patchMask('l', v)}
						/>
					</div>
					<div class="space-y-1">
						<div class="flex items-baseline justify-between">
							<Label class="text-xs font-medium text-muted-foreground">Tint strength</Label>
							<span class="text-xs tabular-nums text-muted-foreground"
								>{Math.round(background.mask.opacity)}%</span
							>
						</div>
						<Slider
							min={MIN_MASK_OPACITY}
							max={100}
							aria-label="Tint strength"
							bind:value={
								() => background?.mask.opacity ?? MIN_MASK_OPACITY, (v) => patchMask('opacity', v)
							}
						/>
					</div>
					<div class="space-y-1">
						<div class="flex items-baseline justify-between">
							<Label class="text-xs font-medium text-muted-foreground">Photo opacity</Label>
							<span class="text-xs tabular-nums text-muted-foreground"
								>{Math.round(background.imageOpacity)}%</span
							>
						</div>
						<Slider
							min={0}
							max={100}
							aria-label="Photo opacity"
							bind:value={
								() => background?.imageOpacity ?? 100, (v) => patchBackground({ imageOpacity: v })
							}
						/>
					</div>
				</div>

				{#if background.itemIds.length > 1}
					<div class="grid gap-3 sm:grid-cols-2">
						<div>
							<p class="mb-1 text-xs font-medium text-muted-foreground">Rotate</p>
							<div class="grid grid-cols-2 gap-1">
								{#each BACKGROUND_ROTATE_OPTIONS as r (r.value)}
									<button
										type="button"
										onclick={() => patchBackground({ rotate: r.value })}
										class={cn(
											'rounded-md border px-2 py-1 text-xs transition-colors',
											background.rotate === r.value
												? 'border-primary bg-primary/10 text-primary'
												: 'text-muted-foreground hover:bg-muted'
										)}>{r.label}</button
									>
								{/each}
							</div>
						</div>
						<div>
							<p class="mb-1 text-xs font-medium text-muted-foreground">Transition</p>
							<div class="flex gap-1">
								{#each transitions as t (t)}
									<button
										type="button"
										onclick={() => patchBackground({ transition: t })}
										class={cn(
											'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
											background.transition === t
												? 'border-primary bg-primary/10 text-primary'
												: 'text-muted-foreground hover:bg-muted'
										)}>{BACKGROUND_TRANSITION_LABELS[t]}</button
									>
								{/each}
							</div>
						</div>
					</div>
				{/if}
			{/if}
		{/if}
	</section>

	<!-- App font -->
	<section class="space-y-3 rounded-xl border p-4">
		<Label class="text-sm font-medium">Typeface</Label>
		<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
			{#each fonts as f (f.id)}
				<button
					type="button"
					onclick={() => prefs.set('appFont', f.id)}
					aria-pressed={prefs.current.appFont === f.id}
					class={cn(
						// rounded-xl, not -lg: these are option CARDS, not controls, and the
						// radius tier is what tells the neobrutalist style which is which
						// (see DESIGN.md). At -lg they were the one card-shaped surface on
						// this page left with a flat, even edge.
						'flex min-h-24 flex-col justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition',
						prefs.current.appFont === f.id
							? 'border-primary bg-primary/5'
							: 'border-border hover:bg-muted'
					)}
				>
					<span class="text-xl leading-none" style={`font-family:${f.family}`}>Ag</span>
					<span class="space-y-0.5">
						<span class="block text-xs font-medium">{APP_FONT_LABELS[f.id]}</span>
						<span class="block text-xs leading-tight text-muted-foreground">{f.hint}</span>
					</span>
				</button>
			{/each}
		</div>
	</section>

	<!-- Bionic reading -->
	<section class="space-y-3 rounded-xl border p-4">
		<div class="flex items-center justify-between gap-4">
			<div class="space-y-0.5">
				<Label for="bionic" class="text-sm font-medium">Bionic reading</Label>
				<p class="text-xs text-muted-foreground">
					Bold the start of each word to guide the eye through articles and summaries.
				</p>
			</div>
			<Switch
				id="bionic"
				checked={prefs.current.bionic}
				onCheckedChange={(v) => prefs.set('bionic', v)}
			/>
		</div>
		<p class="rounded-lg bg-muted/50 px-3 py-2.5 text-sm leading-relaxed">
			{#if prefs.current.bionic}
				<!-- eslint-disable-next-line svelte/no-at-html-tags — bionicText escapes everything -->
				{@html bionicText(PREVIEW)}
			{:else}
				{PREVIEW}
			{/if}
		</p>
	</section>

	<!-- Today's layout -->
	<section class="space-y-3 rounded-xl border p-4">
		<div class="space-y-1">
			<Label class="text-sm font-medium">Today screen</Label>
			<p class="text-xs text-muted-foreground">
				Your widgets are kept either way — Advanced comes back exactly as you left it.
			</p>
		</div>
		<div class="grid grid-cols-2 gap-3 sm:max-w-xs">
			{#each todayViews as t (t.id)}
				<button
					type="button"
					onclick={() => prefs.set('todayView', t.id)}
					aria-pressed={prefs.current.todayView === t.id}
					class={cn(
						// Same card tier as the clock + typeface options.
						'rounded-xl border px-3 py-2.5 text-center transition',
						prefs.current.todayView === t.id
							? 'border-primary bg-primary/5'
							: 'border-border hover:bg-muted'
					)}
				>
					<span
						class={cn(
							'block text-sm',
							prefs.current.todayView === t.id
								? 'font-medium text-foreground'
								: 'text-muted-foreground'
						)}
					>
						{TODAY_VIEW_LABELS[t.id]}
					</span>
					<span class="block text-xs text-muted-foreground">{t.hint}</span>
				</button>
			{/each}
		</div>
	</section>

	<!-- Clock format -->
	<section class="space-y-3 rounded-xl border p-4">
		<Label class="text-sm font-medium">Clock</Label>
		<div class="grid grid-cols-2 gap-3 sm:max-w-xs">
			{#each clocks as c (c.id)}
				<button
					type="button"
					onclick={() => prefs.set('clock', c.id)}
					aria-pressed={prefs.current.clock === c.id}
					class={cn(
						// Same card tier as the typeface options above.
						'rounded-xl border px-3 py-2.5 text-center transition',
						prefs.current.clock === c.id
							? 'border-primary bg-primary/5'
							: 'border-border hover:bg-muted'
					)}
				>
					<span
						class={cn(
							'block text-sm',
							prefs.current.clock === c.id ? 'font-medium text-foreground' : 'text-muted-foreground'
						)}
					>
						{CLOCK_LABELS[c.id]}
					</span>
					<span class="block text-xs tabular-nums text-muted-foreground">{c.eg}</span>
				</button>
			{/each}
		</div>
	</section>
</div>

<ResponsiveModal
	bind:open={pickerOpen}
	title="Background photos"
	description="Pick one, or a few to rotate through."
>
	<div class="space-y-4">
		<MediaLibraryPicker library={backgroundLibrary} bind:selectedIds={draftIds} noun="background" />
		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (pickerOpen = false)}>Cancel</Button>
			<Button onclick={applyPicker} disabled={!draftIds.length && !background}>
				{draftIds.length === 0
					? 'Remove background'
					: draftIds.length > 1
						? `Use ${draftIds.length} photos`
						: 'Use this photo'}
			</Button>
		</div>
	</div>
</ResponsiveModal>
