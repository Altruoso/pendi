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

	// Editable per-feature routing; provider '' means "use the default".
	let routes = $state<Record<string, { provider: string; model: string }>>({});
	// Editable global default route; provider '' means "env defaults".
	let defaultRoute = $state<{ provider: string; model: string }>({ provider: '', model: '' });
	// Rows whose model is hand-typed rather than picked from the provider's
	// catalog. Keyed by feature (plus DEFAULT_KEY for the default-route row).
	let customModel = $state<Record<string, boolean>>({});
	const DEFAULT_KEY = '__default';

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	/** A provider's curated model menu (old snapshots fall back to its default). */
	const modelsFor = (p: string) => {
		const s = data?.status?.providers[p];
		return s?.models?.length ? s.models : s?.model ? [s.model] : [];
	};
	const isConfigured = (p: string) => data?.status?.providers[p]?.configured;
	/** Providers selectable for a feature — chat needs an Anthropic-Messages-
	 *  capable provider; everything else falls back to all providers. */
	const providersFor = (feature: string) =>
		data?.featureProviders[feature] ?? data?.providers ?? [];

	function seedRoutes(o: LlmOverview) {
		const next: Record<string, { provider: string; model: string }> = {};
		const custom: Record<string, boolean> = {};
		const seed = (key: string, ov: LlmRouteOverride | null | undefined) => {
			const r = ov ? { provider: ov.provider, model: ov.model } : { provider: '', model: '' };
			custom[key] = !!ov && !modelsFor(ov.provider).includes(ov.model);
			return r;
		};
		for (const f of o.features) next[f] = seed(f, o.overrides[f]);
		routes = next;
		defaultRoute = seed(DEFAULT_KEY, o.defaultRoute);
		customModel = custom;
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

	/** What serves `feature` with no per-feature override: the admin default
	 *  route when eligible, else the published env default. */
	function describeDefault(feature: string): string {
		const saved = data?.defaultRoute;
		if (saved && providersFor(feature).includes(saved.provider)) {
			return `${saved.provider} · ${saved.model} (default switch)`;
		}
		const d = data?.status?.defaults[feature];
		return d ? `${d.provider} · ${d.model} (env)` : 'env default';
	}

	/** Combined picker value: one dropdown of provider·model pairs (grouped by
	 *  provider), plus a per-provider Custom entry that reveals free text. */
	const routeValue = (key: string, r: { provider: string; model: string }) =>
		r.provider ? `${r.provider}::${customModel[key] ? '__custom' : r.model}` : 'default';

	function onRoutePick(key: string, r: { provider: string; model: string }, v: string) {
		if (v === 'default') {
			r.provider = '';
			r.model = '';
			customModel[key] = false;
			return;
		}
		const sep = v.indexOf('::');
		r.provider = v.slice(0, sep);
		const m = v.slice(sep + 2);
		if (m === '__custom') {
			customModel[key] = true;
			r.model = '';
		} else {
			customModel[key] = false;
			r.model = m;
		}
	}

	async function save() {
		// Only features with a provider chosen become overrides; the rest revert
		// to the default (by being omitted from the saved map).
		const features: Record<string, LlmRouteOverride> = {};
		for (const [f, r] of Object.entries(routes)) {
			if (!r.provider) continue;
			if (!r.model.trim()) {
				toast.error(`Set a model for "${f}" or switch it back to Default.`);
				return;
			}
			features[f] = { provider: r.provider, model: r.model.trim() };
		}
		let def: LlmRouteOverride | null = null;
		if (defaultRoute.provider) {
			if (!defaultRoute.model.trim()) {
				toast.error('Set a model for the default route or switch it back to Env.');
				return;
			}
			def = { provider: defaultRoute.provider, model: defaultRoute.model.trim() };
		}
		busy = true;
		try {
			await adminApi.setLlmRoutes(features, def);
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
						{#if modelsFor(p).length}
							<span class="text-xs text-muted-foreground">{modelsFor(p).join(' · ')}</span>
						{/if}
					</div>
				{/each}
			</div>
		</section>

		{#snippet routePicker(
			key: string,
			r: { provider: string; model: string },
			allowed: string[],
			noneLabel: string
		)}
			<Select.Root
				type="single"
				value={routeValue(key, r)}
				onValueChange={(v) => onRoutePick(key, r, v)}
				disabled={busy}
			>
				{@const label = r.provider
					? `${r.provider} · ${customModel[key] ? 'Custom…' : r.model || 'model'}`
					: noneLabel}
				<Select.Trigger class="h-9 w-96 max-w-full" title={label} aria-label={`Route for ${key}`}>
					<span class="min-w-0 truncate">{label}</span>
				</Select.Trigger>
				<Select.Content>
					<Select.Item value="default" label={noneLabel} />
					{#each allowed as p (p)}
						<Select.Group>
							<Select.GroupHeading class="capitalize">
								{p}{isConfigured(p) === false ? ' (no key)' : ''}
							</Select.GroupHeading>
							{#each modelsFor(p) as m (m)}
								<Select.Item value={`${p}::${m}`} label={m} disabled={isConfigured(p) === false} />
							{/each}
							<Select.Item
								value={`${p}::__custom`}
								label="Custom…"
								disabled={isConfigured(p) === false}
							/>
						</Select.Group>
					{/each}
				</Select.Content>
			</Select.Root>
			{#if r.provider && customModel[key]}
				<Input
					class="h-9 w-64"
					placeholder="model id (e.g. openai/gpt-oss-120b)"
					bind:value={r.model}
					disabled={busy}
					aria-label={`Custom model for ${key}`}
				/>
			{/if}
		{/snippet}

		<!-- Default route -->
		<section class="space-y-3 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Default provider &amp; model</h2>
				<p class="text-sm text-muted-foreground">
					The global default: serves every feature without a per-feature pin below (features the
					provider can't drive keep their env default). Switch it back to Env to restore the
					deploy-time defaults.
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-3">
				{@render routePicker(DEFAULT_KEY, defaultRoute, data.providers, 'Env')}
			</div>
		</section>

		<!-- Per-feature routing -->
		<section class="space-y-3 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Routing</h2>
				<p class="text-sm text-muted-foreground">
					Pin a feature to a provider &amp; model, or leave it on Default (the switch above, else
					env). Changes apply within ~15s, no redeploy. The hub falls back to the default and then
					the deterministic engine if a chosen provider isn't keyed.
				</p>
			</div>

			<div class="space-y-3">
				{#each data.features as f (f)}
					<div class="flex flex-wrap items-center gap-3 border-t pt-3 first:border-t-0 first:pt-0">
						<div class="min-w-40 flex-1">
							<p class="font-mono text-sm">{f}</p>
							<p class="text-xs text-muted-foreground">Default: {describeDefault(f)}</p>
						</div>
						{@render routePicker(f, routes[f], providersFor(f), 'Default')}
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
						{#each data.metrics.rows as r (r.feature + ':' + r.provider + ':' + r.model)}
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
