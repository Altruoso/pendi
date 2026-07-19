<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import * as Avatar from '$lib/components/ui/avatar/index.js';

	// Inline stand-in for a profile photo (real avatars are presigned-S3 or data: URLs),
	// so stories never depend on the network.
	const warmPortrait =
		'data:image/svg+xml;utf8,' +
		encodeURIComponent(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">' +
				'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
				'<stop offset="0" stop-color="#f6c177"/><stop offset="1" stop-color="#e08956"/>' +
				'</linearGradient></defs>' +
				'<rect width="96" height="96" fill="url(#g)"/>' +
				'<circle cx="48" cy="38" r="16" fill="#fdf6ec"/>' +
				'<path d="M16 96c4-20 16-30 32-30s28 10 32 30z" fill="#fdf6ec"/>' +
				'</svg>'
		);

	// Declared on sub-parts rather than the root; spread in because argTypes is
	// typed against the root component's props.
	const subpartArgTypes = {
		referrerpolicy: {
			control: false,
			description:
				"Declared on Avatar.Image, defaults to 'no-referrer' so hotlinked CDN photos (e.g. Google profile pictures) are not rate-limited per referrer. Override via the prop."
		}
	} as const;

	const { Story } = defineMeta({
		title: 'Primitives/Avatar',
		component: Avatar.Root,
		tags: ['autodocs'],
		argTypes: {
			class: {
				control: 'text',
				description:
					'Extra classes on the root (e.g. a size override); Image and Fallback expose the same. See the Circle of friends story for an Image-level class.'
			},
			ref: {
				control: false,
				description: 'Bindable reference to the root element; Image and Fallback expose the same'
			},
			loadingStatus: {
				control: false,
				description:
					"Bindable image load state on the root: 'loading' | 'loaded' | 'error'. See the Loading status story."
			},
			...subpartArgTypes
		}
	});
</script>

<script lang="ts">
	let photoStatus: 'loading' | 'loaded' | 'error' = $state('loading');
</script>

<Story name="With image">
	{#snippet template(args)}
		<Avatar.Root {...args}>
			<Avatar.Image src={warmPortrait} alt="Marisol, your run club buddy" />
			<Avatar.Fallback>MR</Avatar.Fallback>
		</Avatar.Root>
	{/snippet}
</Story>

<Story name="Fallback initials">
	{#snippet template(args)}
		<Avatar.Root {...args}>
			<Avatar.Fallback>JT</Avatar.Fallback>
		</Avatar.Root>
	{/snippet}
</Story>

<Story name="Broken image falls back">
	{#snippet template(args)}
		<Avatar.Root {...args}>
			<Avatar.Image src="/this-photo-does-not-exist.png" alt="Priya" />
			<Avatar.Fallback>PK</Avatar.Fallback>
		</Avatar.Root>
	{/snippet}
</Story>

<Story name="Loading status readout">
	{#snippet template()}
		<div class="flex items-center gap-3">
			<Avatar.Root bind:loadingStatus={photoStatus}>
				<Avatar.Image src={warmPortrait} alt="Marisol" />
				<Avatar.Fallback>MR</Avatar.Fallback>
			</Avatar.Root>
			<p class="text-muted-foreground text-sm">Photo status: {photoStatus}</p>
		</div>
	{/snippet}
</Story>

<Story name="Sizes">
	{#snippet template()}
		<div class="flex items-end gap-4">
			<Avatar.Root class="size-6">
				<Avatar.Image src={warmPortrait} alt="Marisol" />
				<Avatar.Fallback class="text-[10px]">MR</Avatar.Fallback>
			</Avatar.Root>
			<Avatar.Root>
				<Avatar.Image src={warmPortrait} alt="Marisol" />
				<Avatar.Fallback>MR</Avatar.Fallback>
			</Avatar.Root>
			<Avatar.Root class="size-12">
				<Avatar.Image src={warmPortrait} alt="Marisol" />
				<Avatar.Fallback>MR</Avatar.Fallback>
			</Avatar.Root>
			<Avatar.Root class="size-16">
				<Avatar.Image src={warmPortrait} alt="Marisol" />
				<Avatar.Fallback class="text-lg">MR</Avatar.Fallback>
			</Avatar.Root>
		</div>
	{/snippet}
</Story>

<Story name="Circle of friends">
	{#snippet template()}
		<div class="flex items-center">
			<div class="flex -space-x-2">
				<Avatar.Root class="ring-background ring-2">
					<Avatar.Image src={warmPortrait} alt="Marisol" />
					<Avatar.Fallback>MR</Avatar.Fallback>
				</Avatar.Root>
				<!-- Avatar.Image takes its own class; grayscale reads as "away this week" -->
				<Avatar.Root class="ring-background ring-2">
					<Avatar.Image src={warmPortrait} alt="Jordi, away this week" class="grayscale" />
					<Avatar.Fallback>JT</Avatar.Fallback>
				</Avatar.Root>
				<Avatar.Root class="ring-background ring-2">
					<Avatar.Fallback>PK</Avatar.Fallback>
				</Avatar.Root>
				<Avatar.Root class="ring-background ring-2">
					<Avatar.Fallback class="text-xs">+2</Avatar.Fallback>
				</Avatar.Root>
			</div>
			<p class="text-muted-foreground ml-3 text-sm">Sunday reset circle</p>
		</div>
	{/snippet}
</Story>
