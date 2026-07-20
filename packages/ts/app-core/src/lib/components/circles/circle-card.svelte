<script lang="ts">
	import type { Circle } from '@pendi/types';
	import MemberStack from './member-stack.svelte';

	let { circle, onclick }: { circle: Circle; onclick: () => void } = $props();

	const memberUsers = $derived(circle.members.map((m) => m.user));
</script>

<button
	type="button"
	{onclick}
	class="flex w-full items-center gap-3 rounded-xl border p-3 text-left transition hover:bg-accent/40"
>
	<div class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-xl">
		{circle.emoji || '👥'}
	</div>
	<div class="min-w-0 flex-1">
		<p class="truncate text-sm font-medium">{circle.name}</p>
		<p class="text-xs text-muted-foreground">
			{circle.members.length}
			{circle.members.length === 1 ? 'member' : 'members'}{circle.pendingInvites.length
				? ` · ${circle.pendingInvites.length} invited`
				: ''}
		</p>
	</div>
	<MemberStack members={memberUsers} max={4} />
</button>
