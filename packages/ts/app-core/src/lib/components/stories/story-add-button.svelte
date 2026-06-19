<script lang="ts">
	import * as Avatar from '@pendi/ui/avatar';
	import { Plus } from '@lucide/svelte';
	import { fetchAvatarUrl } from '$lib/avatar.js';

	let {
		hasStory,
		onopen,
		oncreate
	}: { hasStory: boolean; onopen: () => void; oncreate: () => void } = $props();

	let src = $state<string | null>(null);
	$effect(() => {
		let active = true;
		fetchAvatarUrl()
			.then((u) => {
				if (active) src = u;
			})
			.catch(() => {});
		return () => {
			active = false;
		};
	});
</script>

<div class="flex w-[4.5rem] shrink-0 flex-col items-center gap-1">
	<div class="relative">
		<button
			type="button"
			onclick={() => (hasStory ? onopen() : oncreate())}
			aria-label={hasStory ? 'Your story' : 'Add to your story'}
		>
			<span
				class="block rounded-full p-[2.5px] {hasStory
					? 'bg-gradient-to-tr from-primary via-primary to-amber-400'
					: 'bg-muted'}"
			>
				<Avatar.Root class="size-14 border-2 border-background">
					{#if src}<Avatar.Image {src} alt="" />{/if}
					<Avatar.Fallback class="text-sm font-medium">You</Avatar.Fallback>
				</Avatar.Root>
			</span>
		</button>
		<!-- Always-available "add more" affordance (sibling, not nested) -->
		<button
			type="button"
			class="absolute -right-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground"
			aria-label="Add to your story"
			onclick={oncreate}
		>
			<Plus class="size-3" />
		</button>
	</div>
	<span class="w-full truncate text-center text-xs text-muted-foreground">Your story</span>
</div>
