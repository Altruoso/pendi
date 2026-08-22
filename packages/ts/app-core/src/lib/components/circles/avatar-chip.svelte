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

	// Avatar bytes need the bearer token, so `fetchAvatarUrl` hands back a local
	// object URL. Always try unless we POSITIVELY know there is none: `hasAvatar` is
	// set on circle members alone, so for a friend it is undefined, and gating on
	// truthiness would never load their photo.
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
