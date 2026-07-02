<script lang="ts">
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { cn } from '@pendi/ui';
	import { Check } from '@lucide/svelte';
	import {
		prefs,
		THEME_LABELS,
		ACCENT_LABELS,
		APP_FONT_LABELS,
		CLOCK_LABELS,
		type Accent,
		type AppFont,
		type Clock,
		type Theme
	} from '$lib/prefs.svelte.js';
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
					onclick={() => prefs.set('theme', t.id)}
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
