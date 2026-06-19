<script lang="ts">
	import { Avatar as AvatarPrimitive } from 'bits-ui';
	import { cn } from '$lib/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		// Avatars are often third-party CDN images (e.g. Google profile photos on
		// lh3.googleusercontent.com), which rate-limit (429) per Referer when
		// hotlinked. Omitting the referrer avoids that; harmless for our own
		// presigned-S3 and data: URLs. Overridable via restProps.
		referrerpolicy = 'no-referrer',
		...restProps
	}: AvatarPrimitive.ImageProps = $props();
</script>

<AvatarPrimitive.Image
	bind:ref
	data-slot="avatar-image"
	{referrerpolicy}
	class={cn('aspect-square size-full', className)}
	{...restProps}
/>
