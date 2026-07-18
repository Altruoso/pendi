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
	import ProductDemo from '@pendi/app-core/components/welcome/product-demo';

	onMount(async () => {
		await auth.restore();
		if (auth.isLoggedIn) void goto(resolve('/'), { replaceState: true });
	});

	// The headline belongs to the scene on screen; the demo drives it.
	let title = $state('Become the best you.');
</script>

<svelte:head>
	<title>Pendi</title>
</svelte:head>

<main class="mx-auto flex min-h-svh max-w-2xl flex-col items-center px-5 py-10 text-center">
	<!-- The headline box reserves two lines: a rotating title that reflows the
	     page every cycle is continuous layout shift on the front door. -->
	<div class="flex min-h-24 items-center sm:min-h-32">
		{#key title}
			<h1 class="demo-pop font-display text-4xl font-semibold tracking-tight sm:text-5xl">
				{title}
			</h1>
		{/key}
	</div>
	<p class="mt-3 text-muted-foreground">The complete independent well being toolkit, Pendi.</p>

	<div class="mt-8">
		<ProductDemo bind:title />
	</div>

	<div class="mt-8 flex w-full max-w-xs flex-col items-center gap-3">
		<Button href={resolve('/onboarding')} size="lg" class="w-full">
			Get started <ArrowRight class="ml-1 size-4" />
		</Button>
		<p class="text-sm text-muted-foreground">
			Already have an account?
			<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}>Log in</a>
		</p>
	</div>
</main>
