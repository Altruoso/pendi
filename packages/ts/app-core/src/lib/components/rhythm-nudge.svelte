<script lang="ts">
	import { onMount } from 'svelte';
	import type {
		ActivityType,
		Rhythm,
		RhythmCategory,
		RhythmSuggestion,
		TimeKind
	} from '@pendi/types';
	import { rankRhythms } from '@pendi/engine';
	import { Sparkles, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { prefs } from '$lib/prefs.svelte.js';

	// One quiet line on Today when something they like coming back to has gone
	// quiet — the same staleness ranking the engine uses, here without weather
	// (the Goals "Suggest" button has the weather-aware version). On by default
	// (prefs.rhythmNudge), snoozable per-rhythm per-day, silent otherwise. Never
	// more than one at a time; people with their own plans turn it off in one tap.
	let {
		onPlan
	}: {
		onPlan: (p: { title: string; kind: TimeKind; activityType: ActivityType }) => void;
	} = $props();

	let rhythms = $state<Rhythm[]>([]);
	let snoozed = $state<Record<string, boolean>>({});

	const SNOOZE_KEY = 'pendi_rhythm_nudge_snooze';
	const today = (): string => new Date().toISOString().slice(0, 10);

	const EVENT_PREFILL: Record<RhythmCategory, { kind: TimeKind; act: ActivityType }> = {
		chore: { kind: 'personal', act: 'other' },
		hobby: { kind: 'personal', act: 'leisure' },
		play: { kind: 'personal', act: 'leisure' },
		movement: { kind: 'movement', act: 'movement' },
		outdoor: { kind: 'movement', act: 'movement' },
		social: { kind: 'connection', act: 'leisure' },
		selfcare: { kind: 'rest', act: 'rest' },
		other: { kind: 'personal', act: 'leisure' }
	};

	onMount(async () => {
		if (!prefs.current.rhythmNudge) return;
		try {
			const raw = localStorage.getItem(SNOOZE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw) as { date: string; ids: string[] };
				if (parsed.date === today()) {
					snoozed = Object.fromEntries(parsed.ids.map((id) => [id, true]));
				}
			}
		} catch {
			/* a broken snooze record just means the nudge may show */
		}
		try {
			rhythms = await api.getRhythms();
		} catch {
			/* no rhythms → no nudge */
		}
	});

	const candidate = $derived.by((): RhythmSuggestion | null => {
		if (!prefs.current.rhythmNudge) return null;
		const ranked = rankRhythms(rhythms, today(), {});
		return ranked.find((s) => s.rhythmId != null && !snoozed[s.rhythmId]) ?? null;
	});

	function snooze(s: RhythmSuggestion) {
		if (!s.rhythmId) return;
		snoozed = { ...snoozed, [s.rhythmId]: true };
		try {
			localStorage.setItem(
				SNOOZE_KEY,
				JSON.stringify({ date: today(), ids: Object.keys(snoozed) })
			);
		} catch {
			/* session-only snooze is fine */
		}
	}

	function plan(s: RhythmSuggestion) {
		const pf = EVENT_PREFILL[s.category];
		onPlan({ title: s.label, kind: pf.kind, activityType: pf.act });
	}
</script>

{#if candidate}
	<div class="mb-3 flex items-center gap-2.5 rounded-xl border border-dashed px-3 py-2">
		<Sparkles class="size-4 shrink-0 text-primary" />
		<p class="min-w-0 flex-1 truncate text-sm text-muted-foreground">{candidate.reason}</p>
		<button
			type="button"
			class="shrink-0 text-xs font-medium text-primary hover:underline"
			onclick={() => plan(candidate)}
		>
			Plan it?
		</button>
		<button
			type="button"
			class="shrink-0 text-muted-foreground hover:text-foreground"
			aria-label="Not today"
			onclick={() => snooze(candidate)}
		>
			<X class="size-3.5" />
		</button>
	</div>
{/if}
