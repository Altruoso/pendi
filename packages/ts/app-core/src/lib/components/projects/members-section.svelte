<script lang="ts">
	/**
	 * The group side of a project (docs/PROJECTS.md §Group projects) — hosted
	 * only; the parent gates on serverBacked(). Roster, per-member load from
	 * the deterministic division, and one-tap application of its proposals.
	 * The engine owns the split; a person's manual assignment always wins.
	 */
	import { formatCalendarDate } from '@pendi/types';
	import type { ProjectMembersDetail, ProjectStep, PublicUser } from '@pendi/types';
	import { toast } from 'svelte-sonner';
	import { UserRoundPlus, X } from '@lucide/svelte';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';

	let {
		projectId,
		steps,
		detail = null,
		onChanged
	}: {
		projectId: string;
		steps: ProjectStep[];
		/** Roster + division proposal, fetched ONCE by the page and shared with
		 *  the board and timeline views (who-does-what reads identically). */
		detail: ProjectMembersDetail | null;
		onChanged: () => void;
	} = $props();

	let addOpen = $state(false);
	let friends = $state<PublicUser[]>([]);
	let picked = $state<Record<string, boolean>>({});
	let busy = $state(false);

	const me = $derived(auth.user?.id ?? null);
	const owner = $derived(detail?.members.find((m) => m.role === 'owner')?.user.id ?? null);
	const isOwner = $derived(me !== null && me === owner);
	const memberOf = $derived(new Map(detail?.members.map((m) => [m.user.id, m]) ?? []));

	async function openAdd() {
		addOpen = true;
		try {
			const edges = await api.getFriends();
			friends = edges
				.filter((e) => e.status === 'accepted' && !memberOf.has(e.user.id))
				.map((e) => e.user);
			picked = {};
		} catch {
			friends = [];
		}
	}
	async function addPicked() {
		const userIds = Object.entries(picked)
			.filter(([, v]) => v)
			.map(([k]) => k);
		if (!userIds.length || busy) return;
		busy = true;
		try {
			detail = await api.addProjectMembers(projectId, { userIds });
			addOpen = false;
			onChanged();
		} catch {
			toast.error("Couldn't add them just now.");
		} finally {
			busy = false;
		}
	}
	async function remove(userId: string) {
		try {
			await api.removeProjectMember(projectId, userId);
			onChanged();
		} catch {
			toast.error("Couldn't update the roster.");
		}
	}
	async function applyProposal(stepId: string, userId: string) {
		try {
			await api.assignProjectStep(projectId, stepId, { assignee: userId });
			onChanged();
		} catch {
			toast.error("Couldn't assign that.");
		}
	}

	const nameOf = (id: string) => memberOf.get(id)?.user.name ?? 'someone';
	const stepTitle = (id: string) => steps.find((s) => s.id === id)?.title ?? 'a step';
	const fmtMin = (min: number) => {
		const h = Math.floor(min / 60);
		const m = Math.round(min % 60);
		return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
	};
	// Proposals for steps that are still unassigned and not done.
	const proposals = $derived(
		Object.entries(detail?.allocation?.assignments ?? {}).filter(([stepId]) => {
			const s = steps.find((x) => x.id === stepId);
			return s && s.status !== 'done' && !s.assignee;
		})
	);
</script>

{#if detail}
	<div class="mt-4 space-y-2 rounded-xl border p-3">
		<div class="flex items-center justify-between gap-2">
			<span class="text-sm font-medium">People</span>
			{#if isOwner}
				<Button
					variant="outline"
					size="sm"
					class="h-7 gap-1.5 text-xs"
					aria-label="Add people"
					onclick={openAdd}
				>
					<UserRoundPlus class="size-3.5" /> Add people
				</Button>
			{/if}
		</div>

		{#if detail.members.length <= 1}
			<p class="text-xs text-muted-foreground">
				Building this with friends? Add them and Pendi splits the steps by each person's time and
				skills. Your picks always win.
			</p>
		{:else}
			<ul class="space-y-1.5">
				{#each detail.members as m (m.user.id)}
					{@const per = detail.allocation?.perMember.find((x) => x.userId === m.user.id)}
					<li class="group flex min-h-8 items-center gap-2.5 rounded-lg px-1 hover:bg-muted/40">
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm">
								{m.user.name}
								{#if m.role === 'owner'}
									<span class="text-[11px] text-muted-foreground">· owner</span>
								{:else if m.status === 'invited'}
									<span
										class="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
									>
										invited
									</span>
								{/if}
							</span>
							{#if per && per.assignedMin > 0}
								<span class="block text-[11px] text-muted-foreground">
									carrying {fmtMin(per.assignedMin)}{per.projectedFinish
										? `, lands ${formatCalendarDate(per.projectedFinish)}`
										: ''}
								</span>
							{/if}
						</span>
						{#if m.role !== 'owner' && (isOwner || m.user.id === me)}
							<button
								type="button"
								class="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100 hover:bg-muted focus-visible:opacity-100"
								aria-label={m.user.id === me ? 'Leave the project' : `Remove ${m.user.name}`}
								title={m.user.id === me ? 'Leave' : 'Remove'}
								onclick={() => remove(m.user.id)}
							>
								<X class="size-3.5" />
							</button>
						{/if}
					</li>
				{/each}
			</ul>

			{#if proposals.length}
				<div class="space-y-1 border-t pt-2">
					<p class="text-[11px] font-medium text-muted-foreground">A fair split would be:</p>
					{#each proposals as [stepId, userId] (stepId)}
						<div class="flex items-center gap-2 text-xs">
							<span class="min-w-0 flex-1 truncate">
								{stepTitle(stepId)} → {nameOf(userId)}
							</span>
							<Button
								variant="ghost"
								size="sm"
								class="h-6 px-2 text-[11px] text-primary"
								aria-label={`Assign ${stepTitle(stepId)} to ${nameOf(userId)}`}
								onclick={() => applyProposal(stepId, userId)}
							>
								Assign
							</Button>
						</div>
					{/each}
				</div>
			{/if}
		{/if}
	</div>

	<ResponsiveModal
		bind:open={addOpen}
		title="Add people"
		description="Friends you add can see this project, log their steps, and carry a share."
	>
		<div class="space-y-3">
			{#if !friends.length}
				<p class="text-sm text-muted-foreground">
					No friends to add yet. Invite them from the chat tab first.
				</p>
			{:else}
				<ul class="max-h-64 space-y-1 overflow-y-auto">
					{#each friends as f (f.id)}
						<li>
							<label class="flex items-center gap-2.5 rounded-lg px-1 py-1.5 hover:bg-muted/40">
								<Checkbox
									checked={picked[f.id] ?? false}
									onCheckedChange={(v) => (picked = { ...picked, [f.id]: v === true })}
									aria-label={`Add ${f.name}`}
								/>
								<span class="text-sm">{f.name}</span>
							</label>
						</li>
					{/each}
				</ul>
			{/if}
			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => (addOpen = false)}>Cancel</Button>
				<Button disabled={busy || !Object.values(picked).some(Boolean)} onclick={addPicked}>
					Add
				</Button>
			</div>
		</div>
	</ResponsiveModal>
{/if}
