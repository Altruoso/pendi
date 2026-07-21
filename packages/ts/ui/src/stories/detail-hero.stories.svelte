<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import DetailHero from '$lib/components/detail-hero.svelte';
	import {
		BookOpen,
		Briefcase,
		Footprints,
		HeartHandshake,
		Moon,
		Sprout,
		UtensilsCrossed
	} from '@lucide/svelte';

	// One hero per kind of time, on the kind tokens from app.css. All six kinds
	// are visually equal in legitimacy; rest is never lesser than work.
	const KIND_HEROES = [
		{
			accent: 'var(--kind-work)',
			title: 'Deep work: thesis draft',
			meta: ['9:00–11:00 am', 'Work · while your energy is high'],
			icon: Briefcase
		},
		{
			accent: 'var(--kind-rest)',
			title: 'Wind-down reading',
			meta: ['9:30–10:15 pm', 'Rest · most evenings'],
			icon: Moon
		},
		{
			accent: 'var(--kind-movement)',
			title: 'Walk by the river',
			meta: ['5:30–6:00 pm', 'Movement · daylight left today'],
			icon: Footprints
		},
		{
			accent: 'var(--kind-break)',
			title: 'Lunch away from the desk',
			meta: ['12:30–1:15 pm', 'Meal · unhurried'],
			icon: UtensilsCrossed
		},
		{
			accent: 'var(--kind-connection)',
			title: 'Call Nani',
			meta: ['7:00–7:30 pm', 'Connection · Sundays'],
			icon: HeartHandshake
		},
		{
			accent: 'var(--kind-personal)',
			title: 'Tend the balcony garden',
			meta: ['8:00–8:20 am', 'Personal · a small daily kindness'],
			icon: Sprout
		}
	];

	const { Story } = defineMeta({
		title: 'Components/DetailHero',
		component: DetailHero,
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The one shared way a detail surface opens: the primary object rendered as an accent-tinted band with a left accent bar, an icon tile, the title at display size, and key facts beneath. Pure presentational; the accent is any CSS color, typically a kind or energy token, so it stays legible across every theme.'
				}
			}
		},
		argTypes: {
			accent: {
				control: 'text',
				description: 'CSS color the band tints from, e.g. `var(--kind-rest)`.'
			},
			title: { control: 'text' },
			meta: { control: 'object', description: 'Key facts, one muted line each; time range first.' },
			icon: {
				control: false,
				description: 'Snippet: the object glyph, rendered inside a tinted 40px tile.'
			},
			badge: {
				control: false,
				description: 'Snippet: a status pill riding the band top-right.'
			},
			actions: {
				control: false,
				description: 'Snippet: trailing controls under the meta (rare).'
			},
			class: { control: 'text' }
		},
		args: {
			accent: 'var(--kind-rest)',
			title: 'Wind-down reading',
			meta: ['9:30–10:15 pm', 'Rest · most evenings']
		}
	});
</script>

<script lang="ts">
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
</script>

<Story name="Default" />

<Story
	name="With icon"
	parameters={{
		docs: {
			description: { story: 'The `icon` snippet renders inside the accent-tinted 40px tile.' }
		}
	}}
>
	{#snippet template(args)}
		<div class="max-w-xl">
			<DetailHero {...args}>
				{#snippet icon()}
					<BookOpen class="size-5" />
				{/snippet}
			</DetailHero>
		</div>
	{/snippet}
</Story>

<Story
	name="With badge"
	args={{
		accent: 'var(--kind-movement)',
		title: 'Walk by the river',
		meta: ['5:30–6:00 pm', 'Movement · daylight left today']
	}}
	parameters={{
		docs: {
			description: {
				story:
					'The `badge` snippet rides the band top-right for an outcome. A missed block reads as neutral past, never as failure.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="max-w-xl">
			<DetailHero {...args}>
				{#snippet icon()}
					<Footprints class="size-5" />
				{/snippet}
				{#snippet badge()}
					<Badge variant="secondary">Done</Badge>
				{/snippet}
			</DetailHero>
		</div>
	{/snippet}
</Story>

<Story
	name="With actions"
	args={{
		accent: 'var(--kind-connection)',
		title: 'Call Nani',
		meta: ['7:00–7:30 pm', 'Connection · Sundays']
	}}
	parameters={{
		docs: {
			description: {
				story:
					'The `actions` snippet holds trailing controls under the meta; most details act below the band instead.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="max-w-xl">
			<DetailHero {...args}>
				{#snippet icon()}
					<HeartHandshake class="size-5" />
				{/snippet}
				{#snippet actions()}
					<div class="flex gap-2">
						<Button size="sm">Mark done</Button>
						<Button size="sm" variant="outline">Move to later</Button>
					</div>
				{/snippet}
			</DetailHero>
		</div>
	{/snippet}
</Story>

<Story
	name="Every kind of time"
	parameters={{
		// A deliberate fixed showcase: the template takes no args, so controls
		// would all be dead. Hide the panel instead of leaving it lying.
		controls: { disable: true },
		docs: {
			description: {
				story:
					'One hero per kind token: work, rest, movement, meal, connection, personal. Flip the theme toolbar to check legibility on every surface.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="grid max-w-5xl gap-3 md:grid-cols-2">
			{#each KIND_HEROES as hero (hero.title)}
				<DetailHero accent={hero.accent} title={hero.title} meta={hero.meta}>
					{#snippet icon()}
						<hero.icon class="size-5" />
					{/snippet}
				</DetailHero>
			{/each}
		</div>
	{/snippet}
</Story>

<Story
	name="Minimal"
	args={{
		accent: 'var(--energy-high)',
		title: 'A bright morning',
		meta: [],
		class: 'max-w-sm'
	}}
	parameters={{
		docs: {
			description: {
				story:
					'Title only, no icon, badge, meta, or actions; an energy token as the accent and a `class` constraining the width.'
			}
		}
	}}
/>
