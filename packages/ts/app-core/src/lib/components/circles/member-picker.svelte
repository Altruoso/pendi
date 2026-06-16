<script lang="ts">
	import { onMount } from 'svelte';
	import type { PublicUser } from '@pendi/types';
	import * as Popover from '@pendi/ui/popover';
	import * as Command from '@pendi/ui/command';
	import { buttonVariants } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import { Mail, UserPlus, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import AvatarChip from './avatar-chip.svelte';

	// `value` is a list of emails — the same contract the invite API speaks, so a
	// picked friend and a hand-typed address are indistinguishable downstream.
	// `exclude` hides people who are already in (e.g. current circle members).
	let {
		value = $bindable([]),
		exclude = [],
		placeholder = 'Search friends or type an email…'
	}: { value?: string[]; exclude?: string[]; placeholder?: string } = $props();

	const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

	let open = $state(false);
	let query = $state('');
	let friends = $state<PublicUser[]>([]);

	onMount(async () => {
		try {
			const edges = await api.getFriends();
			friends = edges.filter((e) => e.status === 'accepted').map((e) => e.user);
		} catch {
			// Friend search is a convenience; typing an email still works without it.
		}
	});

	const byEmail = $derived(new Map(friends.map((u) => [u.email.toLowerCase(), u])));
	const taken = $derived(new Set([...value, ...exclude].map((e) => e.toLowerCase())));
	const q = $derived(query.trim().toLowerCase());

	const matches = $derived(
		friends
			.filter((u) => !taken.has(u.email.toLowerCase()))
			.filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
	);

	const typedEmail = $derived(q && EMAIL.test(q) ? q : '');
	const canInviteTyped = $derived(
		!!typedEmail &&
			!taken.has(typedEmail) &&
			!matches.some((u) => u.email.toLowerCase() === typedEmail)
	);

	function add(email: string) {
		const e = email.trim().toLowerCase();
		if (e && !value.some((x) => x.toLowerCase() === e)) value = [...value, e];
		query = '';
	}
	const remove = (e: string) => (value = value.filter((x) => x !== e));
</script>

<div class="flex flex-col gap-2">
	{#if value.length}
		<div class="flex flex-wrap gap-1.5">
			{#each value as e (e)}
				{@const u = byEmail.get(e.toLowerCase())}
				<span
					class="inline-flex items-center gap-1.5 rounded-md bg-muted py-0.5 pr-1 pl-1.5 text-xs"
				>
					{#if u}
						<AvatarChip user={u} class="size-4" />
						<span>{u.name}</span>
					{:else}
						<Mail class="size-3 text-muted-foreground" />
						<span>{e}</span>
					{/if}
					<button
						type="button"
						class="rounded-sm text-muted-foreground hover:text-foreground"
						onclick={() => remove(e)}
						aria-label="Remove {u?.name ?? e}"
					>
						<X class="size-3" />
					</button>
				</span>
			{/each}
		</div>
	{/if}

	<Popover.Root bind:open>
		<Popover.Trigger
			class={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'w-fit gap-1.5')}
		>
			<UserPlus class="size-4" />
			Add people
		</Popover.Trigger>
		<Popover.Content class="w-72 p-0" align="start">
			<Command.Root shouldFilter={false}>
				<Command.Input bind:value={query} {placeholder} />
				<Command.List>
					<Command.Empty>
						{#if !q}
							{friends.length
								? 'Start typing to find a friend.'
								: 'No friends yet — type an email to invite someone.'}
						{:else if EMAIL.test(q)}
							That email is already on the list.
						{:else}
							No friends match. Type a full email to invite someone new.
						{/if}
					</Command.Empty>
					{#if matches.length}
						<Command.Group heading="Friends">
							{#each matches as u (u.id)}
								<Command.Item value={u.id} onSelect={() => add(u.email)}>
									<AvatarChip user={u} class="size-7" />
									<div class="min-w-0 flex-1">
										<p class="truncate text-sm">{u.name}</p>
										<p class="truncate text-xs text-muted-foreground">{u.email}</p>
									</div>
								</Command.Item>
							{/each}
						</Command.Group>
					{/if}
					{#if canInviteTyped}
						<Command.Group heading="Invite by email">
							<Command.Item value={`invite:${typedEmail}`} onSelect={() => add(typedEmail)}>
								<Mail />
								<span class="flex-1 truncate">
									Invite <span class="font-medium">{typedEmail}</span>
								</span>
							</Command.Item>
						</Command.Group>
					{/if}
				</Command.List>
			</Command.Root>
		</Popover.Content>
	</Popover.Root>
</div>
