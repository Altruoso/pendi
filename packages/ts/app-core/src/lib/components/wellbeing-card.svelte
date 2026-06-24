<script lang="ts">
	import type { GeneratedDayPlan, OnboardingProfile, QuotaReport } from '@pendi/types';
	import { quotaReportFor } from '@pendi/engine';
	import SectionHeader from '@pendi/ui/section-header';
	import { HeartPulse, ChevronRight } from '@lucide/svelte';
	import { resolve } from '$app/paths';

	// A compact, glanceable wellbeing cell — how today sits with the user's needs,
	// read from the plan's QuotaReport (computed from balance when not carried).
	// Observation, never a verdict: under-states are framed gently/relief, never
	// red; leisure/movement are a lens (not surfaced here as deficits). The full
	// donut + history live one tap away in Life ▸ Reflect.
	let { plan, profile }: { plan: GeneratedDayPlan; profile: OnboardingProfile } = $props();

	const quota = $derived.by((): QuotaReport | undefined => {
		if (plan.quota) return plan.quota;
		if (!plan.balance) return undefined;
		try {
			return quotaReportFor(profile, plan.balance, plan.blocks ?? []);
		} catch {
			return undefined;
		}
	});

	const lines = $derived.by((): { dot: string; label: string }[] => {
		const q = quota;
		if (!q) return [];
		const out: { dot: string; label: string }[] = [];
		out.push({
			dot: 'var(--kind-rest)',
			label: q.sleep.state === 'under' ? 'Sleep runs a little short' : 'Sleep on track'
		});
		out.push({
			dot: 'var(--kind-personal)',
			label:
				q.youTime.state === 'under'
					? 'Your own time is thin today'
					: q.youTime.state === 'high'
						? 'Plenty of time that’s yours'
						: 'You-time in a good place'
		});
		if (profile.quotas?.socialMin !== 0) {
			out.push({
				dot: 'var(--kind-connection)',
				label:
					q.social.state === 'under'
						? 'A quiet day for connection'
						: q.social.state === 'high'
							? 'A full, social day'
							: 'Connection in a good place'
			});
		}
		return out;
	});
</script>

<div class="flex h-full flex-col rounded-xl border p-3">
	<SectionHeader
		icon={HeartPulse}
		title="Wellbeing"
		subtitle="How today sits with your needs."
		level={3}
	/>
	{#if lines.length}
		<ul class="mt-2.5 flex-1 space-y-1.5">
			{#each lines as l (l.dot)}
				<li class="flex items-center gap-2 text-sm text-muted-foreground">
					<span class="size-2 shrink-0 rounded-full" style="background:{l.dot}"></span>
					{l.label}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="mt-2.5 flex-1 text-sm text-muted-foreground">
			Your cycle picture appears once the day is planned.
		</p>
	{/if}
	<a
		href={resolve('/goals?tab=reflect')}
		class="mt-2.5 flex items-center gap-1 text-xs font-medium text-primary hover:underline"
	>
		See your cycle <ChevronRight class="size-3.5" />
	</a>
</div>
