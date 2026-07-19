<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TimeField, { formatTime } from '$lib/components/time-field.svelte';

	const { Story } = defineMeta({
		title: 'Components/TimeField',
		component: TimeField,
		tags: ['autodocs'],
		argTypes: {
			value: {
				control: false,
				description: 'Bindable canonical "HH:mm" 24h time; display alone honours hour12'
			},
			onValueChange: {
				control: false,
				description: 'Called with the canonical "HH:mm" value on every commit'
			},
			minuteStep: { control: 'number' },
			hour12: { control: 'boolean' },
			disabled: { control: 'boolean' },
			id: { control: 'text' },
			name: { control: 'text', description: 'Renders a hidden input for plain form posts' },
			placeholder: { control: 'text' },
			'aria-label': { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			'aria-label': 'Time'
		}
	});
</script>

<script lang="ts">
	// Backing runes for the bound demo.
	let lunchAt = $state<string | undefined>('12:30');
	let lastTimeChange = $state<string | null>(null);
</script>

<!-- Empty until the user picks: the placeholder invites, never presumes. -->
<Story name="Default" args={{ placeholder: 'Set a time' }} />

<Story name="Prefilled" args={{ value: '07:30', 'aria-label': 'Wake time' }} />

<!-- Display flips to 12-hour with AM/PM; the bound value stays "HH:mm" 24h. -->
<Story
	name="Twelve-hour display"
	args={{ value: '21:45', hour12: true, 'aria-label': 'Wind down' }}
/>

<!-- A coarser wheel for times that never need to land on the odd minute. -->
<Story
	name="Quarter-hour steps"
	args={{ value: '18:15', minuteStep: 15, 'aria-label': 'Dinner time' }}
/>

<Story
	name="In a form"
	args={{ value: '09:00', name: 'focusStart', id: 'focus-start', 'aria-label': 'Focus start' }}
/>

<Story name="Disabled" args={{ value: '08:00', disabled: true, 'aria-label': 'Locked time' }} />

<!-- Two-way binding plus onValueChange: the first caption reads the bound value
     back live as the popover wheels or typed field commit, the second echoes
     the last onValueChange payload. -->
<Story name="Bound value" args={{ 'aria-label': 'Lunch time' }}>
	{#snippet template(args)}
		<div class="max-w-xs space-y-2">
			<TimeField {...args} bind:value={lunchAt} onValueChange={(v) => (lastTimeChange = v)} />
			<p class="text-sm text-muted-foreground">
				{#if lunchAt}
					Lunch lands at <span class="font-medium text-foreground">{formatTime(lunchAt, true)}</span
					>
				{:else}
					No lunch time picked yet
				{/if}
			</p>
			<p class="text-xs text-muted-foreground">
				{#if lastTimeChange}
					Last onValueChange: {formatTime(lastTimeChange, true)}
				{:else}
					No onValueChange fired yet
				{/if}
			</p>
		</div>
	{/snippet}
</Story>
