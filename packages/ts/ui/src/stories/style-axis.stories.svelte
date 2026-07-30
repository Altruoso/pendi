<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';
	import * as Select from '$lib/components/ui/select/index.js';
	import * as Tabs from '$lib/components/ui/tabs/index.js';
	import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import * as Avatar from '$lib/components/ui/avatar/index.js';
	import Slider from '$lib/components/slider.svelte';
	import { Label } from '$lib/components/ui/label/index.js';

	// The inventory sheet for the `data-style` axis. Flip the Style toolbar
	// (default ↔ neobrutalist) against any Theme and every control that owns an
	// edge should change together — this story exists so a control that quietly
	// misses the style is visible in one screen instead of found in the app.
	const { Story } = defineMeta({
		title: 'Design system/Style axis',
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'Every surface that draws an edge, side by side. Use the **Style** toolbar to compare `default` against `neobrutalist`, and the **Theme** toolbar to confirm the style stays colorless — ink on light themes, chalk on dark.'
				}
			}
		}
	});
</script>

<script lang="ts">
	let checked = $state(true);
	let on = $state(true);
	let toggle = $state(['bold']);
	let selected = $state('medium');
	let level = $state(45);
	let dialogOpen = $state(false);
</script>

<Story name="Every control">
	<div class="space-y-6 p-6">
		<!-- Container box: the 2/4/4/2 weighting only applies at this radius tier. -->
		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Container box (rounded-xl + border)</Label>
			<p class="text-xs text-muted-foreground">
				Static containers carry double weight on the right and bottom.
			</p>
		</section>

		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Buttons</Label>
			<div class="flex flex-wrap items-center gap-2">
				<Button>Default</Button>
				<Button variant="secondary">Secondary</Button>
				<Button variant="outline">Outline</Button>
				<Button variant="destructive">Destructive</Button>
				<Button variant="ghost">Ghost</Button>
				<Button variant="link">Link</Button>
				<Button size="icon" aria-label="icon">+</Button>
				<Button class="rounded-full">Fully rounded</Button>
			</div>
			<!-- Disabled: the chat send button sits disabled whenever the draft is
			     empty, which is most of the time it is looked at. -->
			<div class="flex flex-wrap items-center gap-2">
				<Button disabled>Disabled default</Button>
				<Button size="icon" disabled aria-label="disabled icon">+</Button>
				<Button variant="outline" disabled>Disabled outline</Button>
			</div>
		</section>

		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Badges / chips / pills</Label>
			<div class="flex flex-wrap items-center gap-2">
				<Badge>Default</Badge>
				<Badge variant="secondary">Secondary</Badge>
				<Badge variant="outline">Outline</Badge>
				<Badge variant="destructive">Destructive</Badge>
				<Badge variant="ghost">Ghost</Badge>
			</div>
			<!-- Hand-rolled pill, the shape used for chip rails across the app. -->
			<div class="flex flex-wrap items-center gap-2">
				<span class="rounded-full border border-input px-3 py-1 text-xs">hand-rolled pill</span>
				<span class="rounded-lg border border-input px-3 py-1 text-xs">hand-rolled chip</span>
			</div>
			<!-- Avatars: the nav-pill account button. No border of their own, so the
			     style has to create one or they stay the one edgeless round thing. -->
			<div class="flex flex-wrap items-center gap-3">
				<Avatar.Root>
					<Avatar.Fallback>SH</Avatar.Fallback>
				</Avatar.Root>
				<Avatar.Root class="size-10">
					<Avatar.Fallback>PD</Avatar.Fallback>
				</Avatar.Root>
			</div>
		</section>

		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Form fields</Label>
			<Input placeholder="Input" />
			<Textarea placeholder="Textarea" />
			<Select.Root type="single" bind:value={selected}>
				<Select.Trigger class="w-48">{selected}</Select.Trigger>
				<Select.Content>
					<Select.Item value="low">low</Select.Item>
					<Select.Item value="medium">medium</Select.Item>
					<Select.Item value="high">high</Select.Item>
				</Select.Content>
			</Select.Root>
			<!-- Both switch sizes AND both states: the track is hand-sized in
			     fractional px around its border, so the ink edge changes its
			     geometry and the knob's travel has to be checked, not assumed. -->
			<div class="flex flex-wrap items-center gap-4">
				<span class="flex items-center gap-2 text-sm">
					<Checkbox bind:checked /> Checkbox
				</span>
				<span class="flex items-center gap-2 text-sm">
					<Checkbox checked={false} /> Unchecked
				</span>
				<span class="flex items-center gap-2 text-sm">
					<Switch bind:checked={on} /> on
				</span>
				<span class="flex items-center gap-2 text-sm">
					<Switch checked={false} /> off
				</span>
				<span class="flex items-center gap-2 text-sm">
					<Switch size="sm" checked={true} /> sm on
				</span>
				<span class="flex items-center gap-2 text-sm">
					<Switch size="sm" checked={false} /> sm off
				</span>
			</div>
		</section>

		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Slider</Label>
			<Slider min={0} max={100} bind:value={level} aria-label="Level" />
			<Slider min={0} max={100} value={80} showValue aria-label="With value" />
		</section>

		<!-- Chat: the outgoing bubble and the composer are hand-rolled in app-core
		     and own no edge utility, so they are reproduced here by their slots. -->
		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Chat surfaces (app-core shapes)</Label>
			<div class="flex flex-col items-end gap-1.5">
				<div
					data-slot="message-bubble"
					class="max-w-[85%] rounded-2xl rounded-br-md bg-primary/10 px-3 py-2 text-sm"
				>
					Outgoing — a bare tinted div, no border of its own.
				</div>
			</div>
			<div class="flex flex-col items-start gap-1.5">
				<div
					data-slot="message-bubble"
					class="max-w-[85%] rounded-2xl rounded-bl-md border bg-card px-3 py-2 text-sm"
				>
					Incoming — already carried `border`.
				</div>
			</div>
			<div
				data-slot="message-composer"
				class="flex max-h-32 min-h-11 flex-col justify-center rounded-md border bg-background px-3 py-2.5 text-sm text-muted-foreground"
			>
				Message composer
			</div>
		</section>

		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Tabs &amp; toggle group</Label>
			<Tabs.Root value="today">
				<Tabs.List>
					<Tabs.Trigger value="today">Today</Tabs.Trigger>
					<Tabs.Trigger value="week">Week</Tabs.Trigger>
					<Tabs.Trigger value="month">Month</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Root>
			<Tabs.Root value="today">
				<Tabs.List variant="line">
					<Tabs.Trigger value="today">Line variant</Tabs.Trigger>
					<Tabs.Trigger value="week">Second</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Root>
			<ToggleGroup.Root type="multiple" bind:value={toggle}>
				<ToggleGroup.Item value="bold">Bold</ToggleGroup.Item>
				<ToggleGroup.Item value="italic">Italic</ToggleGroup.Item>
				<ToggleGroup.Item value="under">Under</ToggleGroup.Item>
			</ToggleGroup.Root>
			<ToggleGroup.Root type="multiple" bind:value={toggle}>
				<ToggleGroup.Item value="bold" variant="outline">Outline</ToggleGroup.Item>
				<ToggleGroup.Item value="italic" variant="outline">Variant</ToggleGroup.Item>
			</ToggleGroup.Root>
		</section>

		<!-- Option cards: the settings pattern. rounded-xl puts them on the CARD
		     tier, so they take the 2/4/4/2 weighting like any other container. -->
		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Option cards (settings pattern)</Label>
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
				{#each [{ t: 'Pendi default', h: 'Inter + Fraunces headings', f: 'var(--font-sans)' }, { t: 'Space Grotesk', h: 'Geometric grotesque', f: "'Space Grotesk Variable', sans-serif" }, { t: 'Atkinson Hyperlegible', h: 'Designed for low vision', f: "'Atkinson Hyperlegible', sans-serif" }] as o (o.t)}
					<div
						class="flex min-h-24 flex-col justify-between gap-2 rounded-xl border px-3 py-2.5 text-left"
					>
						<span class="text-xl leading-none" style={`font-family:${o.f}`}>Ag</span>
						<span class="space-y-0.5">
							<span class="block text-xs font-medium">{o.t}</span>
							<span class="block text-xs leading-tight text-muted-foreground">{o.h}</span>
						</span>
					</div>
				{/each}
			</div>
		</section>

		<!-- Data drawings: the style squares every cap/join but must not outline
		     arcs or bars, and meter tracks grow so the edge does not eat the fill. -->
		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Meters &amp; timeline chips</Label>
			<!-- The meter-track and chart shapes, reproduced by slot rather than by
			     mounting the real charts: this sheet checks the STYLE hooks, and
			     the chart components each want a fully-modelled dataset. -->
			{#each [{ l: 'Vitality', v: 56, c: 'var(--kind-movement)' }, { l: 'Joy', v: 67, c: 'var(--kind-break)' }, { l: 'Calm', v: 38, c: 'var(--kind-rest)' }] as m (m.l)}
				<div class="space-y-1">
					<div class="flex items-baseline justify-between text-xs">
						<span class="font-medium">{m.l}</span>
						<span class="text-muted-foreground tabular-nums">{m.v}</span>
					</div>
					<div
						data-slot="meter-track"
						class="relative mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
					>
						<div class="absolute inset-y-0 left-0" style="background:{m.c}; width:{m.v}%"></div>
					</div>
				</div>
			{/each}
			<!-- No chart demo here on purpose: data drawings are exempt from this
			     style (see DESIGN.md). They must render identically either way. -->
			<div class="flex flex-wrap items-center gap-2">
				<span
					data-slot="timeline-chip"
					class="flex items-center gap-1 rounded-full bg-background/85 px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-[2px]"
				>
					Sunrise 6:42
				</span>
				<span
					data-slot="timeline-chip"
					class="flex items-center gap-1 rounded-full bg-background/85 px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-[2px]"
				>
					Easing awake
				</span>
			</div>
		</section>

		<section class="space-y-3 rounded-xl border p-4">
			<Label class="text-sm font-medium">Panels &amp; elevation</Label>
			<!-- Dialog is the one panel carrying no `shadow-*` of its own, so it was
			     the one the style left outlined-but-flat. 4px to match sheet-content,
			     since ResponsiveModal is a Dialog on desktop and a Sheet on phone. -->
			<Dialog.Root bind:open={dialogOpen}>
				<Dialog.Trigger
					>{#snippet child({ props })}
						<Button variant="outline" {...props}>Open dialog</Button>
					{/snippet}</Dialog.Trigger
				>
				<Dialog.Content>
					<Dialog.Header>
						<Dialog.Title>Dialog</Dialog.Title>
						<Dialog.Description>Ink ring plus a 4px hard offset.</Dialog.Description>
					</Dialog.Header>
				</Dialog.Content>
			</Dialog.Root>
			<Card.Root>
				<Card.Header>
					<Card.Title>Card</Card.Title>
					<Card.Description>ring-1, re-pointed at the ink</Card.Description>
				</Card.Header>
			</Card.Root>
			<div class="flex flex-wrap gap-3">
				{#each ['shadow-xs', 'shadow-sm', 'shadow-md', 'shadow-lg', 'shadow-xl'] as s (s)}
					<div class="rounded-lg bg-popover p-3 text-xs {s}">{s}</div>
				{/each}
			</div>
		</section>
	</div>
</Story>
