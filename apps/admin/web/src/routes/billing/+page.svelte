<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import * as Table from '@pendi/ui/table';
	import * as Select from '@pendi/ui/select';
	import { Plus, RotateCcw, X } from '@lucide/svelte';
	import {
		adminApi,
		AdminApiError,
		type BillingConfig,
		type LimitsConfig
	} from '$lib/admin-client';
	import { relTime } from '$lib/format';

	const errMsg = (e: unknown) =>
		e instanceof AdminApiError || e instanceof Error ? e.message : 'Something went wrong';

	type Interval = BillingConfig['default']['interval'];
	const TIERS = ['free', 'trial', 'paid', 'comp'] as const;
	type Tier = (typeof TIERS)[number];

	let loading = $state(true);
	let savingPricing = $state(false);
	let savingLimits = $state(false);

	// ── Pricing (all inputs kept as strings; typed payload built on save) ───────
	let p = $state({
		plan: 'personal',
		trialDays: '7',
		enabled: true,
		amount: '1000',
		currency: 'usd',
		interval: 'month',
		regions: [] as Array<{ code: string; amount: string; currency: string; interval: string }>,
		dodoProductId: '',
		appstoreProductId: '',
		playstoreProductId: '',
		dodoPriceIds: [] as Array<{ region: string; priceId: string }>,
		updatedAt: '' as string | undefined
	});

	// Env-seeded product-id defaults (read-only). Each field falls back to these
	// when left blank; the per-field reset restores them. Keyed by platform axis.
	let productDefaults = $state<{ dodo?: string; ios?: string; android?: string }>({});
	// The three product-id fields, each tied to its env-default key, so the
	// input + reset button + hint render from one list (no per-field duplication).
	const productFields = [
		{ id: 'dodo-product', label: 'Dodo product id', key: 'dodoProductId', envKey: 'dodo' },
		{
			id: 'appstore-product',
			label: 'App Store product id',
			key: 'appstoreProductId',
			envKey: 'ios'
		},
		{
			id: 'playstore-product',
			label: 'Play Store product id',
			key: 'playstoreProductId',
			envKey: 'android'
		}
	] as const;

	/** Reset a product-id field to its env seed (the "safe rollback to env"). */
	function resetToEnv(field: (typeof productFields)[number]) {
		p[field.key] = productDefaults[field.envKey] ?? '';
	}

	// ── Per-tier limits ─────────────────────────────────────────────────────────
	let lim = $state<
		Record<Tier, { tokenBudget: string; periodDays: string; burstPerMinute: string }>
	>({
		free: { tokenBudget: '', periodDays: '30', burstPerMinute: '30' },
		trial: { tokenBudget: '', periodDays: '7', burstPerMinute: '30' },
		paid: { tokenBudget: '', periodDays: '30', burstPerMinute: '30' },
		comp: { tokenBudget: '', periodDays: '30', burstPerMinute: '30' }
	});
	let limitsUpdatedAt = $state<string | undefined>(undefined);

	function loadPricing(c: BillingConfig) {
		p.plan = c.plan;
		p.trialDays = String(c.trialDays);
		p.enabled = c.enabled;
		p.amount = String(c.default.amount);
		p.currency = c.default.currency;
		p.interval = c.default.interval;
		p.regions = Object.entries(c.regions ?? {}).map(([code, pr]) => ({
			code,
			amount: String(pr.amount),
			currency: pr.currency,
			interval: pr.interval
		}));
		p.dodoProductId = c.providerRefs?.dodo?.productId ?? '';
		p.appstoreProductId = c.storeRefs?.ios?.productId ?? '';
		p.playstoreProductId = c.storeRefs?.android?.productId ?? '';
		p.dodoPriceIds = Object.entries(c.providerRefs?.dodo?.priceIds ?? {}).map(
			([region, priceId]) => ({
				region,
				priceId: String(priceId)
			})
		);
		p.updatedAt = c.updatedAt;
	}

	function loadLimits(c: LimitsConfig) {
		for (const t of TIERS) {
			lim[t] = {
				tokenBudget: c[t].tokenBudget == null ? '' : String(c[t].tokenBudget),
				periodDays: String(c[t].periodDays),
				burstPerMinute: String(c[t].burstPerMinute)
			};
		}
		limitsUpdatedAt = c.updatedAt;
	}

	async function load() {
		loading = true;
		try {
			const [pricing, limits, defaults] = await Promise.all([
				adminApi.getPricing(),
				adminApi.getLimits(),
				adminApi.getProductDefaults()
			]);
			loadPricing(pricing);
			loadLimits(limits);
			productDefaults = defaults;
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			loading = false;
		}
	}

	function asInterval(v: string): Interval {
		return v === 'year' ? 'year' : 'month';
	}

	function buildPricing(): Omit<BillingConfig, 'sandboxUserIds'> | null {
		const amount = Number(p.amount);
		const trialDays = Number(p.trialDays);
		if (!Number.isFinite(amount) || amount < 0) {
			toast.error('Enter a valid price (minor units, e.g. 1000 = $10.00).');
			return null;
		}
		if (!p.currency.trim()) {
			toast.error('Enter a currency code (e.g. usd).');
			return null;
		}
		if (!Number.isFinite(trialDays) || trialDays < 0) {
			toast.error('Enter a valid number of trial days.');
			return null;
		}

		const regions: BillingConfig['regions'] = {};
		for (const r of p.regions) {
			const code = r.code.trim();
			if (!code) continue;
			const a = Number(r.amount);
			if (!Number.isFinite(a) || a < 0) {
				toast.error(`Enter a valid amount for region "${code}".`);
				return null;
			}
			regions[code] = {
				amount: Math.trunc(a),
				currency: r.currency.trim() || p.currency.trim(),
				interval: asInterval(r.interval)
			};
		}

		const priceIds: Record<string, string> = {};
		for (const pr of p.dodoPriceIds) {
			const region = pr.region.trim();
			if (region && pr.priceId.trim()) priceIds[region] = pr.priceId.trim();
		}
		const dodoProductId = p.dodoProductId.trim();
		const dodo =
			dodoProductId || Object.keys(priceIds).length
				? {
						...(dodoProductId ? { productId: dodoProductId } : {}),
						...(Object.keys(priceIds).length ? { priceIds } : {})
					}
				: undefined;

		const providerRefs: BillingConfig['providerRefs'] = {
			...(dodo ? { dodo } : {})
		};
		// Store product ids keyed by platform (ios/android), not the store brand.
		const storeRefs: BillingConfig['storeRefs'] = {
			...(p.appstoreProductId.trim() ? { ios: { productId: p.appstoreProductId.trim() } } : {}),
			...(p.playstoreProductId.trim()
				? { android: { productId: p.playstoreProductId.trim() } }
				: {})
		};

		return {
			plan: p.plan.trim() || 'personal',
			trialDays: Math.trunc(trialDays),
			default: {
				amount: Math.trunc(amount),
				currency: p.currency.trim(),
				interval: asInterval(p.interval)
			},
			regions,
			providerRefs,
			storeRefs,
			enabled: p.enabled
		};
	}

	async function savePricing() {
		const body = buildPricing();
		if (!body) return;
		savingPricing = true;
		try {
			const saved = await adminApi.setPricing(body);
			loadPricing(saved);
			toast.success('Pricing saved');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			savingPricing = false;
		}
	}

	function buildLimits(): LimitsConfig | null {
		const out = {} as Record<Tier, LimitsConfig['free']>;
		for (const t of TIERS) {
			const s = lim[t];
			const periodDays = Number(s.periodDays);
			const burstPerMinute = Number(s.burstPerMinute);
			if (!Number.isFinite(periodDays) || periodDays < 1) {
				toast.error(`Enter valid period days for the ${t} tier.`);
				return null;
			}
			if (!Number.isFinite(burstPerMinute) || burstPerMinute < 0) {
				toast.error(`Enter a valid burst limit for the ${t} tier.`);
				return null;
			}
			let tokenBudget: number | null = null;
			// A `type="number"` input binds as a number (or null when blank), so
			// coerce before the emptiness test — never assume a string.
			const tokenBudgetRaw = String(s.tokenBudget ?? '').trim();
			if (tokenBudgetRaw !== '') {
				const b = Number(tokenBudgetRaw);
				if (!Number.isFinite(b) || b < 0) {
					toast.error(`Enter a valid token budget for the ${t} tier.`);
					return null;
				}
				tokenBudget = Math.trunc(b);
			}
			out[t] = {
				tokenBudget,
				periodDays: Math.trunc(periodDays),
				burstPerMinute: Math.trunc(burstPerMinute)
			};
		}
		return { free: out.free, trial: out.trial, paid: out.paid, comp: out.comp };
	}

	async function saveLimits() {
		const body = buildLimits();
		if (!body) return;
		savingLimits = true;
		try {
			const saved = await adminApi.setLimits(body);
			loadLimits(saved);
			toast.success('Token limits saved');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			savingLimits = false;
		}
	}

	onMount(async () => {
		// Legacy bookmarks: /billing?user=<id> used to be the per-user lookup —
		// that view now lives on the user 360's billing tab.
		const preset = page.url.searchParams.get('user');
		if (preset) {
			await goto(`/users/${encodeURIComponent(preset)}?tab=billing`, { replaceState: true });
			return;
		}
		await load();
	});
</script>

<div class="space-y-6">
	<div class="flex items-start justify-end">
		<Button variant="outline" size="sm" disabled={loading} onclick={load}>Refresh</Button>
	</div>

	{#if loading}
		<p class="text-sm text-muted-foreground">Loading…</p>
	{:else}
		<!-- Pricing -->
		<section class="space-y-4 rounded-xl border bg-card p-5">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h2 class="font-medium">Pricing</h2>
					<p class="text-sm text-muted-foreground">
						The plan price the checkout charges. Amounts are in minor units (1000 = $10.00).
						Regional prices and provider references make regional pricing a data change later.
					</p>
				</div>
				<div class="flex items-center gap-2">
					<Switch id="billing-enabled" bind:checked={p.enabled} disabled={savingPricing} />
					<Label for="billing-enabled" class="text-sm">Paywall enabled</Label>
				</div>
			</div>

			<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<div class="space-y-1.5">
					<Label for="plan">Plan name</Label>
					<Input id="plan" bind:value={p.plan} disabled={savingPricing} />
				</div>
				<div class="space-y-1.5">
					<Label for="trial-days">Trial days</Label>
					<Input id="trial-days" type="number" bind:value={p.trialDays} disabled={savingPricing} />
				</div>
				<div class="space-y-1.5">
					<Label for="amount">Price (minor units)</Label>
					<Input id="amount" type="number" bind:value={p.amount} disabled={savingPricing} />
				</div>
				<div class="grid grid-cols-2 gap-2">
					<div class="space-y-1.5">
						<Label for="currency">Currency</Label>
						<Input id="currency" bind:value={p.currency} disabled={savingPricing} />
					</div>
					<div class="space-y-1.5">
						<Label>Interval</Label>
						<Select.Root type="single" bind:value={p.interval} disabled={savingPricing}>
							<Select.Trigger class="h-9 w-full">{p.interval}</Select.Trigger>
							<Select.Content>
								<Select.Item value="month" label="month" />
								<Select.Item value="year" label="year" />
							</Select.Content>
						</Select.Root>
					</div>
				</div>
			</div>

			<!-- Regional pricing -->
			<div class="space-y-2 border-t pt-4">
				<div class="flex items-center justify-between">
					<h3 class="text-sm font-medium">Regional pricing</h3>
					<Button
						variant="outline"
						size="sm"
						disabled={savingPricing}
						onclick={() =>
							(p.regions = [
								...p.regions,
								{ code: '', amount: '', currency: p.currency, interval: p.interval }
							])}
					>
						<Plus /> Add region
					</Button>
				</div>
				{#if p.regions.length === 0}
					<p class="text-xs text-muted-foreground">
						No regional overrides; everyone pays the default price.
					</p>
				{/if}
				{#each p.regions as r, i (i)}
					<div class="flex flex-wrap items-end gap-2">
						<div class="space-y-1">
							<Label class="text-xs">Region</Label>
							<Input
								class="h-9 w-24"
								placeholder="US"
								bind:value={r.code}
								disabled={savingPricing}
							/>
						</div>
						<div class="space-y-1">
							<Label class="text-xs">Amount</Label>
							<Input
								class="h-9 w-28"
								type="number"
								bind:value={r.amount}
								disabled={savingPricing}
							/>
						</div>
						<div class="space-y-1">
							<Label class="text-xs">Currency</Label>
							<Input class="h-9 w-24" bind:value={r.currency} disabled={savingPricing} />
						</div>
						<div class="space-y-1">
							<Label class="text-xs">Interval</Label>
							<Select.Root type="single" bind:value={r.interval} disabled={savingPricing}>
								<Select.Trigger class="h-9 w-24">{r.interval}</Select.Trigger>
								<Select.Content>
									<Select.Item value="month" label="month" />
									<Select.Item value="year" label="year" />
								</Select.Content>
							</Select.Root>
						</div>
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label="Remove region"
							disabled={savingPricing}
							onclick={() => (p.regions = p.regions.filter((_, j) => j !== i))}
						>
							<X />
						</Button>
					</div>
				{/each}
			</div>

			<!-- Provider references -->
			<div class="space-y-3 border-t pt-4">
				<h3 class="text-sm font-medium">Provider references</h3>
				<p class="text-xs text-muted-foreground">
					The product id the checkout actually uses. Left blank, each falls back to its env default;
					the reset button restores that default.
				</p>
				<div class="grid gap-4 sm:grid-cols-3">
					{#each productFields as f (f.id)}
						{@const envDefault = productDefaults[f.envKey]}
						{@const usingDefault = !p[f.key].trim()}
						<div class="space-y-1.5">
							<Label for={f.id}>{f.label}</Label>
							<div class="flex items-center gap-1.5">
								<Input
									id={f.id}
									class="flex-1"
									placeholder={envDefault ?? 'not set'}
									bind:value={p[f.key]}
									disabled={savingPricing}
								/>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label="Reset to env default"
									title={envDefault ? `Reset to env default (${envDefault})` : 'No env default set'}
									disabled={savingPricing || !envDefault || p[f.key] === envDefault}
									onclick={() => resetToEnv(f)}
								>
									<RotateCcw />
								</Button>
							</div>
							<p class="text-xs text-muted-foreground">
								{#if envDefault}
									Env default: <code>{envDefault}</code>{usingDefault ? ' (in use)' : ''}
								{:else}
									No env default
								{/if}
							</p>
						</div>
					{/each}
				</div>

				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<span class="text-xs font-medium text-muted-foreground">Dodo price ids by region</span>
						<Button
							variant="outline"
							size="sm"
							disabled={savingPricing}
							onclick={() => (p.dodoPriceIds = [...p.dodoPriceIds, { region: '', priceId: '' }])}
						>
							<Plus /> Add price id
						</Button>
					</div>
					{#each p.dodoPriceIds as pr, i (i)}
						<div class="flex flex-wrap items-end gap-2">
							<div class="space-y-1">
								<Label class="text-xs">Region</Label>
								<Input class="h-9 w-24" bind:value={pr.region} disabled={savingPricing} />
							</div>
							<div class="flex-1 space-y-1">
								<Label class="text-xs">Price id</Label>
								<Input class="h-9" bind:value={pr.priceId} disabled={savingPricing} />
							</div>
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label="Remove price id"
								disabled={savingPricing}
								onclick={() => (p.dodoPriceIds = p.dodoPriceIds.filter((_, j) => j !== i))}
							>
								<X />
							</Button>
						</div>
					{/each}
				</div>
			</div>

			<div class="flex items-center gap-3 pt-1">
				<Button onclick={savePricing} disabled={savingPricing}>
					{savingPricing ? 'Saving…' : 'Save pricing'}
				</Button>
				{#if p.updatedAt}
					<span class="text-xs text-muted-foreground">Updated {relTime(p.updatedAt)}</span>
				{/if}
			</div>
		</section>

		<!-- Token limits -->
		<section class="space-y-3 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Token limits</h2>
				<p class="text-sm text-muted-foreground">
					Per-tier rolling token budgets. Leave the budget blank for unlimited. Generous by design,
					never an upgrade paywall.
				</p>
			</div>
			<div class="overflow-x-auto">
				<Table.Root>
					<Table.Header>
						<Table.Row class="bg-muted/40">
							<Table.Head>Tier</Table.Head>
							<Table.Head>Token budget (blank = unlimited)</Table.Head>
							<Table.Head>Period (days)</Table.Head>
							<Table.Head>Burst / minute</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each TIERS as t (t)}
							<Table.Row>
								<Table.Cell class="font-medium capitalize">{t}</Table.Cell>
								<Table.Cell>
									<Input
										type="number"
										class="h-9 w-40"
										placeholder="unlimited"
										bind:value={lim[t].tokenBudget}
										disabled={savingLimits}
										aria-label={`Token budget for ${t}`}
									/>
								</Table.Cell>
								<Table.Cell>
									<Input
										type="number"
										class="h-9 w-28"
										bind:value={lim[t].periodDays}
										disabled={savingLimits}
										aria-label={`Period days for ${t}`}
									/>
								</Table.Cell>
								<Table.Cell>
									<Input
										type="number"
										class="h-9 w-28"
										bind:value={lim[t].burstPerMinute}
										disabled={savingLimits}
										aria-label={`Burst per minute for ${t}`}
									/>
								</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</div>
			<div class="flex items-center gap-3 pt-1">
				<Button onclick={saveLimits} disabled={savingLimits}>
					{savingLimits ? 'Saving…' : 'Save limits'}
				</Button>
				{#if limitsUpdatedAt}
					<span class="text-xs text-muted-foreground">Updated {relTime(limitsUpdatedAt)}</span>
				{/if}
			</div>
		</section>
	{/if}
</div>
