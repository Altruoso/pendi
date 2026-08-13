<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { ArgTypes } from 'storybook/internal/types';
	import type { ComponentProps } from 'svelte';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';

	/** What these stories actually drive, taken FROM the components rather than
	 *  restated: `delayDuration` off Provider, and the placement/appearance props
	 *  off Content. This one spans three components in the group, so there is no
	 *  chance of Storybook inferring it from `component: Tooltip.Root` — which is
	 *  the whole reason the snippet has to be annotated. It used to say
	 *  `Record<string, unknown>`, which types every `args.x` as `unknown`; `unknown
	 *  ?? 6` is then `{}` rather than a number, so even the defaulted reads failed
	 *  on the way into a real prop. */
	type TooltipStoryArgs = Pick<ComponentProps<typeof Tooltip.Provider>, 'delayDuration'> &
		Pick<ComponentProps<typeof Tooltip.Content>, 'side' | 'sideOffset' | 'arrowClasses' | 'class'>;

	// Locally declared across the group: Root { open }, Trigger { ref },
	// Content { ref, class, side, sideOffset, arrowClasses, portalProps, children },
	// Provider { delayDuration }, Portal (passthrough only).
	const argTypes: ArgTypes = {
		open: {
			control: false,
			description: 'Bindable open flag on Tooltip.Root (bound to a rune in the first story)'
		},
		side: {
			control: 'inline-radio',
			options: ['top', 'right', 'bottom', 'left'],
			description: 'Tooltip.Content side, wired to the content in the first story'
		},
		sideOffset: {
			control: 'number',
			description: 'Tooltip.Content distance from the trigger in px'
		},
		delayDuration: {
			control: 'number',
			description: 'Tooltip.Provider hover delay in ms (this wrapper defaults to 0)'
		},
		arrowClasses: {
			control: 'text',
			description: 'Extra classes merged onto the Tooltip.Content arrow'
		},
		portalProps: {
			control: false,
			description: 'Props forwarded to the Tooltip.Portal wrapping the content'
		},
		ref: {
			control: false,
			description:
				'Bindable reference to the underlying element (Trigger and Content each expose one)'
		},
		class: { control: 'text', description: 'Extra classes merged onto Tooltip.Content' },
		children: { control: false, description: 'Tooltip.Content children snippet' }
	};

	const { Story } = defineMeta({
		title: 'Primitives/Tooltip',
		component: Tooltip.Root,
		tags: ['autodocs'],
		argTypes
	});
</script>

<script lang="ts">
	import { buttonVariants } from '$lib/components/ui/button/index.js';

	// Bound so the read-back line proves the bindable open flag.
	let nudgeOpen = $state(false);

	const sides = ['top', 'right', 'bottom', 'left'] as const;
</script>

<Story name="Default">
	{#snippet template(args: TooltipStoryArgs)}
		<Tooltip.Provider delayDuration={args.delayDuration ?? 0}>
			<div class="flex flex-col items-start gap-3 py-10">
				<Tooltip.Root bind:open={nudgeOpen}>
					<Tooltip.Trigger class={buttonVariants({ variant: 'outline' })}>
						Hover for a nudge
					</Tooltip.Trigger>
					<Tooltip.Content
						side={args.side ?? 'top'}
						sideOffset={args.sideOffset ?? 6}
						arrowClasses={args.arrowClasses}
						class={args.class}
					>
						A short walk fits nicely before your next block.
					</Tooltip.Content>
				</Tooltip.Root>
				<p class="text-muted-foreground text-sm">
					The nudge is {nudgeOpen ? 'showing' : 'tucked away'}.
				</p>
			</div>
		</Tooltip.Provider>
	{/snippet}
</Story>

<Story name="Sides" parameters={{ controls: { disable: true } }}>
	{#snippet template()}
		<Tooltip.Provider>
			<div class="grid max-w-md grid-cols-2 place-items-center gap-6 p-16">
				{#each sides as side (side)}
					<Tooltip.Root>
						<Tooltip.Trigger class={buttonVariants({ variant: 'secondary', size: 'sm' })}>
							{side}
						</Tooltip.Trigger>
						<Tooltip.Content {side} sideOffset={6}>
							Opens from the {side}.
						</Tooltip.Content>
					</Tooltip.Root>
				{/each}
			</div>
		</Tooltip.Provider>
	{/snippet}
</Story>

<Story name="Delayed" parameters={{ controls: { disable: true } }}>
	{#snippet template()}
		<Tooltip.Provider delayDuration={700}>
			<div class="py-10">
				<Tooltip.Root>
					<Tooltip.Trigger class={buttonVariants({ variant: 'ghost' })}>
						Rest here a moment
					</Tooltip.Trigger>
					<Tooltip.Content sideOffset={6}>
						No rush. This one waits 700 ms before appearing.
					</Tooltip.Content>
				</Tooltip.Root>
			</div>
		</Tooltip.Provider>
	{/snippet}
</Story>
