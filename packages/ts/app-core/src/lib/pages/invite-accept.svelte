<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { Users, Check, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { auth } from '$lib/auth.svelte.js';
	import { errorMessage } from '$lib/error-message.js';
	import { INVITE_ERROR } from './invite-copy.js';

	let { token }: { token: string } = $props();

	// Accept the invite once on mount. The non-error "not signed in yet" outcome is
	// encoded in the resolved value; a real failure throws to the {:catch} branch.
	async function accept(): Promise<'need-auth' | 'ok'> {
		await auth.restore();
		if (!auth.isLoggedIn) return 'need-auth';
		await api.acceptInviteToken(token);
		return 'ok';
	}
	const accepting = accept();
</script>

<main
	class="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 text-center"
>
	{#await accepting}
		<Users class="size-8 animate-pulse text-muted-foreground" />
		<p class="mt-3 text-sm text-muted-foreground">Accepting your invite…</p>
	{:then status}
		{#if status === 'need-auth'}
			<Users class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">You've been invited</h1>
			<p class="mt-2 text-sm text-muted-foreground">
				Log in or create your account, then open this link again to join.
			</p>
			<div class="mt-6 flex gap-2">
				<Button href="/login">Log in</Button>
				<Button variant="outline" href="/signup">Sign up</Button>
			</div>
		{:else}
			<div
				class="flex size-12 items-center justify-center rounded-full bg-kind-connection/15 text-kind-connection-mark"
			>
				<Check class="size-6" />
			</div>
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">You're in 🧡</h1>
			<p class="mt-2 text-sm text-muted-foreground">
				The invite is accepted. Welcome to the circle.
			</p>
			<Button class="mt-6" onclick={() => goto(resolve('/social'))}>Open your chats</Button>
		{/if}
	{:catch e}
		<div
			class="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive"
		>
			<X class="size-6" />
		</div>
		<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Couldn't accept</h1>
		<!-- The API's own reason is the useful one here ("This invite is no longer
		     open"), but `e.message` carried it wrapped in the wire line, and this
		     paragraph is a whole-page state that STAYS on screen rather than a toast
		     that passes. `errorMessage` takes the reason and refuses the rest. -->
		<p class="mt-2 text-sm text-muted-foreground">
			{errorMessage(e, INVITE_ERROR.accept)}
		</p>
		<Button class="mt-6" variant="outline" onclick={() => goto(resolve('/social'))}>
			Go to your chats
		</Button>
	{/await}
</main>
