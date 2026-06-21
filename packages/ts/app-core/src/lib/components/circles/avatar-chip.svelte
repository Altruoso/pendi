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

	// Friends' avatar bytes need the bearer token, so fetchAvatarUrl hands back a
	// local object URL (like the nav avatar does for the signed-in user). Always
	// try the fetch unless we positively know there's none: `hasAvatar` is only
	// set on circle members, so for friends (e.g. /social/friends) it's undefined
	// — gating on truthiness there would never load their photo.
	$effect(() => {
		let active = true;
		src = null;
		if (user.hasAvatar !== false) {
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
	<Avatar.Fallback class="text-xs">{user.deleted ? 'D' : initialsOf(user.name)}</Avatar.Fallback>
</Avatar.Root>
