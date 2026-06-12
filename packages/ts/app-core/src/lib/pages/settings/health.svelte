<script lang="ts">
	// Health connection settings — native mobile only (the hub hides the entry
	// elsewhere). Connect/re-check permissions, see what's granted (Android),
	// refresh the snapshot, or stop reading. Honest about iOS opacity:
	// HealthKit never reveals read denials, so "no data" gets a settings hint
	// instead of a false "denied".
	import { HeartPulse, RefreshCw, ExternalLink } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import { health } from '$lib/health.svelte.js';

	let busy = $state(false);

	async function connect() {
		busy = true;
		try {
			const ok = await health.connect();
			if (ok) toast.success('Health connected — your days will tune to your sleep.');
			else
				toast("Pendi couldn't read any health data.", {
					description: 'You can grant access any time from here.'
				});
		} finally {
			busy = false;
		}
	}

	async function refreshNow() {
		busy = true;
		try {
			await health.refresh({ force: true });
			toast.success('Health data refreshed.');
		} finally {
			busy = false;
		}
	}

	function setEnabled(v: boolean) {
		if (v) void connect();
		else {
			health.disconnect();
			toast('Health reading stopped.', {
				description: 'Nothing was deleted from your health data.'
			});
		}
	}

	const updatedLabel = $derived.by(() => {
		if (!health.lastFetchedAt) return null;
		const d = new Date(health.lastFetchedAt);
		return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	});

	const hasData = $derived(
		!!health.snapshot &&
			((health.snapshot.nights?.length ?? 0) > 0 || (health.snapshot.workouts?.length ?? 0) > 0)
	);

	const sourceName = $derived(health.platform === 'ios' ? 'the Health app' : 'Health Connect');
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-3xl font-semibold tracking-tight">Health</h1>
	<p class="text-muted-foreground">
		Sleep (stages and all), steps, workouts and heart signals shape your energy curve and the
		Balance page — gently, and only if you want.
	</p>
</header>

<div class="space-y-6">
	{#if health.remote}
		<!-- Web/desktop: the snapshot is synced from the phone — read-only. -->
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<HeartPulse class="size-5 text-primary" />
				<div>
					<p class="font-medium">Synced from your phone</p>
					<p class="text-sm text-muted-foreground">
						{updatedLabel
							? `Last synced reading at ${updatedLabel}.`
							: 'Waiting for your phone to sync.'}
						Health data is read on your phone; this device just mirrors the summary.
					</p>
				</div>
			</div>
			<Button variant="outline" size="sm" onclick={refreshNow} disabled={busy || health.refreshing}>
				<RefreshCw class={busy || health.refreshing ? 'size-4 animate-spin' : 'size-4'} />
				Check for updates
			</Button>
		</section>
	{:else if health.status === 'setup-required'}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<HeartPulse class="size-5 text-muted-foreground" />
				<p class="font-medium">Health Connect needs attention</p>
			</div>
			<p class="text-sm text-muted-foreground">
				{health.reason === 'providerUpdateRequired'
					? 'The Health Connect app needs an update before Pendi can read from it.'
					: "This device doesn't have Health Connect set up yet — it's a free Google app."}
			</p>
			<Button variant="outline" size="sm" onclick={() => health.openSettings()}>
				<ExternalLink class="size-4" /> Open Health Connect
			</Button>
		</section>
	{:else if health.status === 'available'}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-center gap-3">
				<HeartPulse class="size-5 text-muted-foreground" />
				<div>
					<p class="font-medium">Connect health data</p>
					<p class="text-sm text-muted-foreground">
						Read-only, from {sourceName}: sleep with its stages, two weeks of steps and workouts,
						resting heart rate and HRV. Grogginess, sleep debt, workout boosts and the movement
						chart start shaping your day.
					</p>
				</div>
			</div>
			<Button onclick={connect} disabled={busy}>
				{busy ? 'Connecting…' : 'Connect'}
			</Button>
		</section>
	{:else if health.status === 'connected'}
		<section class="space-y-4 rounded-xl border p-4">
			<div class="flex items-center justify-between gap-3">
				<div class="flex items-center gap-3">
					<HeartPulse class="size-5 text-primary" />
					<div>
						<Label for="health-enabled" class="font-medium">Connected</Label>
						<p class="text-sm text-muted-foreground">
							{updatedLabel ? `Last read at ${updatedLabel}.` : 'Waiting for the first read.'}
						</p>
					</div>
				</div>
				<Switch id="health-enabled" checked={true} onCheckedChange={setEnabled} />
			</div>

			{#if health.permissionState === 'exact'}
				<div class="flex flex-wrap gap-1.5">
					{#each health.grantedMetrics as m (m)}
						<span class="rounded-full bg-muted px-2.5 py-0.5 text-xs">{m}</span>
					{/each}
					{#if health.grantedMetrics.length === 0}
						<p class="text-sm text-muted-foreground">
							No metrics granted right now — reconnect to pick some.
						</p>
					{/if}
				</div>
			{:else}
				<p class="text-sm text-muted-foreground">
					Apple doesn't tell apps which read permissions are granted.
					{#if !hasData}
						If something's missing, check Sharing for Pendi in the Health app.
					{/if}
				</p>
			{/if}

			<div class="flex flex-wrap gap-2">
				<Button
					variant="outline"
					size="sm"
					onclick={refreshNow}
					disabled={busy || health.refreshing}
				>
					<RefreshCw class={busy || health.refreshing ? 'size-4 animate-spin' : 'size-4'} />
					Refresh now
				</Button>
				<Button variant="outline" size="sm" onclick={connect} disabled={busy}>
					Re-check permissions
				</Button>
				<Button variant="outline" size="sm" onclick={() => health.openSettings()}>
					<ExternalLink class="size-4" /> Open {sourceName}
				</Button>
			</div>
		</section>
	{:else}
		<section class="rounded-xl border border-dashed p-4">
			<p class="text-sm text-muted-foreground">Health data isn't available on this device.</p>
		</section>
	{/if}

	<p class="rounded-lg bg-muted/50 px-3 py-2.5 text-sm leading-relaxed text-muted-foreground">
		Read-only. Your health data is processed on your phone — only a compact daily summary is used to
		shape your day: nightly sleep totals with their stage breakdown (deep / core / REM / awake), a
		fortnight's activity ledger (logged workouts merged with a steps-derived walking floor at ~100
		steps a minute — so a walk counts without anyone logging it), and resting heart rate / HRV
		against their baselines for readiness. Measured numbers always beat the plan: sleep marks
		itself, movement marks itself. That summary syncs to your Pendi server so your other devices
		show the same charts; raw samples never leave the device, and disconnecting removes the synced
		copy.
	</p>
</div>
