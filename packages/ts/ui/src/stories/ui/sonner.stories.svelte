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
						'The shared Toaster wrapping svelte-sonner. It declares no props of its own: everything passes through. Base toast surfaces follow the toolbar theme through the popover tokens the wrapper pins, while the richColors palettes follow the explicit theme prop, which these stories compute from the toolbar theme. When no theme is passed, the wrapper itself falls back to mode-watcher, which tracks the OS color scheme rather than the toolbar. One residual quirk in Storybook: mounting the Toaster also writes the OS color scheme onto the page, so the story re-asserts the toolbar value right after mount.'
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
				description:
					'svelte-sonner theme. These stories pass it explicitly, computed from the toolbar theme; when omitted, the wrapper falls back to mode-watcher, which follows the OS color scheme, not the toolbar.'
			}
		},
		args: { position: 'bottom-right', richColors: false, closeButton: false, duration: 4000 }
	});
</script>

<script lang="ts">
	import { toast } from '$lib/components/ui/sonner/index.js';
	import { Button } from '$lib/components/ui/button/index.js';

	// Mounting the Toaster evaluates mode-watcher's derived mode, which
	// synchronously writes the OS color scheme onto <html>, stomping the value
	// the preview decorator derived from the toolbar theme. Effects run after
	// that synchronous write, so re-assert the decorator's value here. The
	// decorator keeps the `dark` class in step with the toolbar, so it is the
	// reliable source to read back.
	$effect(() => {
		const el = document.documentElement;
		el.style.colorScheme = el.classList.contains('dark') ? 'dark' : 'light';
	});
</script>

<Story name="Toast flavors">
	{#snippet template(args, context)}
		<!-- Keep in sync with DARK_THEMES in .storybook/preview.ts and the prefs store. -->
		{@const dark = ['dusk', 'dark', 'umber'].includes(String(context.globals.theme ?? 'dawn'))}
		<Toaster
			theme={dark ? 'dark' : 'light'}
			position={args.position}
			richColors={args.richColors}
			closeButton={args.closeButton}
			duration={args.duration}
		/>
		<div class="mx-auto flex max-w-lg flex-col gap-4 py-10">
			<div>
				<h3 class="text-foreground text-sm font-medium">A day's worth of nudges</h3>
				<p class="text-muted-foreground text-sm">
					Toast surfaces ride the popover tokens, and the story hands the toolbar theme to the
					Toaster so the tinted richColors toasts match it too.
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
