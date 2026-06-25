<script lang="ts">
	import * as Avatar from '@pendi/ui/avatar';

	// A circle's "avatar": the uploaded photo when one is set (a presigned URL the
	// server already resolved — no fetch here, unlike AvatarChip for people), with
	// the emoji + color tile as the zero-upload fallback. Squircle (rounded-xl) so
	// groups read distinct from round people avatars.
	let {
		iconUrl = null,
		emoji = '',
		color = '',
		name = '',
		class: className = 'size-11',
		fallbackClass = 'text-lg'
	}: {
		iconUrl?: string | null;
		emoji?: string;
		color?: string;
		name?: string;
		class?: string;
		fallbackClass?: string;
	} = $props();
</script>

<Avatar.Root class={`rounded-xl ${className}`}>
	{#if iconUrl}
		<Avatar.Image src={iconUrl} alt={name || 'Circle photo'} class="rounded-xl object-cover" />
	{/if}
	<Avatar.Fallback
		class={`rounded-xl ${fallbackClass}`}
		style={color ? `background-color: ${color}` : undefined}
	>
		{emoji || '👥'}
	</Avatar.Fallback>
</Avatar.Root>
