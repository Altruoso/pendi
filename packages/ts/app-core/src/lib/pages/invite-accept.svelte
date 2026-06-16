<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { Users, Check, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';

	let { token }: { token: string } = $props();

	let phase = $state<'loading' | 'need-auth' | 'ok' | 'error'>('loading');
	let message = $state('');

	onMount(async () => {
		await auth.restore();
		if (!auth.isLoggedIn) {
			phase = 'need-auth';
			return;
		}
		try {
			await api.acceptInviteToken(token);
			phase = 'ok';
		} catch (e) {
			phase = 'error';
			message = e instanceof Error ? e.message : 'This invite could not be accepted.';
		}
	});
</script>

<main
	class="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 text-center"
>
	{#if phase === 'loading'}
		<Users class="size-8 animate-pulse text-muted-foreground" />
		<p class="mt-3 text-sm text-muted-foreground">Accepting your invite…</p>
	{:else if phase === 'need-auth'}
		<Users class="size-8 text-muted-foreground" />
		<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">You've been invited</h1>
		<p class="mt-2 text-sm text-muted-foreground">
			Log in or create your account, then open this link again to join.
		</p>
		<div class="mt-6 flex gap-2">
			<Button href="/login">Log in</Button>
			<Button variant="outline" href="/signup">Sign up</Button>
		</div>
	{:else if phase === 'ok'}
		<div
			class="flex size-12 items-center justify-center rounded-full bg-kind-connection/15 text-kind-connection"
		>
			<Check class="size-6" />
		</div>
		<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">You're in 🧡</h1>
		<p class="mt-2 text-sm text-muted-foreground">The invite is accepted. Welcome to the circle.</p>
		<Button class="mt-6" onclick={() => goto(resolve('/circle'))}>Open your circle</Button>
	{:else}
		<div
			class="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive"
		>
			<X class="size-6" />
		</div>
		<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Couldn't accept</h1>
		<p class="mt-2 text-sm text-muted-foreground">{message}</p>
		<Button class="mt-6" variant="outline" onclick={() => goto(resolve('/circle'))}>
			Go to your circle
		</Button>
	{/if}
</main>
