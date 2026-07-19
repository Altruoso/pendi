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
		type Accent,
		type AppFont,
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

	// Swatches mirror the theme tokens in @pendi/ui app.css.
	const themes: { id: Theme; bg: string; fg: string }[] = [
		{ id: 'dawn', bg: 'oklch(0.965 0.012 75)', fg: 'oklch(0.3 0.02 60)' },
		{ id: 'dusk', bg: 'oklch(0.24 0.012 70)', fg: 'oklch(0.9 0.013 80)' },
		{ id: 'light', bg: 'oklch(1 0 0)', fg: 'oklch(0.129 0.042 264.7)' },
		{ id: 'dark', bg: 'oklch(0.129 0.042 264.7)', fg: 'oklch(0.984 0.003 247.9)' },
		{ id: 'contrast', bg: 'oklch(0.97 0.005 90)', fg: 'oklch(0.16 0.01 60)' },
		// Follows the OS appearance live — the split swatch hints light↔dark.
		{
			id: 'system',
			bg: 'linear-gradient(135deg, oklch(1 0 0) 0 50%, oklch(0.129 0.042 264.7) 50% 100%)',
			fg: 'oklch(0.55 0.02 265)'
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
		}
	];

	const PREVIEW = 'A calm morning, a good plan, and a day worth living.';

	const clocks: { id: Clock; eg: string }[] = [
		{ id: '24h', eg: '14:30' },
		{ id: '12h', eg: '2:30 PM' }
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
						'flex size-9 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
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
						'flex min-h-24 flex-col justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition',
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
						'rounded-lg border px-3 py-2.5 text-center transition',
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
