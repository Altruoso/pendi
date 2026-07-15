<script lang="ts">
	// The reverse-observability view: an ambient signal (system + metric + optional
	// ref) resolved to a per-day series and drawn as a compact read-only mini, so a
	// pursuit card / rhythm row / chat header shows "how this has been going" with
	// zero setup. This is the same signal the Tracker widget derives — just embedded
	// back where the activity lives. Server-only signals (messages, on device) fold
	// to an empty series; the mini quietly shows an empty track, never an error.
	import type { TrackerSystem } from '@pendi/types';
	import { TrackerMini } from '@pendi/widgets';
	import { api } from '$lib/api.js';

	let {
		system,
		metric,
		signalRef,
		colorKey,
		unit,
		windowDays = 30,
		variant = 'sparkline',
		refreshKey = 0
	}: {
		system: TrackerSystem;
		metric: string;
		/** The specific entity the signal is about (pursuit/rhythm/… id). */
		signalRef?: string;
		colorKey?: string;
		unit?: string;
		windowDays?: number;
		variant?: 'sparkline' | 'streak';
		/** Bump to force a refetch after a capture (a rhythm tick, an episode). */
		refreshKey?: number;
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

	let counts = $state<Record<string, number>>({});
	let loading = $state(true);

	$effect(() => {
		refreshKey; // reactive dep: bumping it refetches after a capture
		const end = localToday();
		const from = shiftDay(end, -(windowDays - 1));
		// getTimezoneOffset() is the server's bucketing convention (minutes).
		const tz = new Date().getTimezoneOffset();
		let cancelled = false;
		loading = true;
		void api
			.getSignalSeries({ system, metric, ref: signalRef, from, to: end, tz })
			.then((series) => {
				if (!cancelled) counts = series;
			})
			.catch(() => {
				if (!cancelled) counts = {};
			})
			.finally(() => {
				if (!cancelled) loading = false;
			});
		return () => {
			cancelled = true;
		};
	});
</script>

<TrackerMini {counts} {colorKey} {unit} {windowDays} {variant} {loading} />
