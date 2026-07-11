<script lang="ts">
	// Local profile: the embedded database, no account. The contract is the
	// disclaimer (data lives and dies on this device). AI is bring-your-own-key,
	// and every key is optional — added here or later in Settings › Advanced;
	// they only unlock the AI extras on top of the deterministic planner.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { ArrowLeft, HardDrive, KeyRound, TriangleAlert, Sparkles } from '@lucide/svelte';
	import { conn } from '$lib/conn.svelte';
	import { byok } from '$lib/byok.svelte';
	import { reconfigureApi } from '$lib/runtime';
	import { LOCAL_MODE_ENABLED } from '$lib/local-mode';

	// Local mode is feature-gated off in this build — this route shouldn't be
	// reachable, but bounce anyone who hand-enters the URL back to sign-in.
	onMount(() => {
		if (!LOCAL_MODE_ENABLED) void goto('/welcome');
	});

	let anthropicKey = $state('');
	let busy = $state(false);
	let error = $state('');

	async function start() {
		busy = true;
		error = '';
		try {
			await conn.useLocal();
			// Save the AI key (if given) so on-device chat + suggestions light up right
			// away; skipping is fine — it can be added later in Settings › Advanced, and
			// everything AI-powered turns on the moment a key lands.
			if (anthropicKey.trim()) await byok.set({ anthropic: anthropicKey });
			await reconfigureApi();
			await goto('/welcome/profile');
		} catch {
			// The embedded database failed to start — surface it instead of silently
			// stranding the user on this screen. Reset so a retry starts clean.
			error = "Couldn't start a local profile on this device. Please try again.";
			await conn.reset().catch(() => {});
		} finally {
			busy = false;
		}
	}
</script>

<main
	class="flex min-h-[100svh] flex-col px-5 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top))+2.5rem)] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom))+2.5rem)]"
>
	<div class="mx-auto my-auto w-full max-w-md space-y-6">
		<header class="space-y-1">
			<p class="font-display text-lg font-semibold text-primary">Pendi</p>
			<h1 class="font-display text-2xl font-semibold tracking-tight">A local profile</h1>
			<p class="text-sm text-muted-foreground">
				Everything runs on this device with an embedded database. No account, no server.
			</p>
		</header>

		<!-- The one thing that really matters here: on-device, no recovery. -->
		<div class="space-y-2.5 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
			<p class="flex items-center gap-2 text-sm font-medium">
				<TriangleAlert class="size-4 text-destructive" /> Before you start
			</p>
			<p class="flex gap-2.5 text-sm text-muted-foreground">
				<HardDrive class="mt-0.5 size-4 shrink-0" />
				<span>
					Your data lives <strong class="text-foreground">only on this device</strong>. No account,
					no sync, and no recovery:
					<strong class="text-foreground">deleting the app deletes your data</strong>.
				</span>
			</p>
		</div>

		<!-- Optional keys. Everything works without them; they just add the AI extras. -->
		<section class="space-y-3">
			<div class="space-y-1">
				<p class="text-sm font-medium">Your keys, all optional</p>
				<p class="text-xs text-muted-foreground">
					Add them now or any time in Settings › Advanced. Pendi is fully usable without one; a key
					only turns on the AI extras, and they light up the moment you add it.
				</p>
			</div>

			<div class="space-y-2.5 rounded-xl border p-3.5">
				<div class="flex items-start gap-2.5">
					<Sparkles class="mt-0.5 size-4 shrink-0 text-primary" />
					<div class="min-w-0">
						<p class="text-sm font-medium">Anthropic key</p>
						<p class="text-xs text-muted-foreground">
							Turns on chat with Pendi, warmer daily wording, and plans you can adjust in plain
							language. Without it, the deterministic planner and every manual form still work.
						</p>
					</div>
				</div>
				<Input
					type="password"
					autocomplete="off"
					placeholder="sk-ant-… (optional)"
					bind:value={anthropicKey}
				/>
				<p class="text-[11px] leading-relaxed text-muted-foreground">
					Sent only to Anthropic over HTTPS and kept on this device. It is billing-capable, so add
					it only if you're comfortable keeping it here.
				</p>
			</div>

			<div class="rounded-xl border border-dashed p-3.5">
				<p class="flex items-center gap-2 text-sm font-medium">
					<KeyRound class="size-4 text-muted-foreground" /> Data keys are coming
				</p>
				<p class="mt-1 text-xs text-muted-foreground">
					Soon you'll add free, low-stakes keys (TMDB, IGDB) here too, to light up media tracking
					and release dates on-device.
				</p>
			</div>
		</section>

		{#if error}
			<p class="text-sm text-destructive">{error}</p>
		{/if}

		<div class="flex items-center justify-between">
			<Button type="button" variant="ghost" onclick={() => history.back()}>
				<ArrowLeft class="mr-1 size-4" /> Back
			</Button>
			<Button type="button" disabled={busy} onclick={start}>
				{busy ? 'Setting up…' : 'Continue'}
			</Button>
		</div>
	</div>
</main>
