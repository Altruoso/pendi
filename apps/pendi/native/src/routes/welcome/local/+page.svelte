<script lang="ts">
	// Local profile: the embedded database, no account. The warning is the
	// contract — BYOK for AI, and the data lives (and dies) on this device.
	import { goto } from '$app/navigation';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import { Label } from '@pendi/ui/label';
	import { ArrowLeft, HardDrive, KeyRound, TriangleAlert } from '@lucide/svelte';
	import { conn } from '$lib/conn.svelte';
	import { reconfigureApi } from '$lib/runtime';

	let name = $state('');
	let busy = $state(false);
	let error = $state('');

	async function start() {
		busy = true;
		error = '';
		try {
			await conn.useLocal();
			await reconfigureApi();
			await goto(`/welcome/profile?name=${encodeURIComponent(name.trim())}`);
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

		<div class="space-y-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
			<p class="flex items-center gap-2 text-sm font-medium">
				<TriangleAlert class="size-4 text-destructive" /> Before you start
			</p>
			<ul class="space-y-2.5 text-sm text-muted-foreground">
				<li class="flex gap-2.5">
					<KeyRound class="mt-0.5 size-4 shrink-0" />
					<span>
						AI features need <strong class="text-foreground">your own API keys</strong> (bring-your-own-key).
						Without one, Pendi runs its deterministic planner only — which still works great.
					</span>
				</li>
				<li class="flex gap-2.5">
					<HardDrive class="mt-0.5 size-4 shrink-0" />
					<span>
						Your data lives <strong class="text-foreground">only on this device</strong>. There is
						no account, no sync, and no recovery —
						<strong class="text-foreground">deleting the app deletes your data</strong>.
					</span>
				</li>
			</ul>
		</div>

		<div class="space-y-1.5">
			<Label for="local-name">What should we call you?</Label>
			<Input
				id="local-name"
				bind:value={name}
				placeholder="Your name"
				onkeydown={(e) => e.key === 'Enter' && name.trim() && start()}
			/>
		</div>

		{#if error}
			<p class="text-sm text-destructive">{error}</p>
		{/if}

		<div class="flex items-center justify-between">
			<Button type="button" variant="ghost" onclick={() => history.back()}>
				<ArrowLeft class="mr-1 size-4" /> Back
			</Button>
			<Button type="button" disabled={!name.trim() || busy} onclick={start}>
				{busy ? 'Setting up…' : 'I understand, continue'}
			</Button>
		</div>
	</div>
</main>
