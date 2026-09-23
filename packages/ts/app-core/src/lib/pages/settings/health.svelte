<script lang="ts">
	// Health connection settings, native mobile only. HealthKit never reveals a read
	// denial, so on iOS "no data" gets a settings hint rather than a false "denied".
	import { HeartPulse, RefreshCw, ExternalLink } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import { Label } from '@pendi/ui/label';
	import { health } from '$lib/health.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { formatClock } from '$lib/time-format.js';

	// Hosted and self-hosted mirror a compact daily summary to the server so other
	// devices can plan too; on-device, nothing leaves the phone. The privacy line
	// below must tell the truth for whichever mode this is.
	const onDevice = runtime.mode() === 'on-device';

	const METRIC_LABELS: Record<string, string> = {
		sleep: 'Sleep',
		workouts: 'Workouts',
		steps: 'Steps',
		restingHeartRate: 'Resting heart rate',
		heartRateVariability: 'Heart rate variability'
	};
	const metricLabel = (m: string) => METRIC_LABELS[m] ?? m;

	let busy = $state(false);

	async function connect() {
		busy = true;
		try {
			const ok = await health.connect();
			if (ok) toast.success('Health connected. Your days will tune to your sleep.');
			else
				toast("Pendi couldn't read any health data.", {
					description: 'You can grant access any time from here.'
				});
		} finally {
			busy = false;
		}
	}

	async function resume() {
		busy = true;
		try {
			await health.resume();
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
		return formatClock(new Date(health.lastFetchedAt));
	});

	const hasData = $derived(
		!!health.snapshot &&
			((health.snapshot.nights?.length ?? 0) > 0 || (health.snapshot.workouts?.length ?? 0) > 0)
	);

	const sourceName = $derived(health.platform === 'ios' ? 'the Health app' : 'Health Connect');
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Health</h1>
	<p class="text-sm text-muted-foreground">
		Sleep, steps, workouts, and heart signals gently shape your day, only if you want.
	</p>
</header>

<div class="space-y-6">
	{#if health.remote}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-start gap-3">
				<HeartPulse class="mt-0.5 size-5 shrink-0 text-primary" />
				<div class="space-y-0.5">
					<p class="font-medium">From your phone</p>
					<p class="text-sm text-muted-foreground">
						{updatedLabel ? `Last read at ${updatedLabel}.` : 'Waiting for your phone.'}
						Health data is read on your phone; this device just shows the same summary.
					</p>
				</div>
			</div>
			<Button
				variant="outline"
				class="h-9"
				onclick={refreshNow}
				disabled={busy || health.refreshing}
			>
				<RefreshCw class={busy || health.refreshing ? 'size-4 animate-spin' : 'size-4'} />
				Check for updates
			</Button>
		</section>
	{:else if health.status === 'setup-required'}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-start gap-3">
				<HeartPulse class="mt-0.5 size-5 shrink-0 text-muted-foreground" />
				<p class="font-medium">Health Connect needs attention</p>
			</div>
			<p class="text-sm text-muted-foreground">
				{health.reason === 'providerUpdateRequired'
					? 'The Health Connect app needs an update before Pendi can read from it.'
					: "This device doesn't have Health Connect set up yet. It's a free Google app."}
			</p>
			<Button variant="outline" class="h-9" onclick={() => health.openSettings()}>
				<ExternalLink class="size-4" /> Open Health Connect
			</Button>
		</section>
	{:else if health.status === 'available'}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-start gap-3">
				<HeartPulse class="mt-0.5 size-5 shrink-0 text-muted-foreground" />
				<div class="space-y-0.5">
					<p class="font-medium">Connect health data</p>
					<p class="text-sm text-muted-foreground">
						Read-only, from {sourceName}: sleep with its stages, two weeks of steps and workouts,
						resting heart rate and HRV. Grogginess, sleep debt, workout boosts and the movement
						chart start shaping your day.
					</p>
				</div>
			</div>
			<Button class="h-9" onclick={connect} disabled={busy}>
				{busy ? 'Please wait…' : 'Continue'}
			</Button>
		</section>
	{:else if health.status === 'paused'}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex items-start gap-3">
				<HeartPulse class="mt-0.5 size-5 shrink-0 text-muted-foreground" />
				<div class="space-y-0.5">
					<p class="font-medium">Health reading is off</p>
					<p class="text-sm text-muted-foreground">
						Resuming picks up the access you already gave. What Pendi may read stays yours to change
						in {sourceName}.
					</p>
				</div>
			</div>
			<div class="flex flex-wrap gap-2">
				<Button class="h-9" onclick={resume} disabled={busy}>
					{busy ? 'Please wait…' : 'Resume health reading'}
				</Button>
				<Button variant="outline" class="h-9" onclick={() => health.openSettings()}>
					<ExternalLink class="size-4" /> Open {sourceName}
				</Button>
			</div>
		</section>
	{:else if health.status === 'connected'}
		<section class="space-y-4 rounded-xl border p-4">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div class="flex items-start gap-3">
					<HeartPulse class="mt-0.5 size-5 shrink-0 text-primary" />
					<div class="space-y-0.5">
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
						<span class="rounded-full bg-muted px-2.5 py-0.5 text-xs">{metricLabel(m)}</span>
					{/each}
					{#if health.grantedMetrics.length === 0}
						<p class="text-sm text-muted-foreground">
							No metrics granted right now. Reconnect to pick some.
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
					class="h-9"
					onclick={refreshNow}
					disabled={busy || health.refreshing}
				>
					<RefreshCw class={busy || health.refreshing ? 'size-4 animate-spin' : 'size-4'} />
					Refresh now
				</Button>
				<Button variant="outline" class="h-9" onclick={connect} disabled={busy}>
					Re-check permissions
				</Button>
				<Button variant="outline" class="h-9" onclick={() => health.openSettings()}>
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
		Read-only. Your health data is processed on your phone, and only a compact daily summary is used
		to shape your day: nightly sleep totals with their stage breakdown (deep / core / REM / awake),
		a fortnight's activity ledger (logged workouts merged with a steps-derived walking floor at ~100
		steps a minute, so a walk counts without anyone logging it), and resting heart rate / HRV
		against their baselines for readiness. Measured numbers always beat the plan: sleep marks
		itself, movement marks itself.
		{#if onDevice}
			Everything stays on this device: nothing is uploaded, and disconnecting stops the reading
			right away.
		{:else}
			Raw samples never leave your phone. Only that compact summary reaches your Pendi account so
			your other devices can plan too, and disconnecting removes the synced copy.
		{/if}
	</p>
</div>
