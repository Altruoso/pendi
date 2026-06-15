<script lang="ts">
	// Advanced settings — shared across web and native. The cross-platform piece
	// is the device App lock (biometric gate), driven by the runtime `lock`
	// bridge (native-only; web/desktop show it as unavailable). Shells inject
	// platform-specific extras (e.g. native on-device BYOK keys) as children.
	// Session & device management will live here too.
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { ShieldCheck, Fingerprint } from '@lucide/svelte';
	import { toast } from '@pendi/ui/sonner';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { appLock } from '$lib/lock.svelte.js';

	let { children }: { children?: Snippet } = $props();
	let lockBusy = $state(false);

	onMount(() => void appLock.init());

	async function toggleLock(on: boolean) {
		lockBusy = true;
		try {
			const saved = await appLock.setEnabled(on);
			if (on && !saved) {
				toast('App lock not turned on.', {
					description: 'The unlock check was cancelled or unavailable.'
				});
			} else {
				toast.success(saved ? 'App lock on.' : 'App lock off.');
			}
		} finally {
			lockBusy = false;
		}
	}
</script>

<header class="mb-6 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Advanced</h1>
	<p class="text-sm text-muted-foreground">Device lock and on-device options.</p>
</header>

<!-- App lock — opt-in biometric gate, off by default. -->
<section class="space-y-4 rounded-xl border p-4">
	<div class="flex items-center gap-3">
		<Fingerprint class="size-5 text-muted-foreground" />
		<div class="min-w-0">
			<p class="font-medium">App lock</p>
			<p class="text-sm text-muted-foreground">
				Require Face ID, Touch ID, or your device passcode to open Pendi. Off by default.
			</p>
		</div>
		{#if appLock.enabled}
			<span class="ml-auto flex items-center gap-1 text-sm text-primary">
				<ShieldCheck class="size-4" /> On
			</span>
		{/if}
	</div>

	<div class="flex items-center justify-between gap-4 rounded-lg border p-3">
		<div class="space-y-0.5">
			<Label for="app-lock" class="text-sm font-medium">Lock on launch</Label>
			<p class="text-xs text-muted-foreground">
				{#if !appLock.available}
					Biometric unlock isn't available on this device.
				{:else if appLock.enabled}
					Pendi asks to unlock each time it opens.
				{:else}
					Pendi opens straight to your day.
				{/if}
			</p>
		</div>
		<Switch
			id="app-lock"
			checked={appLock.enabled}
			disabled={!appLock.available || lockBusy}
			onCheckedChange={toggleLock}
		/>
	</div>
</section>

{@render children?.()}
