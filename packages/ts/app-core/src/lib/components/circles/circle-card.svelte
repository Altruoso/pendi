<script lang="ts">
	import type { Circle } from '@pendi/types';
	import ListRow from '@pendi/ui/list-row';
	import MemberStack from './member-stack.svelte';

	let { circle, onclick }: { circle: Circle; onclick: () => void } = $props();

	const memberUsers = $derived(circle.members.map((m) => m.user));
	const memberLine = $derived(
		`${circle.members.length} ${circle.members.length === 1 ? 'member' : 'members'}` +
			(circle.pendingInvites.length ? ` · ${circle.pendingInvites.length} invited` : '')
	);
</script>

<ListRow {onclick} title={circle.name} subtitle={memberLine}>
	{#snippet leading()}
		<span class="flex size-10 items-center justify-center rounded-xl bg-muted text-xl">
			{circle.emoji || '👥'}
		</span>
	{/snippet}
	{#snippet trailing()}
		<MemberStack members={memberUsers} max={4} />
	{/snippet}
</ListRow>
