<script lang="ts">
	import { adminApi } from '$lib/admin-client';
	import { fmtDate } from '$lib/format';
	import type { Overview } from '$lib/types';
	import KpiCard from '$lib/components/kpi-card.svelte';
	import SignalList from '$lib/components/signal-list.svelte';
	import TimeSeries from '$lib/components/charts/time-series.svelte';
	import Donut from '$lib/components/charts/donut.svelte';
	import Funnel from '$lib/components/charts/funnel.svelte';
	import BarChart from '$lib/components/charts/bar-chart.svelte';

	const overview = adminApi.overview();

	/** The "needs attention" signal rows, derived from the loaded overview. */
	function signalsOf(data: Overview) {
		return [
			{
				label: 'Unverified emails',
				count: data.signals.unverifiedUsers,
				href: '/users?filter=unverified',
				severity: 'warning' as const
			},
			{
				label: 'Onboarding incomplete',
				count: data.signals.noProfileUsers,
				href: '/users?filter=onboarding',
				severity: 'warning' as const
			},
			{
				label: 'Inactive (30d+)',
				count: data.signals.inactiveUsers,
				href: '/users?filter=inactive',
				severity: 'info' as const
			},
			{
				label: 'Feeds erroring',
				count: data.signals.feedsErroring,
				href: '/feeds',
				severity: 'warning' as const
			},
			{
				label: 'Invites stuck (14d+)',
				count: data.signals.stuckInvites,
				href: '/data/invite',
				severity: 'info' as const
			},
			{
				label: 'Reminders overdue',
				count: data.signals.remindersOverdue,
				href: '/data/reminder',
				severity: 'warning' as const
			},
			{
				label: 'Duplicate billing',
				count: data.signals.duplicateBilling,
				href: '/billing/alerts',
				severity: 'warning' as const
			},
			{
				label: 'Deletion cancels stuck',
				count: data.signals.tombstonesStuck,
				href: '/billing/alerts',
				severity: 'warning' as const
			}
		];
	}
</script>

<div class="space-y-6">
	<h1 class="text-xl font-semibold">Overview</h1>

	{#await overview}
		<p class="text-sm text-muted-foreground">Loading metrics…</p>
	{:then data}
		{@const signalItems = signalsOf(data)}
		<p class="text-xs text-muted-foreground">Updated {fmtDate(data.generatedAt)}</p>

		<!-- KPIs -->
		<div class="grid grid-cols-2 gap-3 md:grid-cols-4">
			<KpiCard
				label="Total users"
				value={data.kpis.totalUsers}
				sub={`+${data.kpis.newUsers7d} this week`}
			/>
			<KpiCard label="Active (7d)" value={data.kpis.wau} sub={`${data.kpis.dau} today`} />
			<KpiCard
				label="Verified"
				value={`${data.kpis.verifiedPct}%`}
				sub={`${data.kpis.verifiedUsers} accounts`}
			/>
			<KpiCard label="New (30d)" value={data.kpis.newUsers30d} />
			<KpiCard label="Circles" value={data.kpis.totalCircles} />
			<KpiCard label="Feeds" value={data.kpis.totalFeeds} />
			<KpiCard label="Pursuits" value={data.kpis.totalPursuits} />
			<KpiCard label="Chat messages" value={data.kpis.totalChat} />
		</div>

		<!-- Billing KPIs (isSourceActive fold — matches what the paywall grants) -->
		<div class="grid grid-cols-2 gap-3 md:grid-cols-5">
			<KpiCard
				label="Web subs"
				value={data.billing.activeWeb}
				href="/billing/subscribers?source=dodo"
			/>
			<KpiCard
				label="Store subs"
				value={data.billing.activeStore}
				href="/billing/subscribers?source=rc"
			/>
			<KpiCard
				label="Comp grants"
				value={data.billing.activeComp}
				href="/billing/subscribers?source=comp"
			/>
			<KpiCard
				label="In grace"
				value={data.billing.inGrace}
				href="/billing/subscribers?status=grace"
			/>
			<KpiCard label="Duplicate billing" value={data.billing.duplicates} href="/billing/alerts" />
		</div>

		<!-- Trends -->
		<section class="rounded-xl bg-card p-4 ring-1 ring-border">
			<h2 class="mb-3 text-sm font-semibold">Trends · last 30 days</h2>
			<div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
				<TimeSeries data={data.series.signups} label="Signups" />
				<TimeSeries data={data.series.activeSessions} label="Active sessions" />
				<TimeSeries data={data.series.chatMessages} label="Chat messages" />
				<TimeSeries data={data.series.focusSessions} label="Focus sessions" />
			</div>
		</section>

		<!-- Funnel + signals -->
		<div class="grid gap-4 lg:grid-cols-2">
			<section class="rounded-xl bg-card p-4 ring-1 ring-border">
				<h2 class="mb-3 text-sm font-semibold">Engagement funnel</h2>
				<Funnel data={data.funnel} />
			</section>
			<SignalList items={signalItems} />
		</div>

		<!-- Distributions -->
		<section class="rounded-xl bg-card p-4 ring-1 ring-border">
			<h2 class="mb-4 text-sm font-semibold">Distributions</h2>
			<div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
				<Donut data={data.distributions.pursuitByStatus} label="Pursuits" />
				<Donut data={data.distributions.todoByStatus} label="Todos" />
				<Donut data={data.distributions.mediaByKind} label="Media" />
				<Donut data={data.distributions.inviteByStatus} label="Invites" />
				<div class="sm:col-span-2 lg:col-span-1">
					<BarChart data={data.distributions.circleMembership} label="Circles per member" />
				</div>
			</div>
		</section>
	{:catch e}
		<p class="text-sm text-destructive">
			{e instanceof Error ? e.message : 'Failed to load metrics.'}
		</p>
	{/await}
</div>
