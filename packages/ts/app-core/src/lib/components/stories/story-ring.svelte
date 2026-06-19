<script lang="ts">
	import * as Avatar from '@pendi/ui/avatar';
	import { fetchAvatarUrl } from '$lib/avatar.js';
	import type { StoryGroup } from '@pendi/types';

	let { group, onopen }: { group: StoryGroup; onopen: () => void } = $props();

	const firstName = $derived(group.author.name.trim().split(/\s+/)[0] || group.author.name);
	const initials = $derived(
		group.author.name
			.trim()
			.split(/\s+/)
			.map((s) => s[0])
			.filter(Boolean)
			.slice(0, 2)
			.join('')
			.toUpperCase() || '🙂'
	);

	let src = $state<string | null>(null);
	$effect(() => {
		let active = true;
		if (group.author.hasAvatar !== false) {
			fetchAvatarUrl(group.author.id)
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

<button
	type="button"
	class="flex w-[4.5rem] shrink-0 flex-col items-center gap-1"
	onclick={onopen}
	aria-label={`${firstName}'s story`}
>
	<span
		class="rounded-full p-[2.5px] {group.hasUnseen
			? 'bg-gradient-to-tr from-primary via-primary to-amber-400'
			: 'bg-muted'}"
	>
		<Avatar.Root class="size-14 border-2 border-background">
			{#if src}<Avatar.Image {src} alt="" />{/if}
			<Avatar.Fallback class="text-sm font-medium">{initials}</Avatar.Fallback>
		</Avatar.Root>
	</span>
	<span class="w-full truncate text-center text-xs text-muted-foreground">{firstName}</span>
</button>
