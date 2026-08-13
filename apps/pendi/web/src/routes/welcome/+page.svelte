<script lang="ts">
	// The front door for a signed-out visitor: the splash introduces Pendi, and a
	// scroll down reaches the product demo. "Get started" walks into the
	// build-first onboarding (the account ask stays at ITS end); returning people
	// take the login link. A signed-in arrival has no business here — send them
	// home to the real thing.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button } from '@pendi/ui/button';
	import { ArrowRight } from '@lucide/svelte';
	import { auth, api } from '@pendi/app-core';
	import type { KitName } from '@pendi/ui/illustration-kit';
	import WelcomeFrontDoor from '@pendi/app-core/components/welcome/welcome-front-door';

	// Which artwork direction ships is an admin setting while the brand decision is
	// open. The splash already opens on a loader, so the fetch hides inside a beat
	// the animation was going to spend anyway — rather than flashing one kit and
	// swapping to the other.
	let kit = $state<KitName>('retro-warm');
	let loading = $state(true);

	onMount(async () => {
		await auth.restore();
		if (auth.isLoggedIn) {
			void goto(resolve('/'), { replaceState: true });
			return;
		}

		try {
			// Never let config decide whether the front door appears. The web shell is
			// always hosted — its initRuntime passes no createApi, so `api` is the
			// remote client and this is a live call over the network — which means a
			// slow answer, an unreachable host or an error response are the ways it
			// goes wrong. The race caps the wait at 1.2s and the catch folds every
			// other failure onto the default kit, so the splash is never held on its
			// loader by a setting nobody has to have.
			const brand = await Promise.race([
				api.getBrandConfig(),
				new Promise<null>((r) => setTimeout(() => r(null), 1200))
			]);
			if (brand?.welcomeKit) kit = brand.welcomeKit;
		} catch {
			// Fall through on the default kit.
		} finally {
			loading = false;
		}
	});
</script>

<svelte:head>
	<title>Pendi</title>
</svelte:head>

<WelcomeFrontDoor {kit} {loading}>
	{#snippet footer()}
		<Button href={resolve('/onboarding')} size="lg" class="w-full">
			Get started <ArrowRight class="ml-1 size-4" />
		</Button>
		<p class="text-sm text-muted-foreground">
			Already have an account?
			<a class="text-primary underline-offset-4 hover:underline" href={resolve('/login')}>Log in</a>
		</p>
	{/snippet}
</WelcomeFrontDoor>
