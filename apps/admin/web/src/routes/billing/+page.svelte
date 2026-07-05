<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { Badge } from '@pendi/ui/badge';
	import { Textarea } from '@pendi/ui/textarea';
	import * as Table from '@pendi/ui/table';
	import { Plus, Trash2, X } from '@lucide/svelte';
	import {
		adminApi,
		AdminApiError,
		type AccessCode,
		type BillingConfig,
		type CreateCodeInput,
		type LimitsConfig,
		type UserBillingView
	} from '$lib/admin-client';
	import { fmtDate, relTime } from '$lib/format';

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

	// ── Access codes ──────────────────────────────────────────────────────────
	let codes = $state<AccessCode[]>([]);
	let issuing = $state(false);
	let form = $state({
		kind: 'free_forever',
		value: '',
		maxRedemptions: '',
		expiresAt: '',
		note: '',
		custom: ''
	});

	// ── Per-user support ────────────────────────────────────────────────────────
	let lookupId = $state('');
	let looking = $state(false);
	let userView = $state<UserBillingView | null>(null);
	let compKind = $state('free_forever');
	let compDays = $state('30');
	let noteText = $state('');
	let acting = $state(false);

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
		p.appstoreProductId = c.providerRefs?.appstore?.productId ?? '';
		p.playstoreProductId = c.providerRefs?.playstore?.productId ?? '';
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
			const [pricing, limits, codeList] = await Promise.all([
				adminApi.getPricing(),
				adminApi.getLimits(),
				adminApi.listCodes()
			]);
			loadPricing(pricing);
			loadLimits(limits);
			codes = codeList;
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			loading = false;
		}
	}

	function asInterval(v: string): Interval {
		return v === 'year' ? 'year' : 'month';
	}

	function buildPricing(): BillingConfig | null {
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
			...(dodo ? { dodo } : {}),
			...(p.appstoreProductId.trim()
				? { appstore: { productId: p.appstoreProductId.trim() } }
				: {}),
			...(p.playstoreProductId.trim()
				? { playstore: { productId: p.playstoreProductId.trim() } }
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
			if (s.tokenBudget.trim() !== '') {
				const b = Number(s.tokenBudget);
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

	async function issueCode() {
		const kind = form.kind as AccessCode['kind'];
		const body: CreateCodeInput = { kind };
		if (form.custom.trim()) body.code = form.custom.trim();
		if (kind === 'free_days' || kind === 'percent_off') {
			const v = Number(form.value);
			if (!Number.isFinite(v) || v <= 0) {
				toast.error(kind === 'free_days' ? 'Enter a number of days.' : 'Enter a percent (1-100).');
				return;
			}
			body.value = Math.trunc(v);
		}
		if (form.maxRedemptions.trim()) {
			const m = Number(form.maxRedemptions);
			if (!Number.isFinite(m) || m < 1) {
				toast.error('Max redemptions must be at least 1.');
				return;
			}
			body.maxRedemptions = Math.trunc(m);
		}
		if (form.expiresAt) body.expiresAt = new Date(form.expiresAt).toISOString();
		if (form.note.trim()) body.note = form.note.trim();

		issuing = true;
		try {
			const created = await adminApi.createCode(body);
			codes = [created, ...codes];
			form = {
				kind: 'free_forever',
				value: '',
				maxRedemptions: '',
				expiresAt: '',
				note: '',
				custom: ''
			};
			toast.success(`Issued ${created.code}`);
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			issuing = false;
		}
	}

	async function revokeCode(c: AccessCode) {
		if (!c.id) return;
		try {
			await adminApi.revokeCode(c.id);
			codes = codes.map((x) => (x.id === c.id ? { ...x, revoked: true } : x));
			toast.success(`Revoked ${c.code}`);
		} catch (e) {
			toast.error(errMsg(e));
		}
	}

	function codeStatus(c: AccessCode): string {
		if (c.revoked) return 'revoked';
		if (c.expiresAt && Date.parse(c.expiresAt) < Date.now()) return 'expired';
		if (c.maxRedemptions != null && c.redemptions >= c.maxRedemptions) return 'used up';
		return 'active';
	}

	function describeCode(c: AccessCode): string {
		if (c.kind === 'free_forever') return 'Free forever';
		if (c.kind === 'free_days') return `Free ${c.value ?? 0} days`;
		return `${c.value ?? 0}% off`;
	}

	async function lookup() {
		const id = lookupId.trim();
		if (!id) return;
		looking = true;
		try {
			userView = await adminApi.userBilling(id);
		} catch (e) {
			userView = null;
			toast.error(errMsg(e));
		} finally {
			looking = false;
		}
	}

	async function grantComp() {
		if (!userView) return;
		const body: { kind: string; days?: number; note?: string } = { kind: compKind };
		if (compKind === 'free_days') {
			const d = Number(compDays);
			if (!Number.isFinite(d) || d <= 0) {
				toast.error('Enter a number of days.');
				return;
			}
			body.days = Math.trunc(d);
		}
		acting = true;
		try {
			await adminApi.grantComp(userView.user.id, body);
			toast.success('Comp access granted');
			await lookup();
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	async function revokeComp() {
		if (!userView) return;
		acting = true;
		try {
			await adminApi.revokeComp(userView.user.id);
			toast.success('Comp access revoked');
			await lookup();
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	async function saveNote() {
		if (!userView || !noteText.trim()) return;
		acting = true;
		try {
			await adminApi.addBillingNote(userView.user.id, noteText.trim());
			noteText = '';
			toast.success('Note logged to the audit trail');
		} catch (e) {
			toast.error(errMsg(e));
		} finally {
			acting = false;
		}
	}

	onMount(async () => {
		await load();
		const preset = page.url.searchParams.get('user');
		if (preset) {
			lookupId = preset;
			await lookup();
		}
	});
</script>

<div class="space-y-6">
	<div class="flex items-start justify-between gap-3">
		<div>
			<h1 class="text-xl font-semibold">Billing</h1>
			<p class="text-sm text-muted-foreground">
				Pricing, per-tier token limits, access codes, and per-user support. The paywall gates only
				Pendi-hosted AI; BYOK and on-device stay free.
			</p>
		</div>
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
						<Label for="interval">Interval</Label>
						<select
							id="interval"
							class="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
							bind:value={p.interval}
							disabled={savingPricing}
						>
							<option value="month">month</option>
							<option value="year">year</option>
						</select>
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
						No regional overrides — everyone pays the default price.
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
							<select
								class="h-9 w-24 rounded-md border border-input bg-background px-2 text-sm"
								bind:value={r.interval}
								disabled={savingPricing}
							>
								<option value="month">month</option>
								<option value="year">year</option>
							</select>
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
				<div class="grid gap-4 sm:grid-cols-3">
					<div class="space-y-1.5">
						<Label for="dodo-product">Dodo product id</Label>
						<Input id="dodo-product" bind:value={p.dodoProductId} disabled={savingPricing} />
					</div>
					<div class="space-y-1.5">
						<Label for="appstore-product">App Store product id</Label>
						<Input
							id="appstore-product"
							bind:value={p.appstoreProductId}
							disabled={savingPricing}
						/>
					</div>
					<div class="space-y-1.5">
						<Label for="playstore-product">Play Store product id</Label>
						<Input
							id="playstore-product"
							bind:value={p.playstoreProductId}
							disabled={savingPricing}
						/>
					</div>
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

		<!-- Access codes -->
		<section class="space-y-4 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">Access codes</h2>
				<p class="text-sm text-muted-foreground">
					Reviewer and tester bypass. A code redeems into a comp entitlement — no card, no provider.
					Leave the code field blank to auto-generate one.
				</p>
			</div>

			<div class="flex flex-wrap items-end gap-2">
				<div class="space-y-1">
					<Label class="text-xs">Kind</Label>
					<select
						class="h-9 w-40 rounded-md border border-input bg-background px-2 text-sm"
						bind:value={form.kind}
						disabled={issuing}
						aria-label="Code kind"
					>
						<option value="free_forever">Free forever</option>
						<option value="free_days">Free days</option>
						<option value="percent_off">Percent off</option>
					</select>
				</div>
				{#if form.kind === 'free_days' || form.kind === 'percent_off'}
					<div class="space-y-1">
						<Label class="text-xs">{form.kind === 'free_days' ? 'Days' : 'Percent'}</Label>
						<Input class="h-9 w-24" type="number" bind:value={form.value} disabled={issuing} />
					</div>
				{/if}
				<div class="space-y-1">
					<Label class="text-xs">Max redemptions</Label>
					<Input
						class="h-9 w-32"
						type="number"
						placeholder="unlimited"
						bind:value={form.maxRedemptions}
						disabled={issuing}
					/>
				</div>
				<div class="space-y-1">
					<Label class="text-xs">Expires</Label>
					<Input class="h-9 w-40" type="date" bind:value={form.expiresAt} disabled={issuing} />
				</div>
				<div class="flex-1 space-y-1">
					<Label class="text-xs">Note</Label>
					<Input
						class="h-9"
						placeholder="e.g. App Store reviewer"
						bind:value={form.note}
						disabled={issuing}
					/>
				</div>
				<div class="space-y-1">
					<Label class="text-xs">Custom code (optional)</Label>
					<Input class="h-9 w-40" placeholder="auto" bind:value={form.custom} disabled={issuing} />
				</div>
				<Button onclick={issueCode} disabled={issuing}>
					<Plus />
					{issuing ? 'Issuing…' : 'Issue code'}
				</Button>
			</div>

			<div class="overflow-x-auto rounded-lg ring-1 ring-border">
				<Table.Root>
					<Table.Header>
						<Table.Row class="bg-muted/40">
							<Table.Head>Code</Table.Head>
							<Table.Head>Kind</Table.Head>
							<Table.Head class="text-right">Redemptions</Table.Head>
							<Table.Head>Expires</Table.Head>
							<Table.Head>Status</Table.Head>
							<Table.Head>Note</Table.Head>
							<Table.Head></Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each codes as c (c.id ?? c.code)}
							{@const status = codeStatus(c)}
							<Table.Row>
								<Table.Cell class="font-mono text-sm">{c.code}</Table.Cell>
								<Table.Cell>{describeCode(c)}</Table.Cell>
								<Table.Cell class="text-right tabular-nums">
									{c.redemptions}{c.maxRedemptions != null ? ` / ${c.maxRedemptions}` : ''}
								</Table.Cell>
								<Table.Cell class="text-xs text-muted-foreground">
									{c.expiresAt ? fmtDate(c.expiresAt) : 'never'}
								</Table.Cell>
								<Table.Cell>
									<Badge
										variant="secondary"
										class={status === 'active' ? '' : 'text-muted-foreground'}
									>
										{status}
									</Badge>
								</Table.Cell>
								<Table.Cell class="max-w-40 truncate text-xs text-muted-foreground">
									{c.note ?? ''}
								</Table.Cell>
								<Table.Cell class="text-right">
									{#if !c.revoked}
										<Button
											variant="ghost"
											size="icon-sm"
											aria-label="Revoke code"
											onclick={() => revokeCode(c)}
										>
											<Trash2 />
										</Button>
									{/if}
								</Table.Cell>
							</Table.Row>
						{/each}
						{#if codes.length === 0}
							<Table.Row>
								<Table.Cell colspan={7} class="py-6 text-center text-sm text-muted-foreground">
									No access codes issued yet.
								</Table.Cell>
							</Table.Row>
						{/if}
					</Table.Body>
				</Table.Root>
			</div>
		</section>

		<!-- Per-user support -->
		<section class="space-y-4 rounded-xl border bg-card p-5">
			<div>
				<h2 class="font-medium">User lookup</h2>
				<p class="text-sm text-muted-foreground">
					A support view of one account's subscription and AI usage. No message content — read-only
					entitlement data.
				</p>
			</div>

			<div class="flex flex-wrap items-end gap-2">
				<div class="flex-1 space-y-1">
					<Label class="text-xs">User id</Label>
					<Input
						placeholder="paste a user id"
						bind:value={lookupId}
						disabled={looking}
						onkeydown={(e) => e.key === 'Enter' && lookup()}
					/>
				</div>
				<Button onclick={lookup} disabled={looking || !lookupId.trim()}>
					{looking ? 'Looking…' : 'Look up'}
				</Button>
			</div>

			{#if userView}
				{@const v = userView}
				<div class="space-y-4 rounded-lg border bg-background p-4">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div class="min-w-0">
							<p class="font-medium">{v.user.name || v.user.email || v.user.id}</p>
							{#if v.user.email}<p class="text-sm text-muted-foreground">{v.user.email}</p>{/if}
							<a
								href={`/users/${encodeURIComponent(v.user.id)}`}
								class="font-mono text-xs text-muted-foreground hover:text-foreground"
							>
								{v.user.id}
							</a>
						</div>
						<div class="flex flex-wrap gap-1.5">
							<Badge variant="secondary" class="capitalize">{v.usage.tier}</Badge>
							{#if v.usage.status}<Badge variant="outline">{v.usage.status}</Badge>{/if}
							<Badge variant="secondary" class={v.usage.aiEntitled ? '' : 'text-muted-foreground'}>
								{v.usage.aiEntitled ? 'AI entitled' : 'AI off'}
							</Badge>
						</div>
					</div>

					<div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
						<div>
							<p class="text-xs text-muted-foreground">Tokens this period</p>
							<p class="text-lg font-semibold tabular-nums">
								{v.usage.tokensThisPeriod.toLocaleString()}<span
									class="text-sm text-muted-foreground"
									>{v.usage.tokenBudget != null
										? ` / ${v.usage.tokenBudget.toLocaleString()}`
										: ' / ∞'}</span
								>
							</p>
						</div>
						<div>
							<p class="text-xs text-muted-foreground">Tokens today</p>
							<p class="text-lg font-semibold tabular-nums">
								{v.usage.tokensToday.toLocaleString()}
							</p>
						</div>
						<div>
							<p class="text-xs text-muted-foreground">Window</p>
							<p class="text-sm">{v.usage.periodDays}d ({v.usage.sinceDay} → {v.usage.day})</p>
						</div>
						<div>
							<p class="text-xs text-muted-foreground">Burst / minute</p>
							<p class="text-sm tabular-nums">{v.usage.burstPerMinute}</p>
						</div>
					</div>

					{#if v.flags.trialConsumed || v.flags.abuse || v.flags.tombstoned}
						<div class="flex flex-wrap gap-1.5">
							{#if v.flags.trialConsumed}
								<Badge variant="secondary">trial consumed</Badge>
							{/if}
							{#if v.flags.abuse}
								<Badge variant="secondary" class="text-destructive">abuse flagged</Badge>
							{/if}
							{#if v.flags.tombstoned}
								<Badge variant="secondary" class="text-destructive">
									tombstoned{v.flags.tombstoneStatus ? ` (${v.flags.tombstoneStatus})` : ''}
								</Badge>
							{/if}
						</div>
					{/if}

					<!-- Support actions -->
					<div class="space-y-3 border-t pt-3">
						<p class="text-xs font-medium text-muted-foreground">Support actions</p>
						<div class="flex flex-wrap items-end gap-2">
							<div class="space-y-1">
								<Label class="text-xs">Comp grant</Label>
								<select
									class="h-9 w-36 rounded-md border border-input bg-background px-2 text-sm"
									bind:value={compKind}
									disabled={acting}
									aria-label="Comp kind"
								>
									<option value="free_forever">Free forever</option>
									<option value="free_days">Free days</option>
								</select>
							</div>
							{#if compKind === 'free_days'}
								<div class="space-y-1">
									<Label class="text-xs">Days</Label>
									<Input class="h-9 w-24" type="number" bind:value={compDays} disabled={acting} />
								</div>
							{/if}
							<Button variant="outline" size="sm" onclick={grantComp} disabled={acting}>
								Grant comp
							</Button>
							{#if v.subscription?.comp}
								<Button variant="outline" size="sm" onclick={revokeComp} disabled={acting}>
									Revoke comp
								</Button>
							{/if}
						</div>
						<div class="flex flex-wrap items-end gap-2">
							<div class="flex-1 space-y-1">
								<Label class="text-xs">Support note (audit only)</Label>
								<Textarea
									bind:value={noteText}
									rows={2}
									placeholder="e.g. refund issued in Dodo dashboard"
									disabled={acting}
								/>
							</div>
							<Button
								variant="outline"
								size="sm"
								onclick={saveNote}
								disabled={acting || !noteText.trim()}
							>
								Log note
							</Button>
						</div>
					</div>
				</div>
			{/if}
		</section>
	{/if}
</div>
