<script lang="ts">
	// The front door for a signed-out visitor: the product demo first, words
	// second. "Get started" walks into the build-first onboarding (the account
	// ask stays at ITS end); returning people take the login link. A signed-in
	// arrival has no business here — send them home to the real thing.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { ArrowRight } from '@lucide/svelte';
	import { auth } from '@pendi/app-core';
	import WelcomeHero from '@pendi/app-core/components/welcome/welcome-hero';

	onMount(async () => {
		await auth.restore();
		if (auth.isLoggedIn) void goto(resolve('/'), { replaceState: true });
	});
</script>

<svelte:head>
	<title>Pendi</title>
</svelte:head>

<WelcomeHero>
	{#snippet footer()}
		<Button href={resolve('/onboarding')} size="lg" class="w-full">
			Get started <ArrowRight class="ml-1 size-4" />
		</Button>
		<p class="text-sm text-muted-foreground">
			Already have an account?
			<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}>Log in</a>
		</p>
	{/snippet}
</WelcomeHero>
