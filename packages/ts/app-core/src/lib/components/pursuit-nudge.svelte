<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import type { Pursuit } from '@pendi/types';
	import {
		goalDistanceOf,
		inCompletionCooldown,
		pursuitRemainingMin,
		PURSUIT_TUNING
	} from '@pendi/engine';
	import { Flag, X } from '@lucide/svelte';
	import { api } from '$lib/api.js';

	// One quiet line under the plate when EXACTLY one pursuit sits in the home
	// stretch — the goal gradient is already pulling (Kivetz 2006); this just
	// points at the door. Snoozable per pursuit; silent during the
	// post-completion cooldown and whenever the picture is busier than one.
	let pursuits = $state<Pursuit[]>([]);
	let snoozed = $state<Record<string, boolean>>({});

	const SNOOZE_KEY = 'pendi_pursuit_nudge_snooze';
	const today = (): string => new Date().toISOString().slice(0, 10);

	onMount(async () => {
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
			pursuits = await api.getPursuits();
		} catch {
			/* no pursuits → no nudge */
		}
	});

	const candidate = $derived.by(() => {
		if (inCompletionCooldown(pursuits, today())) return null;
		const near = pursuits.filter((p) => {
			if (p.status !== 'active' || snoozed[p.id]) return false;
			const d = goalDistanceOf(p);
			return d != null && d <= PURSUIT_TUNING.pushMaxDistance;
		});
		return near.length === 1 ? near[0] : null;
	});

	const remainingLabel = (p: Pursuit): string => {
		const min = pursuitRemainingMin(p);
		if (min == null) return 'the ending';
		const h = Math.round(min / 30) / 2;
		return h >= 1 ? `~${h} h` : `~${min} min`;
	};

	function snooze(p: Pursuit) {
		snoozed = { ...snoozed, [p.id]: true };
		try {
			localStorage.setItem(
				SNOOZE_KEY,
				JSON.stringify({ date: today(), ids: Object.keys(snoozed) })
			);
		} catch {
			/* session-only snooze is fine */
		}
	}
</script>

{#if candidate}
	<div class="mb-3 flex items-center gap-2.5 rounded-xl border border-dashed px-3 py-2">
		<Flag class="size-4 shrink-0 text-primary" />
		<p class="min-w-0 flex-1 truncate text-sm text-muted-foreground">
			<span class="font-medium text-foreground">{candidate.title}</span> is close — {remainingLabel(
				candidate
			)} to go.
		</p>
		<a
			href={resolve('/goals?tab=pursuits')}
			class="shrink-0 text-xs font-medium text-primary hover:underline"
		>
			Plan a finish push?
		</a>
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
