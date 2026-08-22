<script lang="ts">
	// An ambient signal (system + metric + optional ref) resolved to a per-day
	// series and drawn as a compact read-only mini, so a pursuit card or rhythm row
	// shows "how this has been going" with zero setup — the same signal the Tracker
	// widget derives, embedded back where the activity lives. A server-only signal
	// on device folds to an empty series and draws an empty track, never an error.
	import type { TrackerSystem } from '@pendi/types';
	import { TrackerMini } from '@pendi/widgets';
	import { trackerState } from '$lib/tracker-state.svelte.js';

	let {
		system,
		metric,
		signalRef,
		colorKey,
		unit,
		windowDays = 30,
		variant = 'sparkline'
	}: {
		system: TrackerSystem;
		metric: string;
		/** The specific entity the signal is about (pursuit/rhythm/… id). */
		signalRef?: string;
		colorKey?: string;
		unit?: string;
		windowDays?: number;
		variant?: 'sparkline' | 'streak';
	} = $props();

	const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
	// LOCAL calendar day (never toISOString — that's UTC and rolls a day early),
	// matching the tracker widget + capture-table day convention.
	function localToday(): string {
		const d = new Date();
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
	}
	function shiftDay(iso: string, n: number): string {
		const [y, m, d] = iso.split('-').map(Number);
		const dt = new Date(y, m - 1, d + n);
		return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
	}

	// The shared signal-keyed store cache dedups across every mini and widget on
	// this signal, and refreshes the moment a capture calls `invalidateSignal`.
	// `undefined` is still loading.
	const end = $derived(localToday());
	const from = $derived(shiftDay(end, -(windowDays - 1)));
	const series = $derived(trackerState.signalSeries(system, metric, signalRef, from, end));
	const counts = $derived(series ?? {});
	const loading = $derived(series === undefined);
</script>

<TrackerMini {counts} {colorKey} {unit} {windowDays} {variant} {loading} />
