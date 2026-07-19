<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ResponsiveModal from '$lib/components/responsive-modal.svelte';
	import type { NativeSheetRow } from '$lib/native-sheet.js';

	// Native row spec exercising the full row vocabulary: header, text, textfield,
	// datetime, select, toggle, action, submit. On an iOS native build (with the
	// bridge registered by the app shell) these render as a real liquid-glass
	// sheet; in Storybook no bridge exists, so the web fallback renders instead
	// (its demo body below mirrors just the core fields).
	const NATIVE_ROWS: NativeSheetRow[] = [
		{ id: 'heading', kind: 'header', label: 'Add a rhythm' },
		{ id: 'intro', kind: 'text', label: 'A small practice Pendi can weave into your days.' },
		{ id: 'name', kind: 'textfield', label: 'Name', placeholder: 'Morning pages' },
		{ id: 'cue', kind: 'textfield', label: 'Cue', placeholder: 'Right after coffee' },
		{ id: 'first-day', kind: 'datetime', label: 'First day', value: '2026-07-20T08:30:00' },
		{
			id: 'cadence',
			kind: 'select',
			label: 'Cadence',
			value: 'daily',
			options: [
				{ value: 'daily', label: 'Every day' },
				{ value: 'weekdays', label: 'Weekdays' },
				{ value: 'weekly', label: 'Once a week' }
			]
		},
		{ id: 'gentle', kind: 'toggle', label: 'Gentle reminder', on: true },
		{ id: 'suggest-cue', kind: 'action', label: 'Let Pendi suggest a cue', sfSymbol: 'sparkles' },
		{ id: 'save', kind: 'submit', label: 'Add rhythm' }
	];

	const WEEKDAYS = [
		'Monday',
		'Tuesday',
		'Wednesday',
		'Thursday',
		'Friday',
		'Saturday',
		'Sunday'
	] as const;

	// Storybook args carry a `children` slot the stories replace with their own
	// markup body; strip it so the spread never collides with the real body.
	function bodyless<T extends { children?: unknown }>(args: T): Omit<T, 'children'> {
		const { children, ...rest } = args;
		void children;
		return rest;
	}

	const { Story } = defineMeta({
		title: 'Components/ResponsiveModal',
		component: ResponsiveModal,
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The single platform-adaptive add/create/edit surface: a centered Dialog at 640px and up, a drag-to-dismiss bottom Sheet below (resize the canvas or use the viewport tool to see it), and a real native liquid-glass sheet on iOS when given a stable `id` plus native `rows`. The iOS path needs the bridge the app shell registers via `registerNativeSheet`, so it cannot run in Storybook; those stories fall back to the web variants. Every variant is height-capped and scrollable, and an open modal declares itself on the shared `overlay` store so the app shell can hide the nav pill.'
				}
			}
		},
		argTypes: {
			open: {
				control: false,
				description: 'Bindable open state. Every story drives it from a trigger button.'
			},
			onOpenChange: {
				control: false,
				description: 'Fired on open and close, for the non-bound `open={expr}` pattern.'
			},
			title: { control: 'text' },
			description: { control: 'text' },
			headed: {
				control: 'boolean',
				description: 'Show the visible header. Pass false when the body renders its own.'
			},
			id: {
				control: 'text',
				description: 'Stable id, required for the iOS native sheet path.'
			},
			rows: {
				control: 'object',
				description: 'Native row spec. With `id`, iOS renders these rows natively.'
			},
			onRow: {
				control: false,
				description: 'A native action row was tapped (iOS native sheet only).'
			},
			onField: {
				control: false,
				description: 'A native form field changed (iOS native sheet only).'
			},
			onSubmit: {
				control: false,
				description: 'A native submit row was tapped (iOS native sheet only).'
			},
			class: { control: 'text', description: 'Extra classes for the sheet / dialog surface.' },
			contentClass: {
				control: 'text',
				description: 'Alias of `class`, kept for existing callers.'
			},
			children: { control: false, description: 'The modal body snippet.' }
		},
		args: {
			title: 'Add a rhythm',
			description: 'A small practice Pendi can weave into your days.',
			headed: true
		}
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';

	let openDefault = $state(false);
	let openHeadless = $state(false);
	let openTall = $state(false);
	let openNative = $state(false);
	let lastChange = $state('not opened yet');
</script>

<Story
	name="Default"
	parameters={{
		docs: {
			description: {
				story:
					'A short add form. Bind `open` to a trigger; `onOpenChange` fires on both open and close. Narrow the canvas below 640px to get the drag-to-dismiss bottom sheet.'
			}
		}
	}}
>
	{#snippet template(args)}
		<div class="flex flex-col items-start gap-2">
			<Button onclick={() => (openDefault = true)}>+ Add rhythm</Button>
			<p class="text-muted-foreground text-xs">Last onOpenChange: {lastChange}</p>
		</div>
		<ResponsiveModal
			{...bodyless(args)}
			bind:open={openDefault}
			onOpenChange={(v) => (lastChange = v ? 'opened' : 'closed')}
		>
			<div class="space-y-4 px-1">
				<div class="space-y-1.5">
					<Label for="rhythm-name">Name</Label>
					<Input id="rhythm-name" placeholder="Morning pages" />
				</div>
				<div class="space-y-1.5">
					<Label for="rhythm-cue">Cue</Label>
					<Input id="rhythm-cue" placeholder="Right after coffee" />
				</div>
				<Button class="w-full" onclick={() => (openDefault = false)}>Add rhythm</Button>
			</div>
		</ResponsiveModal>
	{/snippet}
</Story>

<Story
	name="Headless body"
	args={{
		headed: false,
		title: 'Name this pursuit',
		description: 'Something you would say out loud.'
	}}
	parameters={{
		docs: {
			description: {
				story:
					'`headed={false}` hides the built-in header while keeping an sr-only title for accessibility. Use it when the body renders its own header.'
			}
		}
	}}
>
	{#snippet template(args)}
		<Button variant="outline" onclick={() => (openHeadless = true)}>Rename pursuit</Button>
		<ResponsiveModal {...bodyless(args)} bind:open={openHeadless}>
			<div class="space-y-4 px-1">
				<div class="space-y-1">
					<h2 class="text-foreground text-lg font-semibold tracking-tight">Name this pursuit</h2>
					<p class="text-muted-foreground text-sm">Something you would say out loud.</p>
				</div>
				<Input placeholder="Learn to bake sourdough" />
				<Button class="w-full" onclick={() => (openHeadless = false)}>Save</Button>
			</div>
		</ResponsiveModal>
	{/snippet}
</Story>

<Story
	name="Tall form (scrolls)"
	args={{
		title: 'Shape your week',
		description: 'A start time for each day. Pendi bends around these.',
		contentClass: 'sm:max-w-xl'
	}}
	parameters={{
		docs: {
			description: {
				story:
					'Every variant is height-capped (85vh dialog, safe-area-capped sheet) and scrolls internally, so a tall form never overflows the screen. Real product surfaces this tall group their controls into collapsible sections; the wall of fields here is intentional, to exercise the scroll. Also demonstrates `contentClass` widening the dialog.'
			}
		}
	}}
>
	{#snippet template(args)}
		<Button onclick={() => (openTall = true)}>Plan the week</Button>
		<ResponsiveModal {...bodyless(args)} bind:open={openTall}>
			<div class="space-y-4 px-1">
				{#each WEEKDAYS as day (day)}
					<div class="space-y-1.5">
						<Label for={`start-${day}`}>{day} start</Label>
						<Input id={`start-${day}`} type="time" value="08:30" />
					</div>
				{/each}
				<div class="space-y-1.5">
					<Label for="week-note">Anything Pendi should know?</Label>
					<Textarea
						id="week-note"
						rows={3}
						placeholder="Thursday evenings are for the climbing gym."
					/>
				</div>
				<Button class="w-full" onclick={() => (openTall = false)}>Save week shape</Button>
			</div>
		</ResponsiveModal>
	{/snippet}
</Story>

<Story
	name="Native rows (iOS only)"
	args={{ id: 'story-add-rhythm', rows: NATIVE_ROWS }}
	parameters={{
		docs: {
			description: {
				story:
					'With a stable `id` and native `rows`, an iOS native build presents a real liquid-glass sheet and reports interaction through `onRow` / `onField` / `onSubmit`. Storybook has no native bridge registered, so this story renders the web fallback; the web body should mirror the rows so both platforms see the same form.'
			}
		}
	}}
>
	{#snippet template(args)}
		<Button variant="secondary" onclick={() => (openNative = true)}>
			+ Add rhythm (native spec)
		</Button>
		<ResponsiveModal
			{...bodyless(args)}
			bind:open={openNative}
			onRow={(rowId) => console.log('native row', rowId)}
			onField={(rowId, value) => console.log('native field', rowId, value)}
			onSubmit={(rowId, values) => console.log('native submit', rowId, values)}
		>
			<div class="space-y-4 px-1">
				<div class="space-y-1.5">
					<Label for="native-name">Name</Label>
					<Input id="native-name" placeholder="Morning pages" />
				</div>
				<div class="space-y-1.5">
					<Label for="native-cue">Cue</Label>
					<Input id="native-cue" placeholder="Right after coffee" />
				</div>
				<Button class="w-full" onclick={() => (openNative = false)}>Add rhythm</Button>
			</div>
		</ResponsiveModal>
	{/snippet}
</Story>
