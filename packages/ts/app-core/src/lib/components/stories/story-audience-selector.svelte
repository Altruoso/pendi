<script lang="ts">
	import { onMount } from 'svelte';
	import * as Tabs from '@pendi/ui/tabs';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Users, UserRound } from '@lucide/svelte';
	import type { Circle, FriendEdge, StoryAudience } from '@pendi/types';
	import { api } from '$lib/api.js';

	let { value = $bindable() }: { value: StoryAudience } = $props();

	let circles = $state<Circle[]>([]);
	let friends = $state<FriendEdge[]>([]);
	let loaded = $state(false);

	onMount(async () => {
		try {
			const [c, f] = await Promise.all([api.getCircles(), api.getFriends()]);
			circles = c;
			friends = f.filter((e) => e.status === 'accepted');
		} catch {
			/* leave empty — the user can still pick "all friends" */
		}
		loaded = true;
	});

	function setAllFriends(v: boolean) {
		value = { ...value, allFriends: v };
	}
	function withToggled(list: string[], id: string, on: boolean): string[] {
		if (on) return list.includes(id) ? list : [...list, id];
		return list.filter((x) => x !== id);
	}
	function toggleCircle(id: string, on: boolean) {
		value = { ...value, circleIds: withToggled(value.circleIds, id, on) };
	}
	function toggleUser(id: string, on: boolean) {
		value = { ...value, userIds: withToggled(value.userIds, id, on) };
	}
</script>

<div class="space-y-3">
	<p class="text-sm font-medium">Who can see this?</p>

	<label
		class="flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors hover:bg-accent/40"
	>
		<Checkbox checked={value.allFriends} onCheckedChange={(v) => setAllFriends(v === true)} />
		<span class="text-sm font-medium">All friends</span>
	</label>

	<Tabs.Root value="circles" class="w-full">
		<Tabs.List class="w-full">
			<Tabs.Trigger value="circles" class="flex-1 gap-1.5">
				<Users class="size-4" /> Circles
			</Tabs.Trigger>
			<Tabs.Trigger value="friends" class="flex-1 gap-1.5">
				<UserRound class="size-4" /> Friends
			</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="circles" class="mt-2">
			{#if circles.length}
				<div class="max-h-48 space-y-1 overflow-y-auto">
					{#each circles as c (c.id)}
						<label
							class="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
						>
							<Checkbox
								checked={value.circleIds.includes(c.id)}
								onCheckedChange={(v) => toggleCircle(c.id, v === true)}
							/>
							<span class="truncate text-sm">{c.emoji ?? '👥'} {c.name}</span>
						</label>
					{/each}
				</div>
			{:else}
				<p class="px-2 py-3 text-xs text-muted-foreground">
					{loaded ? 'No circles yet.' : 'Loading…'}
				</p>
			{/if}
		</Tabs.Content>

		<Tabs.Content value="friends" class="mt-2">
			{#if friends.length}
				<div class="max-h-48 space-y-1 overflow-y-auto">
					{#each friends as f (f.user.id)}
						<label
							class="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted"
						>
							<Checkbox
								checked={value.userIds.includes(f.user.id)}
								onCheckedChange={(v) => toggleUser(f.user.id, v === true)}
							/>
							<span class="truncate text-sm">{f.user.name}</span>
						</label>
					{/each}
				</div>
			{:else}
				<p class="px-2 py-3 text-xs text-muted-foreground">
					{loaded ? 'No friends yet.' : 'Loading…'}
				</p>
			{/if}
		</Tabs.Content>
	</Tabs.Root>
</div>
