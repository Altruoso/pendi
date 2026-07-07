<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Badge } from '@pendi/ui/badge';
	import * as Select from '@pendi/ui/select';
	import * as Table from '@pendi/ui/table';
	import KpiCard from '$lib/components/kpi-card.svelte';
	import TimeSeries from '$lib/components/charts/time-series.svelte';
	import {
		adminApi,
		AdminApiError,
		type LlmOverview,
		type LlmRouteOverride
	} from '$lib/admin-client';

	let data = $state<LlmOverview | null>(null);
	let loading = $state(true);
	let busy = $state(false);

	// Editable per-feature routing; provider '' means "use the env default".
	let routes = $state<Record<string, { provider: string; model: string }>>({});

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	function seedRoutes(o: LlmOverview) {
		const next: Record<string, { provider: string; model: string }> = {};
		for (const f of o.features) {
			const ov = o.overrides[f];
			next[f] = ov ? { provider: ov.provider, model: ov.model } : { provider: '', model: '' };
		}
		routes = next;
	}

	async function load() {
		loading = true;
		try {
			const o = await adminApi.llmOverview();
			data = o;
			seedRoutes(o);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			loading = false;
		}
	}

	/** Default model a provider advertises (from the published status). */
	const providerModel = (p: string) => data?.status?.providers[p]?.model ?? '';
	const isConfigured = (p: string) => data?.status?.providers[p]?.configured;
	/** Providers selectable for a feature — chat is Anthropic-only; everything
	 *  else falls back to all providers. */
	const providersFor = (feature: string) =>
		data?.featureProviders[feature] ?? data?.providers ?? [];

	function describeDefault(feature: string): string {
		const d = data?.status?.defaults[feature];
		return d ? `${d.provider} · ${d.model}` : 'env default';
	}

	/** When a provider is chosen for a feature, prefill its default model if empty. */
	function onProviderChange(feature: string) {
		const r = routes[feature];
		if (r.provider && !r.model.trim()) r.model = providerModel(r.provider);
	}

	async function save() {
		// Only features with a provider chosen become overrides; the rest revert
		// to the env default (by being omitted from the saved map).
		const features: Record<string, LlmRouteOverride> = {};
		for (const [f, r] of Object.entries(routes)) {
			if (!r.provider) continue;
			if (!r.model.trim()) {
				toast.error(`Set a model for "${f}" or switch it back to Default.`);
				return;
			}
			features[f] = { provider: r.provider, model: r.model.trim() };
		}
		busy = true;
		try {
			await adminApi.setLlmRoutes(features);
			await load();
			toast.success('Routing saved');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			busy = false;
		}
	}

	onMount(load);
</script>

<div class="space-y-6">
	<div class="flex items-start justify-between gap-3">
		<div>
			<h1 class="text-xl font-semibold">Model hub</h1>
			<p class="text-sm text-muted-foreground">
				Which provider &amp; model serves each AI feature, and how it's performing.
			</p>
		</div>
		<Button variant="outline" size="sm" disabled={loading || busy} onclick={load}>Refresh</Button>
	</div>

	{#if loading}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else if !data}
		<p class="text-sm text-destructive">Couldn't load the model hub.</p>
	{:else}
		<!-- Providers -->
		<section class="space-y-2">
			<h2 class="text-sm font-medium text-muted-foreground">Providers</h2>
			{#if !data.status}
				<p class="text-xs text-muted-foreground">
					Awaiting the API's capabilities snapshot. Start the pendi API once to populate it.
				</p>
			{/if}
			<div class="flex flex-wrap gap-2">
				{#each data.providers as p (p)}
					<div class="flex items-center gap-2 rounded-lg bg-card px-3 py-2 ring-1 ring-border">
						<span class="text-sm font-medium capitalize">{p}</span>
						{#if isConfigured(p) === true}
							<Badge variant="secondary">keyed</Badge>
						{:else if isConfigured(p) === false}
							<Badge variant="outline">no key</Badge>
						{/if}
						{#if providerModel(p)}
							<span class="text-xs text-muted-foreground">{providerModel(p)}</span>
						{/if}
					</div>
				{/each}
			</div>
		</section>

		<!-- Per-feature routing -->
		<section class="space-y-3 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Routing</h2>
				<p class="text-sm text-muted-foreground">
					Pin a feature to a provider &amp; model, or leave it on Default (env). Changes apply
					within ~15s, no redeploy. The hub falls back to the default and then the deterministic
					engine if a chosen provider isn't keyed.
				</p>
			</div>

			<div class="space-y-3">
				{#each data.features as f (f)}
					<div class="flex flex-wrap items-center gap-3 border-t pt-3 first:border-t-0 first:pt-0">
						<div class="min-w-40 flex-1">
							<p class="font-mono text-sm">{f}</p>
							<p class="text-xs text-muted-foreground">Default: {describeDefault(f)}</p>
						</div>
						<Select.Root
							type="single"
							value={routes[f].provider || 'default'}
							onValueChange={(v) => {
								routes[f].provider = v === 'default' ? '' : v;
								onProviderChange(f);
							}}
							disabled={busy}
						>
							<Select.Trigger class="h-9 w-44" aria-label={`Provider for ${f}`}>
								{routes[f].provider || 'Default'}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="default" label="Default" />
								{#each providersFor(f) as p (p)}
									<Select.Item
										value={p}
										label={`${p}${isConfigured(p) === false ? ' (no key)' : ''}`}
										disabled={isConfigured(p) === false}
									/>
								{/each}
							</Select.Content>
						</Select.Root>
						<Input
							class="h-9 w-48"
							placeholder={routes[f].provider ? providerModel(routes[f].provider) : 'default'}
							bind:value={routes[f].model}
							disabled={busy || !routes[f].provider}
							aria-label={`Model for ${f}`}
						/>
					</div>
				{/each}
			</div>

			<div class="pt-1">
				<Button onclick={save} disabled={busy}>{busy ? 'Saving…' : 'Save routing'}</Button>
			</div>
		</section>

		<!-- Metrics -->
		<section class="space-y-3">
			<h2 class="text-sm font-medium text-muted-foreground">
				Usage · last {data.metrics.days} days
			</h2>

			<div class="grid grid-cols-2 gap-3 md:grid-cols-4">
				<KpiCard label="Calls" value={data.metrics.totals.calls} />
				<KpiCard
					label="Success rate"
					value={`${data.metrics.totals.successRate}%`}
					sub={`${data.metrics.totals.errors} errors`}
				/>
				<KpiCard label="Avg latency" value={`${data.metrics.totals.avgLatencyMs} ms`} />
				<KpiCard
					label="Tokens"
					value={data.metrics.totals.inTokens + data.metrics.totals.outTokens}
					sub={`${data.metrics.totals.inTokens.toLocaleString()} in · ${data.metrics.totals.outTokens.toLocaleString()} out`}
				/>
			</div>

			<div class="rounded-xl bg-card p-4 ring-1 ring-border">
				<TimeSeries data={data.metrics.series} label="Calls / day" />
			</div>

			<div class="overflow-hidden rounded-xl ring-1 ring-border">
				<Table.Root>
					<Table.Header>
						<Table.Row class="bg-muted/40">
							<Table.Head>Feature</Table.Head>
							<Table.Head>Provider</Table.Head>
							<Table.Head>Model</Table.Head>
							<Table.Head class="text-right">Calls</Table.Head>
							<Table.Head class="text-right">Errors</Table.Head>
							<Table.Head class="text-right">Avg ms</Table.Head>
							<Table.Head class="text-right">Tokens (in / out)</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each data.metrics.rows as r (r.feature + ':' + r.provider)}
							<Table.Row>
								<Table.Cell class="font-mono text-xs">{r.feature}</Table.Cell>
								<Table.Cell class="capitalize">{r.provider}</Table.Cell>
								<Table.Cell class="text-xs text-muted-foreground">{r.model}</Table.Cell>
								<Table.Cell class="text-right tabular-nums">{r.calls.toLocaleString()}</Table.Cell>
								<Table.Cell class="text-right tabular-nums">{r.errors.toLocaleString()}</Table.Cell>
								<Table.Cell class="text-right tabular-nums">{r.avgLatencyMs}</Table.Cell>
								<Table.Cell class="text-right tabular-nums">
									{r.inTokens.toLocaleString()} / {r.outTokens.toLocaleString()}
								</Table.Cell>
							</Table.Row>
						{/each}
						{#if data.metrics.rows.length === 0}
							<Table.Row>
								<Table.Cell colspan={7} class="py-6 text-center text-sm text-muted-foreground">
									No calls recorded yet.
								</Table.Cell>
							</Table.Row>
						{/if}
					</Table.Body>
				</Table.Root>
			</div>
		</section>
	{/if}
</div>
