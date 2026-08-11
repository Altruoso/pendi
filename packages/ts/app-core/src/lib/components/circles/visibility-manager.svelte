<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import type { AvailabilityGrant, PublicUser } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import * as Select from '@pendi/ui/select';
	import { Switch } from '@pendi/ui/switch';
	import { Input } from '@pendi/ui/input';
	import { Separator } from '@pendi/ui/separator';
	import { X, Globe } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { errorMessage } from '$lib/error-message.js';
	import { SOCIAL_FALLBACK } from '$lib/social-copy.js';
	import AvatarChip from './avatar-chip.svelte';

	let { friends = [], onChanged }: { friends?: PublicUser[]; onChanged?: () => void } = $props();

	let grants = $state<AvailabilityGrant[]>([]);
	let everyoneUntil = $state('');
	let pickFriend = $state('');
	let personUntil = $state('');
	let busy = $state(false);

	const everyone = $derived(grants.find((g) => g.scope === 'everyone'));
	const people = $derived(grants.filter((g) => g.scope === 'person'));
	const circleGrants = $derived(grants.filter((g) => g.scope === 'circle'));
	// Friends not already granted individually.
	const grantablePeople = $derived(
		friends.filter((f) => !people.some((g) => g.person?.id === f.id))
	);

	const endOfDay = (d: string) => (d ? `${d}T23:59:59.000Z` : undefined);
	const expiryLabel = (g: AvailabilityGrant) =>
		g.expiresAt
			? `until ${new Date(g.expiresAt).toLocaleDateString('en', { month: 'short', day: 'numeric' })}`
			: 'always';

	async function load() {
		grants = await api.getAvailabilityGrants().catch(() => []);
	}
	onMount(load);

	async function apply(fn: () => Promise<AvailabilityGrant[]>) {
		busy = true;
		try {
			grants = await fn();
			onChanged?.();
		} catch (e) {
			toast.error(errorMessage(e, SOCIAL_FALLBACK.freeTimeVisibility));
		} finally {
			busy = false;
		}
	}

	const toggleEveryone = (on: boolean) =>
		on
			? apply(() =>
					api.addAvailabilityGrant({ scope: 'everyone', expiresAt: endOfDay(everyoneUntil) })
				)
			: everyone && apply(() => api.removeAvailabilityGrant(everyone.id));

	// The server upserts one grant per (scope, target), so re-adding "everyone"
	// just updates its expiry — it never creates a duplicate.
	const reapplyEveryoneExpiry = () => {
		if (everyone)
			apply(() =>
				api.addAvailabilityGrant({ scope: 'everyone', expiresAt: endOfDay(everyoneUntil) })
			);
	};

	function allowPerson() {
		if (!pickFriend) return;
		const until = endOfDay(personUntil);
		apply(() =>
			api.addAvailabilityGrant({ scope: 'person', targetId: pickFriend, expiresAt: until })
		);
		pickFriend = '';
		personUntil = '';
	}

	const revoke = (id: string) => apply(() => api.removeAvailabilityGrant(id));
</script>

<div class="space-y-4">
	<!-- Everyone -->
	<div class="space-y-2 rounded-xl border p-3">
		<div class="flex items-center gap-3">
			<Globe class="size-5 shrink-0 text-primary" />
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium">Visible to everyone</p>
				<p class="text-xs text-muted-foreground">
					Anyone you're connected to can see your free/busy.
				</p>
			</div>
			<Switch checked={!!everyone} disabled={busy} onCheckedChange={(v) => toggleEveryone(v)} />
		</div>
		{#if everyone}
			<label class="flex items-center gap-2 text-xs text-muted-foreground">
				until
				<Input
					type="date"
					class="h-8 w-40"
					value={everyone.expiresAt ? everyone.expiresAt.slice(0, 10) : everyoneUntil}
					onchange={(e) => {
						everyoneUntil = e.currentTarget.value;
						reapplyEveryoneExpiry();
					}}
				/>
				<span>{expiryLabel(everyone)}</span>
			</label>
		{/if}
	</div>

	<!-- People -->
	<div class="space-y-2">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
			People you've allowed
		</p>
		{#each people as g (g.id)}
			{#if g.person}
				<div class="flex items-center gap-3 rounded-lg border p-2">
					<AvatarChip user={g.person} class="size-8" />
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium">{g.person.name}</p>
						<p class="text-xs text-muted-foreground">{expiryLabel(g)}</p>
					</div>
					<Button
						size="icon"
						variant="ghost"
						class="size-7 text-muted-foreground"
						aria-label="Revoke"
						onclick={() => revoke(g.id)}
					>
						<X class="size-3.5" />
					</Button>
				</div>
			{/if}
		{/each}

		{#if grantablePeople.length}
			<div class="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-2">
				<Select.Root type="single" bind:value={pickFriend}>
					<Select.Trigger class="h-8 flex-1">
						{@const sel = grantablePeople.find((f) => f.id === pickFriend)}
						{sel?.name ?? 'Allow a friend…'}
					</Select.Trigger>
					<Select.Content>
						<Select.Item value="" label="Allow a friend…" />
						{#each grantablePeople as f (f.id)}
							<Select.Item value={f.id} label={f.name} />
						{/each}
					</Select.Content>
				</Select.Root>
				<Input type="date" class="h-8 w-36" placeholder="until" bind:value={personUntil} />
				<Button size="sm" disabled={busy || !pickFriend} onclick={allowPerson}>Allow</Button>
			</div>
		{:else if people.length === 0}
			<p class="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
				Add friends, then allow specific people to see your free time here.
			</p>
		{/if}
	</div>

	{#if circleGrants.length}
		<Separator />
		<div class="space-y-2">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				Circles you share with
			</p>
			{#each circleGrants as g (g.id)}
				{#if g.circle}
					<div class="flex items-center gap-3 rounded-lg border p-2">
						<div class="flex size-8 items-center justify-center rounded-lg bg-muted">
							{g.circle.emoji || '👥'}
						</div>
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{g.circle.name}</p>
							<p class="text-xs text-muted-foreground">{expiryLabel(g)}</p>
						</div>
						<Button
							size="icon"
							variant="ghost"
							class="size-7 text-muted-foreground"
							aria-label="Stop sharing"
							onclick={() => revoke(g.id)}
						>
							<X class="size-3.5" />
						</Button>
					</div>
				{/if}
			{/each}
		</div>
	{/if}
</div>
