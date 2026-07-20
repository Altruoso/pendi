<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';

	const { Story } = defineMeta({
		title: 'Primitives/Dialog',
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'Bare Dialog is reserved for passive confirm and detail popups (per DESIGN.md). Any add, create, edit, or settings surface must use the shared ResponsiveModal instead, which adapts across desktop, phone, and native iOS. These stories show the sanctioned uses: a read-only detail popup and a gentle confirm.'
				}
			}
		},
		argTypes: {
			open: {
				control: false,
				description:
					'Dialog.Root: bindable open state. Bound to local runes state in "Confirm gently" and "Controlled open".'
			},
			showCloseButton: {
				control: 'boolean',
				description:
					'Dialog.Content: renders the corner X (default true; wired to "Rhythm detail"). Dialog.Footer declares the same prop to render an outline Close button (default false).'
			},
			portalProps: {
				control: false,
				description: 'Dialog.Content: props forwarded to the wrapping Dialog.Portal.'
			},
			class: {
				control: 'text',
				description:
					'Declared on Content, Header, Footer, Title, Description, and Overlay; wired to Content in "Rhythm detail".'
			},
			ref: {
				control: false,
				description: 'Bindable element reference, declared on every part.'
			},
			type: {
				control: false,
				description: 'Dialog.Trigger and Dialog.Close: button type attribute (default "button").'
			},
			children: {
				control: false,
				description: 'Content snippet; Trigger and Close also accept a child snippet for asChild.'
			}
		},
		args: {
			showCloseButton: true
		}
	});
</script>

<script lang="ts">
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';

	let confirmOpen = $state(false);
	let lastChoice = $state('No decision yet.');
	let noteOpen = $state(false);
</script>

<Story
	name="Rhythm detail"
	parameters={{
		docs: {
			description: {
				story:
					'The full anatomy for a passive detail popup: Trigger, Content, Header (Title + Description), a read-only body, and a Footer with its built-in Close button. This is what bare Dialog is for; an editable version of this surface would be a ResponsiveModal.'
			}
		}
	}}
>
	{#snippet template(args)}
		<Dialog.Root>
			<Dialog.Trigger>
				{#snippet child({ props })}
					<Button variant="outline" {...props}>View rhythm</Button>
				{/snippet}
			</Dialog.Trigger>
			<Dialog.Content showCloseButton={args.showCloseButton} class={args.class}>
				<Dialog.Header>
					<Dialog.Title>Evening walk</Dialog.Title>
					<Dialog.Description>A rhythm you keep three times a week.</Dialog.Description>
				</Dialog.Header>
				<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
					<dt class="text-muted-foreground">Kind</dt>
					<dd>Movement</dd>
					<dt class="text-muted-foreground">Cadence</dt>
					<dd>3 times a week</dd>
					<dt class="text-muted-foreground">Best window</dt>
					<dd>After dinner, before the light goes</dd>
					<dt class="text-muted-foreground">Last done</dt>
					<dd>Yesterday evening</dd>
				</dl>
				<Dialog.Footer showCloseButton />
			</Dialog.Content>
		</Dialog.Root>
	{/snippet}
</Story>

<Story
	name="Confirm gently"
	parameters={{
		docs: {
			description: {
				story:
					'A confirm popup with bound open state, no corner X (showCloseButton={false} on Content), a Close-wrapped cancel, and a destructive action. Warm copy, no manufactured urgency.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="flex flex-col items-start gap-3">
			<Dialog.Root bind:open={confirmOpen}>
				<Dialog.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Let this rhythm go</Button>
					{/snippet}
				</Dialog.Trigger>
				<Dialog.Content showCloseButton={false}>
					<Dialog.Header>
						<Dialog.Title>Let this rhythm go?</Dialog.Title>
						<Dialog.Description>
							Evening walk will leave your week quietly. You can bring it back any time.
						</Dialog.Description>
					</Dialog.Header>
					<Dialog.Footer>
						<Dialog.Close onclick={() => (lastChoice = 'Kept it.')}>
							{#snippet child({ props })}
								<Button variant="outline" {...props}>Keep it</Button>
							{/snippet}
						</Dialog.Close>
						<Button
							variant="destructive"
							onclick={() => {
								lastChoice = 'Removed, gently.';
								confirmOpen = false;
							}}
						>
							Remove it
						</Button>
					</Dialog.Footer>
				</Dialog.Content>
			</Dialog.Root>
			<p class="text-muted-foreground text-sm">{lastChoice}</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Controlled open"
	parameters={{
		docs: {
			description: {
				story:
					'The bindable open state driven from outside the Trigger, with the state read back below.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="flex flex-col items-start gap-3">
			<Button variant="secondary" onclick={() => (noteOpen = true)}>About your morning</Button>
			<Dialog.Root bind:open={noteOpen}>
				<Dialog.Content>
					<Dialog.Header>
						<Dialog.Title>About your morning</Dialog.Title>
						<Dialog.Description>A small note from your plan.</Dialog.Description>
					</Dialog.Header>
					<p class="text-sm">
						Your energy tends to crest before noon, so the plan keeps the deep work early and saves
						errands for the afternoon lull.
					</p>
					<Dialog.Footer showCloseButton />
				</Dialog.Content>
			</Dialog.Root>
			<p class="text-muted-foreground text-sm">
				The dialog is {noteOpen ? 'open' : 'closed'}.
			</p>
		</div>
	{/snippet}
</Story>
