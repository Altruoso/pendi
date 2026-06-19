<script lang="ts">
	// Manage blocked accounts: review who you've blocked and unblock them.
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { BlockedUser } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';
	import AvatarChip from '$lib/components/circles/avatar-chip.svelte';

	let blocked = $state<BlockedUser[]>([]);
	let loading = $state(true);
	let busy = $state<string | null>(null);

	onMount(async () => {
		try {
			blocked = await api.getBlocks();
		} catch {
			/* leave empty — non-critical */
		} finally {
			loading = false;
		}
	});

	async function unblock(userId: string) {
		busy = userId;
		try {
			await api.unblockUser(userId);
			blocked = blocked.filter((b) => b.user.id !== userId);
			toast.success('Unblocked.');
		} catch {
			toast.error("Couldn't unblock that person.");
		} finally {
			busy = null;
		}
	}
</script>

<section class="mt-6 rounded-xl border p-4">
	<h2 class="font-medium">Blocked accounts</h2>
	<p class="mt-1 text-sm text-muted-foreground">
		Blocked people can't message you or see you, and you won't see them.
	</p>

	{#if loading}
		<p class="mt-3 text-sm text-muted-foreground">Loading…</p>
	{:else if blocked.length === 0}
		<p class="mt-3 text-sm text-muted-foreground">You haven't blocked anyone.</p>
	{:else}
		<ul class="mt-3 space-y-2">
			{#each blocked as b (b.user.id)}
				<li class="flex items-center gap-3">
					<AvatarChip user={b.user} class="size-8" />
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium">{b.user.name}</p>
						<p class="truncate text-xs text-muted-foreground">{b.user.email}</p>
					</div>
					<Button
						size="sm"
						variant="outline"
						disabled={busy === b.user.id}
						onclick={() => unblock(b.user.id)}
					>
						Unblock
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
</section>
