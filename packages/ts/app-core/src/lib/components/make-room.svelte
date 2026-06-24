<script lang="ts">
	import { onMount } from 'svelte';
	import type {
		ActivityType,
		GeneratedDayPlan,
		OnboardingProfile,
		Rhythm,
		TimeKind
	} from '@pendi/types';
	import { composeFulfillment, type FulfillmentRow } from '@pendi/engine';
	import SectionHeader from '@pendi/ui/section-header';
	import { Sparkles, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { prefs } from '$lib/prefs.svelte.js';

	// "Round out your day" — the keyless fulfillment recommender on the home.
	// Surfaces what the scheduler already placed (keep rows) and the next unmet
	// needs (reach rows); tapping a reach row opens the manual event editor with a
	// real when/where. Per-row snooze (date-scoped localStorage) feeds the engine's
	// suppression set; self-suppresses entirely on a full, rounded day. Absorbs the
	// old single rhythm nudge — honors the same rhythmNudge opt-out.
	let {
		plan,
		profile,
		date,
		onPlan,
		onDismissBlock
	}: {
		plan: GeneratedDayPlan;
		profile: OnboardingProfile;
		date: string;
		onPlan: (p: { title: string; kind: TimeKind; activityType: ActivityType }) => void;
		onDismissBlock: (uid: string) => void;
	} = $props();

	let rhythms = $state<Rhythm[]>([]);
	let snoozed = $state<Record<string, boolean>>({});
	const SNOOZE_KEY = 'pendi_make_room_snooze';

	onMount(async () => {
		try {
			const raw = localStorage.getItem(SNOOZE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw) as { date: string; ids: string[] };
				if (parsed.date === date) snoozed = Object.fromEntries(parsed.ids.map((id) => [id, true]));
			}
		} catch {
			/* a broken snooze record just means a row may show */
		}
		// Rhythm reach rows ride the same opt-out the single nudge used.
		if (!prefs.current.rhythmNudge) return;
		try {
			rhythms = await api.getRhythms();
		} catch {
			/* no rhythms → no rhythm rows */
		}
	});

	const rows = $derived.by((): FulfillmentRow[] => {
		try {
			return composeFulfillment({
				plan,
				profile,
				date,
				rhythms: prefs.current.rhythmNudge ? rhythms : [],
				suppressed: Object.keys(snoozed),
				weather: plan.weather
			});
		} catch {
			return [];
		}
	});

	function snooze(id: string) {
		snoozed = { ...snoozed, [id]: true };
		try {
			localStorage.setItem(SNOOZE_KEY, JSON.stringify({ date, ids: Object.keys(snoozed) }));
		} catch {
			/* session-only snooze is fine */
		}
	}
	function planReach(r: FulfillmentRow) {
		if (r.prefill) onPlan(r.prefill);
		snooze(r.id);
	}
	function dismissKeep(r: FulfillmentRow) {
		if (r.blockUid) onDismissBlock(r.blockUid);
		snooze(r.id);
	}
</script>

{#if rows.length}
	<div class="mb-3 space-y-2.5 rounded-xl border p-3">
		<SectionHeader
			icon={Sparkles}
			title="Make room"
			subtitle="A few ways to round out today — keep, plan, or skip."
			level={3}
		/>
		<ul class="space-y-1.5">
			{#each rows as r (r.id)}
				<li class="flex items-center gap-2.5 rounded-lg border border-dashed px-3 py-2">
					<span class="min-w-0 flex-1 text-sm text-muted-foreground">{r.reason}</span>
					{#if r.kind === 'keep'}
						<button
							type="button"
							class="shrink-0 text-xs font-medium text-primary hover:underline"
							onclick={() => snooze(r.id)}
						>
							Keep
						</button>
						<button
							type="button"
							class="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
							aria-label="Take it off today"
							onclick={() => dismissKeep(r)}
						>
							<X class="size-3.5" />
						</button>
					{:else}
						<button
							type="button"
							class="shrink-0 text-xs font-medium text-primary hover:underline"
							onclick={() => planReach(r)}
						>
							Plan it
						</button>
						<button
							type="button"
							class="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
							aria-label="Not today"
							onclick={() => snooze(r.id)}
						>
							<X class="size-3.5" />
						</button>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}
