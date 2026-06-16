<script lang="ts">
	import type { PublicUser } from '@pendi/types';
	import * as Avatar from '@pendi/ui/avatar';
	import { fetchAvatarUrl } from '$lib/avatar.js';

	let { user, class: className = 'size-9' }: { user: PublicUser; class?: string } = $props();

	const initialsOf = (name: string) =>
		name
			.trim()
			.split(/\s+/)
			.map((s) => s[0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase() || '🙂';

	let src = $state<string | null>(null);

	// Only the signed-in user's own avatar is public to an <img>; friends' bytes
	// need the bearer token, so fetchAvatarUrl hands back a local object URL.
	$effect(() => {
		let active = true;
		src = null;
		if (user.hasAvatar) {
			fetchAvatarUrl(user.id)
				.then((u) => {
					if (active) src = u;
				})
				.catch(() => {});
		}
		return () => {
			active = false;
		};
	});
</script>

<Avatar.Root class={className}>
	{#if src}
		<Avatar.Image {src} alt={user.name} />
	{/if}
	<Avatar.Fallback class="text-xs">{initialsOf(user.name)}</Avatar.Fallback>
</Avatar.Root>
