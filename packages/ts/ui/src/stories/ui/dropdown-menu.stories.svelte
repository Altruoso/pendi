<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';

	const { Story } = defineMeta({
		title: 'Primitives/DropdownMenu',
		tags: ['autodocs'],
		parameters: {
			docs: {
				description: {
					component:
						'The shadcn DropdownMenu wrapper over bits-ui: trigger, portalled content, groups with headings, items with icons and shortcuts, checkbox and radio items, and nested submenus.'
				}
			}
		},
		argTypes: {
			open: {
				control: false,
				description: 'Root and Sub: bindable open state. Bound and read back in "Checkbox items".'
			},
			sideOffset: {
				control: { type: 'number', min: 0, max: 24 },
				description: 'Content: gap from the trigger (default 4). Wired to "Full day menu".'
			},
			align: {
				control: 'inline-radio',
				options: ['start', 'center', 'end'],
				description:
					'Content: alignment against the trigger (default start). Wired to "Full day menu".'
			},
			portalProps: {
				control: false,
				description: 'Content: props forwarded to the wrapping Portal.'
			},
			inset: {
				control: 'boolean',
				description:
					'Item, Label, GroupHeading, SubTrigger: pads the row to align with checkbox/radio indicators. Wired live in "Inset alignment"; toggle it off to see the rows hug the edge again.'
			},
			variant: {
				control: 'inline-radio',
				options: ['default', 'destructive'],
				description:
					'Item: destructive tints the row. Wired to the "Plan my morning" item in "Full day menu"; the last item there stays hardcoded destructive.'
			},
			checked: {
				control: false,
				description: 'CheckboxItem: bindable checked state. Bound in "Checkbox items".'
			},
			indeterminate: {
				control: false,
				description: 'CheckboxItem: bindable indeterminate state. Shown in "Checkbox items".'
			},
			value: {
				control: false,
				description:
					'RadioGroup / CheckboxGroup: bindable selection (string / string[]). RadioItem and grouped CheckboxItem take a value to match.'
			},
			class: { control: 'text', description: 'Declared on every styled part.' },
			ref: { control: false, description: 'Bindable element reference, declared on every part.' },
			children: { control: false, description: 'Content snippets on every part.' }
		},
		args: {
			sideOffset: 4,
			align: 'start',
			variant: 'default'
		}
	});
</script>

<script lang="ts">
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Moon, Sparkles, Sun, Sunrise, Sunset, Trash2 } from '@lucide/svelte';

	let showDone = $state(true);
	let showHints = $state(false);
	let mixedReminders = $state(false);
	let remindersIndeterminate = $state(true);
	let layersOpen = $state(false);
	let visibleLayers = $state<string[]>(['rhythms', 'meals']);
	let sortBy = $state('energy');

	const sortLabels: Record<string, string> = {
		energy: 'energy',
		time: 'time of day',
		kind: 'kind of block'
	};
</script>

<Story
	name="Full day menu"
	parameters={{
		docs: {
			description: {
				story:
					'The whole anatomy in one menu: label, separators, a group with a heading, items with icons and shortcuts, checkbox items, a submenu, and a destructive item. A disabled item shows the muted state, and the variant control restyles the "Plan my morning" item.'
			}
		}
	}}
>
	{#snippet template(args)}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Button variant="outline" {...props}>Day options</Button>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content sideOffset={args.sideOffset} align={args.align} class="w-56">
				<DropdownMenu.Label>Tuesday</DropdownMenu.Label>
				<DropdownMenu.Separator />
				<DropdownMenu.Group>
					<DropdownMenu.GroupHeading>Shape the day</DropdownMenu.GroupHeading>
					<DropdownMenu.Item variant={args.variant}>
						<Sunrise /> Plan my morning
						<DropdownMenu.Shortcut>⌘M</DropdownMenu.Shortcut>
					</DropdownMenu.Item>
					<DropdownMenu.Item>
						<Sparkles /> Add a gentle win
						<DropdownMenu.Shortcut>⌘G</DropdownMenu.Shortcut>
					</DropdownMenu.Item>
					<DropdownMenu.Item disabled>
						<Moon /> Wind-down mode
					</DropdownMenu.Item>
				</DropdownMenu.Group>
				<DropdownMenu.Separator />
				<DropdownMenu.CheckboxItem bind:checked={showDone} closeOnSelect={false}>
					Show finished blocks
				</DropdownMenu.CheckboxItem>
				<DropdownMenu.CheckboxItem bind:checked={showHints} closeOnSelect={false}>
					Show energy hints
				</DropdownMenu.CheckboxItem>
				<DropdownMenu.Separator />
				<DropdownMenu.Sub>
					<DropdownMenu.SubTrigger>
						<Sun /> Move focus block
					</DropdownMenu.SubTrigger>
					<DropdownMenu.SubContent>
						<DropdownMenu.Item><Sunrise /> Morning</DropdownMenu.Item>
						<DropdownMenu.Item><Sun /> Afternoon</DropdownMenu.Item>
						<DropdownMenu.Item><Sunset /> Evening</DropdownMenu.Item>
					</DropdownMenu.SubContent>
				</DropdownMenu.Sub>
				<DropdownMenu.Separator />
				<DropdownMenu.Item variant="destructive">
					<Trash2 /> Clear the afternoon
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	{/snippet}
</Story>

<Story
	name="Checkbox items"
	parameters={{
		docs: {
			description: {
				story:
					'Bindable checked and indeterminate states, a CheckboxGroup with a bound string[] value, and the bindable root open state read back below.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="flex flex-col items-start gap-3">
			<DropdownMenu.Root bind:open={layersOpen}>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Timeline layers</Button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content class="w-56">
					<DropdownMenu.Label>Show on the timeline</DropdownMenu.Label>
					<DropdownMenu.Separator />
					<DropdownMenu.CheckboxGroup bind:value={visibleLayers}>
						<DropdownMenu.CheckboxItem value="rhythms" closeOnSelect={false}>
							Rhythms
						</DropdownMenu.CheckboxItem>
						<DropdownMenu.CheckboxItem value="meals" closeOnSelect={false}>
							Meals
						</DropdownMenu.CheckboxItem>
						<DropdownMenu.CheckboxItem value="pursuits" closeOnSelect={false}>
							Pursuits
						</DropdownMenu.CheckboxItem>
					</DropdownMenu.CheckboxGroup>
					<DropdownMenu.Separator />
					<DropdownMenu.CheckboxItem
						bind:checked={mixedReminders}
						bind:indeterminate={remindersIndeterminate}
						closeOnSelect={false}
					>
						Reminders (some muted)
					</DropdownMenu.CheckboxItem>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
			<p class="text-muted-foreground text-sm">
				Menu is {layersOpen ? 'open' : 'closed'}. Layers on: {visibleLayers.length
					? visibleLayers.join(', ')
					: 'none'}.
			</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Radio selection"
	parameters={{
		docs: {
			description: {
				story: 'A RadioGroup with a bound value; exactly one sort order at a time.'
			}
		}
	}}
>
	{#snippet template()}
		<div class="flex flex-col items-start gap-3">
			<DropdownMenu.Root>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<Button variant="outline" {...props}>Sort blocks</Button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content class="w-48">
					<DropdownMenu.GroupHeading>Sort by</DropdownMenu.GroupHeading>
					<DropdownMenu.RadioGroup bind:value={sortBy}>
						<DropdownMenu.RadioItem value="energy" closeOnSelect={false}>
							Energy
						</DropdownMenu.RadioItem>
						<DropdownMenu.RadioItem value="time" closeOnSelect={false}>
							Time of day
						</DropdownMenu.RadioItem>
						<DropdownMenu.RadioItem value="kind" closeOnSelect={false}>
							Kind of block
						</DropdownMenu.RadioItem>
					</DropdownMenu.RadioGroup>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
			<p class="text-muted-foreground text-sm">Sorting by {sortLabels[sortBy]}.</p>
		</div>
	{/snippet}
</Story>

<Story
	name="Inset alignment"
	args={{ inset: true }}
	parameters={{
		docs: {
			description: {
				story:
					'The inset prop on Label, GroupHeading, Item, and SubTrigger pads rows so text lines up with checkbox and radio indicators. It is wired to the inset control; toggle it off to compare. The submenu rows stay un-inset as the contrast.'
			}
		}
	}}
>
	{#snippet template(args)}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}
					<Button variant="outline" {...props}>Quiet hours</Button>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content class="w-56">
				<DropdownMenu.Label inset={args.inset}>Evenings</DropdownMenu.Label>
				<DropdownMenu.Separator />
				<DropdownMenu.Group>
					<DropdownMenu.GroupHeading inset={args.inset}>Keep clear</DropdownMenu.GroupHeading>
					<DropdownMenu.Item inset={args.inset}>After 9 pm</DropdownMenu.Item>
					<DropdownMenu.Item inset={args.inset}>Sunday mornings</DropdownMenu.Item>
				</DropdownMenu.Group>
				<DropdownMenu.Separator />
				<DropdownMenu.Sub>
					<DropdownMenu.SubTrigger inset={args.inset}>More windows</DropdownMenu.SubTrigger>
					<DropdownMenu.SubContent>
						<DropdownMenu.Item>Lunch break</DropdownMenu.Item>
						<DropdownMenu.Item>Early mornings</DropdownMenu.Item>
					</DropdownMenu.SubContent>
				</DropdownMenu.Sub>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	{/snippet}
</Story>
