<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Toaster } from '$lib/components/ui/sonner/index.js';

	const { Story } = defineMeta({
		title: 'Primitives/Sonner',
		component: Toaster,
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The shared Toaster wrapping svelte-sonner. It declares no props of its own: everything passes through, and the light or dark mode plus the surface colors come from the app theme (mode-watcher and the popover tokens), so toasts follow the toolbar theme automatically.'
				}
			}
		},
		argTypes: {
			position: {
				control: 'select',
				options: [
					'top-left',
					'top-center',
					'top-right',
					'bottom-left',
					'bottom-center',
					'bottom-right'
				],
				description: 'svelte-sonner passthrough: corner the toasts stack in'
			},
			richColors: {
				control: 'boolean',
				description: 'svelte-sonner passthrough: tinted success, warning, and error toasts'
			},
			closeButton: {
				control: 'boolean',
				description: 'svelte-sonner passthrough: a dismiss button on each toast'
			},
			duration: {
				control: 'number',
				description: 'svelte-sonner passthrough: how long a toast stays up, in ms'
			},
			theme: {
				control: false,
				description: 'Owned by the wrapper: mode-watcher keeps it in step with the app theme'
			}
		},
		args: { position: 'bottom-right', richColors: false, closeButton: false, duration: 4000 }
	});
</script>

<script lang="ts">
	import { toast } from '$lib/components/ui/sonner/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
</script>

<Story name="Toast flavors">
	{#snippet template(args)}
		<Toaster
			position={args.position}
			richColors={args.richColors}
			closeButton={args.closeButton}
			duration={args.duration}
		/>
		<div class="mx-auto flex max-w-lg flex-col gap-4 py-10">
			<div>
				<h3 class="text-foreground text-sm font-medium">A day's worth of nudges</h3>
				<p class="text-muted-foreground text-sm">
					The Toaster follows the theme and accent picked in the toolbar.
				</p>
			</div>
			<div class="flex flex-wrap gap-2">
				<Button
					variant="outline"
					size="sm"
					onclick={() => toast('Lunch drifted to half past twelve')}
				>
					A gentle note
				</Button>
				<Button
					variant="outline"
					size="sm"
					onclick={() =>
						toast.success('Morning walk placed', {
							description: 'A bright half hour before your first block.'
						})}
				>
					Something landed
				</Button>
				<Button
					variant="outline"
					size="sm"
					onclick={() =>
						toast.warning('The evening is filling up', {
							description: 'Two blocks are leaning on your wind-down.'
						})}
				>
					A soft heads-up
				</Button>
				<Button
					variant="outline"
					size="sm"
					onclick={() =>
						toast.error("The calendar didn't answer", {
							description: 'Your plan is safe. Another try is queued.'
						})}
				>
					When it goes sideways
				</Button>
				<Button
					variant="outline"
					size="sm"
					onclick={() =>
						toast('Journal tucked away', {
							description: "Tonight's page is saved.",
							action: { label: 'Open it', onClick: () => {} }
						})}
				>
					With a next step
				</Button>
				<Button
					variant="outline"
					size="sm"
					onclick={() =>
						toast.promise(new Promise((resolve) => setTimeout(resolve, 1600)), {
							loading: 'Placing your afternoon',
							success: 'Afternoon placed with room to breathe',
							error: 'The afternoon would not settle'
						})}
				>
					While Pendi places things
				</Button>
			</div>
		</div>
	{/snippet}
</Story>
