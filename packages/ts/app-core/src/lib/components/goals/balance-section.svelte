<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import type { BalanceDay, OnboardingProfile, QuotaReport } from '@pendi/types';
	import { obligatedCeilingFor, sleepNeedMin, socialTargetFor, QUOTA_TUNING } from '@pendi/engine';
	import CycleBandChart from '@pendi/ui/cycle-band-chart';
	import SleepStagesChart from '@pendi/ui/sleep-stages-chart';
	import NeedsBars, { type NeedRow } from '@pendi/ui/needs-bars';
	import CycleDonut from '@pendi/ui/cycle-donut';
	import CadenceDots from '@pendi/ui/cadence-dots';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import * as Popover from '@pendi/ui/popover';
	import { ChevronLeft, ChevronRight, PenLine, Sparkles, SlidersHorizontal } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { health } from '$lib/health.svelte.js';
	import QuotasForm from './quotas-form.svelte';
	import QuotaDayDialog, { type QuotaMetric } from './quota-day-dialog.svelte';

	// A cycle up close (donut + readings + a reflection), then the last ~two
	// weeks as charts. Two principles run through everything here:
	// 1. Reality over allotment — where the device measured something (sleep),
	//    the measured number speaks, not the plan.
	// 2. The user's definitions are canonical — their targets widen the bands,
	//    their schedule defines what a "free day" is (never the calendar), and
	//    social is its own category, never folded into you-time.
	let {
		profile,
		onProfileSaved
	}: {
		profile: OnboardingProfile;
		onProfileSaved: (p: OnboardingProfile) => void;
	} = $props();

	let history = $state<BalanceDay[] | null>(null);
	let quotasOpen = $state(false);

	const today = new Date().toISOString().slice(0, 10);
	const addDays = (iso: string, n: number): string =>
		new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

	onMount(async () => {
		try {
			// A fortnight back and a week ahead: past cycles carry overrides
			// (what actually happened); future ones are the plan as it stands.
			history = await api.getBalanceHistory(addDays(today, -13), addDays(today, 7));
		} catch {
			history = [];
		}
	});

	const sleepTarget = $derived(profile.quotas?.sleepMin ?? sleepNeedMin(profile.age));
	const youTimeTarget = $derived(profile.quotas?.youTimeMin ?? QUOTA_TUNING.youTimeDefaultMin);
	const socialTarget = $derived(socialTargetFor(profile));
	// The user's ceiling when set; otherwise the suggested one the engine
	// derives from the day's own arithmetic (waking − you-time − upkeep).
	const obligatedCeiling = $derived(obligatedCeilingFor(profile));

	/** "yours" = the user set it (canonical); "suggested" = research default. */
	const source = (set: boolean): string => (set ? 'yours' : 'suggested');

	/** Device-measured sleep for a date, when the phone has synced it. */
	const sleptFor = (date: string): number | null =>
		health.snapshot?.nights.find((n) => n.date === date)?.asleepMin ?? null;

	// ── The cycle up close — today by default, the donut walks back too ─────
	let viewIdx = $state<number | null>(null);
	const selected = $derived.by(() => {
		if (!history?.length) return null;
		const todayIdx = history.findIndex((d) => d.date === today);
		const fallback = todayIdx >= 0 ? todayIdx : history.length - 1;
		const idx = Math.max(0, Math.min(viewIdx ?? fallback, history.length - 1));
		return { ...history[idx], idx };
	});
	const isViewingToday = $derived(selected?.date === today);
	const isViewingFuture = $derived(selected != null && selected.date > today);
	const viewQuota = $derived<QuotaReport | null>(selected?.quota ?? null);

	// Reality over allotment: measured sleep replaces the planned figure, and
	// the minutes it freed (or ate) flow into the unplanned/you-time share.
	const viewSleep = $derived.by(() => {
		if (!selected) return null;
		const planned = selected.balance.sleepMin;
		const actual = sleptFor(selected.date);
		return { planned, actual, effective: actual ?? planned };
	});

	// What the user explicitly logged for this cycle (reality over allotment —
	// the same standing measured sleep has). Which one we INVITE depends on
	// the social-battery modifier; both are honored from anyone.
	const viewActuals = $derived(selected?.actuals ?? null);
	const logInvite = $derived(
		profile.personality === 'introvert'
			? ('social' as const)
			: profile.personality === 'extrovert'
				? ('youTime' as const)
				: null
	);

	const donutSegments = $derived.by(() => {
		if (!selected || !viewSleep) return [];
		const sleep = viewSleep.effective;
		const obligated = selected.balance.obligatedMin;
		const socialPlanned = viewQuota?.social.plannedMin ?? selected.balance.connectionMin ?? 0;
		const social = viewActuals?.socialMin ?? socialPlanned;
		const youTimePlanned =
			viewQuota?.youTime.plannedMin ??
			Math.max(0, selected.balance.freeMin + selected.balance.personalMin - socialPlanned);
		// Sleeping less than planned hands the difference back to the waking
		// day as unplanned time (and oversleeping borrows from it); a logged
		// social delta flows the same way — unless you-time was itself logged,
		// in which case reality pins it outright.
		const youTime =
			viewActuals?.youTimeMin ??
			Math.max(0, youTimePlanned + (viewSleep.planned - sleep) + (socialPlanned - social));
		const upkeep = Math.max(0, 1440 - sleep - obligated - youTime - social);
		return [
			{ label: 'Sleep', minutes: sleep, color: 'var(--kind-rest)' },
			{ label: 'Obligations', minutes: obligated, color: 'var(--kind-work)' },
			{ label: 'You time', minutes: youTime, color: 'var(--kind-personal)' },
			{ label: 'Social', minutes: social, color: 'var(--kind-connection)' },
			{ label: 'Meals & easing', minutes: upkeep, color: 'var(--kind-meal)' }
		];
	});

	// The shape the targets describe, wrapped around the day's REAL
	// obligations (they're externally fixed; the ideal redistributes the
	// rest): sleep/social/you-time at target, upkeep at the engine's anchors,
	// leftovers flowing to you-time. Rendered as the dashed inner ring.
	const idealSegments = $derived.by(() => {
		if (!selected) return [];
		const obligated = Math.min(selected.balance.obligatedMin, obligatedCeiling);
		const upkeep = QUOTA_TUNING.maintenanceMin;
		const youTime = Math.max(
			0,
			Math.max(youTimeTarget, 1440 - sleepTarget - obligated - socialTarget - upkeep)
		);
		return [
			{ label: 'Sleep', minutes: sleepTarget, color: 'var(--kind-rest)' },
			{ label: 'Obligations', minutes: obligated, color: 'var(--kind-work)' },
			{ label: 'You time', minutes: youTime, color: 'var(--kind-personal)' },
			{ label: 'Social', minutes: socialTarget, color: 'var(--kind-connection)' },
			{ label: 'Meals & easing', minutes: upkeep, color: 'var(--kind-meal)' }
		];
	});

	const dayFmt = new Intl.DateTimeFormat(
		typeof navigator !== 'undefined' ? navigator.language : 'en-US',
		{ month: 'short', day: 'numeric', timeZone: 'UTC' }
	);
	const weekdayFmt = new Intl.DateTimeFormat(
		typeof navigator !== 'undefined' ? navigator.language : 'en-US',
		{ weekday: 'short', timeZone: 'UTC' }
	);
	const centerTitle = $derived(
		!selected
			? ''
			: isViewingToday
				? 'Today'
				: weekdayFmt.format(new Date(`${selected.date}T00:00:00Z`))
	);
	const centerSub = $derived(selected ? dayFmt.format(new Date(`${selected.date}T00:00:00Z`)) : '');

	// One warm sentence per viewed cycle — AI when the server has a key,
	// the engine's state line otherwise. Cached per date for the session.
	let reflections = $state<Record<string, { text: string; aiAvailable: boolean }>>({});
	$effect(() => {
		const date = selected?.date;
		if (!date || reflections[date] !== undefined) return;
		void api
			.getBalanceReflection(date, today)
			.then((r) => (reflections[date] = { text: r.text, aiAvailable: r.aiAvailable }))
			.catch(() => (reflections[date] = { text: '', aiAvailable: false }));
	});
	const reflection = $derived(selected ? reflections[selected.date] : undefined);

	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h === Math.floor(h) ? `${h}h` : `${Math.floor(h)}½h`;
	};

	// Readings, suggest-tone — never red, never a verdict. Sleep speaks from
	// the device where measured; the others from the plan.
	type Line = {
		label: string;
		color: string;
		amount: string;
		note: string | null;
		src: string | null;
	};
	const sleepLine = $derived.by((): Line | null => {
		if (!viewQuota || !viewSleep) return null;
		const target = viewQuota.sleep.targetMin;
		if (viewSleep.actual != null) {
			const under = viewSleep.actual < target - 30;
			return {
				label: 'Sleep',
				color: 'var(--kind-rest)',
				amount: `slept ${hoursish(viewSleep.actual)} of ${hoursish(target)}`,
				note: under
					? isViewingToday
						? 'short last night — tonight can give it back'
						: 'ran short that night'
					: 'rested',
				src: source(profile.quotas?.sleepMin != null)
			};
		}
		return {
			label: 'Sleep',
			color: 'var(--kind-rest)',
			amount: `${hoursish(viewSleep.planned)} planned of ${hoursish(target)}`,
			note:
				viewQuota.sleep.state === 'under'
					? isViewingFuture
						? 'the plan would run short — there is still time to soften it'
						: 'the plan runs short of the target'
					: null,
			src: source(profile.quotas?.sleepMin != null)
		};
	});
	const youTimeLine = $derived.by((): Line | null => {
		if (!viewQuota) return null;
		const q = viewQuota.youTime;
		const actual = viewActuals?.youTimeMin ?? null;
		if (actual != null) {
			// Reality over allotment — and for an extrovert this is the
			// deliberate act, so the words honor the carving, never audit it.
			const state = actual < youBand.min ? 'under' : actual > youBand.max ? 'high' : 'ok';
			const extro = profile.personality === 'extrovert';
			return {
				label: 'You time',
				color: 'var(--kind-personal)',
				amount: `${hoursish(actual)} actually · target ${hoursish(q.targetMin)}`,
				note:
					state === 'under'
						? extro
							? 'thin on your own time — carving it is the deliberate act'
							: 'ran squeezed — logged, not judged'
						: state === 'high'
							? 'plenty — spend some on something alive'
							: extro
								? 'time truly yours, carved on purpose — that counts double'
								: 'in a good place',
				src: 'logged'
			};
		}
		return {
			label: 'You time',
			color: 'var(--kind-personal)',
			amount: `${hoursish(q.plannedMin)} · target ${hoursish(q.targetMin)}`,
			note:
				q.state === 'under'
					? 'squeezed — guard a gap if you can'
					: q.state === 'high'
						? 'plenty — spend some on something alive'
						: 'in a good place',
			src: source(profile.quotas?.youTimeMin != null)
		};
	});
	const socialLine = $derived.by((): Line | null => {
		if (!viewQuota) return null;
		const q = viewQuota.social;
		const zeroByChoice = profile.quotas?.socialMin === 0;
		const actual = viewActuals?.socialMin ?? null;
		if (actual != null) {
			// For an introvert these are hours deliberately spent — the note
			// acknowledges the effort; thin connection is never a debt.
			const state = actual < socialBand.min ? 'under' : actual > socialBand.max ? 'high' : 'ok';
			const intro = profile.personality === 'introvert';
			return {
				label: 'Social',
				color: 'var(--kind-connection)',
				amount: `${hoursish(actual)} actually · target ${hoursish(q.targetMin)}`,
				note: zeroByChoice
					? null
					: state === 'under'
						? intro
							? 'a quiet one — logged, not judged'
							: 'connection ran thin — even a short call counts'
						: state === 'high'
							? intro
								? 'a big social spend — guard some quiet to recharge'
								: 'a full social day — keep a little quiet for yourself'
							: intro
								? 'real connection, deliberately spent — that counts double'
								: 'a good thread of connection',
				src: 'logged'
			};
		}
		return {
			label: 'Social',
			color: 'var(--kind-connection)',
			amount: `${hoursish(q.plannedMin)} · target ${hoursish(q.targetMin)}`,
			note: zeroByChoice
				? null
				: q.state === 'under'
					? 'connection runs thin — even a short call counts'
					: q.state === 'high'
						? 'a full social day — keep a little quiet for yourself'
						: 'a good thread of connection',
			src: source(profile.quotas?.socialMin != null)
		};
	});
	const obligatedLine = $derived.by((): Line | null => {
		if (!viewQuota?.obligated) return null;
		const q = viewQuota.obligated;
		if (!q.loaded) {
			return {
				label: 'Obligations',
				color: 'var(--kind-work)',
				amount: 'a free day',
				note: 'by your own schedule — the ceiling has nothing to say',
				src: null
			};
		}
		return {
			label: 'Obligations',
			color: 'var(--kind-work)',
			amount: `${hoursish(q.plannedMin)} · ceiling ${hoursish(q.maxMin)}`,
			note:
				q.state === 'over' ? 'past the ceiling — an honest day, not a failing one' : 'fits the day',
			src: source(profile.quotas?.obligatedMaxMin != null)
		};
	});
	// The leisure LENS — restorative-character minutes across all budgets
	// (a leisure work meetup counts). A lens, never a quota: leisure is a
	// need and a luxury at once, so a thin reading on a loaded day stays
	// gentle, and a high one is an observation, not a verdict.
	const leisureLine = $derived.by((): Line | null => {
		const q = viewQuota?.leisure;
		if (!q) return null;
		return {
			label: 'Leisure',
			color: 'var(--leisure)',
			amount: `${hoursish(q.plannedMin)} across the day`,
			note:
				q.state === 'none'
					? viewQuota?.obligated?.loaded
						? 'none in the plan — heavy days happen; even twenty minutes counts'
						: 'none in the plan — worth a small something'
					: q.state === 'thin'
						? 'a thin slice — guard it'
						: q.state === 'high'
							? 'a generous share — lovely if it leaves room for the rest'
							: 'a healthy thread of play',
			src: null
		};
	});
	// Movement & mind lines — both muscles get their reps. Movement speaks
	// from the device where measured.
	const movementLine = $derived.by((): Line | null => {
		const q = viewQuota?.movement;
		if (!q || !selected) return null;
		const actual = !isViewingFuture ? workedOutFor(selected.date) : null;
		const v = actual ?? q.plannedMin;
		const state = v === 0 ? 'none' : v < q.floorMin ? 'thin' : v > q.ceilMin ? 'high' : 'ok';
		return {
			label: 'Movement',
			color: 'var(--kind-movement)',
			amount:
				actual != null
					? `${hoursish(actual)} measured · band ${hoursish(q.floorMin)}–${hoursish(q.ceilMin)}`
					: `${hoursish(v)} · band ${hoursish(q.floorMin)}–${hoursish(q.ceilMin)}`,
			note:
				state === 'none'
					? 'the body sat this one out — a walk counts'
					: state === 'thin'
						? 'a little motion — more if it feels good'
						: state === 'high'
							? 'a big day for the body — recovery earns it'
							: 'the body got its reps',
			src: actual != null ? 'measured' : null
		};
	});
	// The donut's character arcs — shares of the same 24h that carry each
	// lens, wherever they live (descriptive only; the practice ENVELOPES
	// stay per-stream below). Movement speaks from the device when synced.
	const donutLenses = $derived.by(() => {
		if (!selected) return [];
		const out: { label: string; minutes: number; color: string }[] = [];
		const leis = viewQuota?.leisure?.plannedMin ?? selected.balance.leisureMin ?? 0;
		out.push({
			label: `Leisure — ${hoursish(leis)} across all budgets`,
			minutes: leis,
			color: 'var(--leisure)'
		});
		const mind = selected.balance.focusMin ?? 0;
		out.push({
			label: `Mind engaged — ${hoursish(mind)}, the workday included`,
			minutes: mind,
			color: 'var(--mind)'
		});
		const move =
			(!isViewingFuture ? workedOutFor(selected.date) : null) ?? selected.balance.movementMin ?? 0;
		out.push({
			label: `Body moved — ${hoursish(move)}`,
			minutes: move,
			color: 'var(--kind-movement)'
		});
		return out;
	});

	// The character lenses as their own folded group — leisure (banded),
	// mind engaged (descriptive, no band by design), body moved (banded,
	// device-measured first). Same disclosure pattern as practice streams.
	let characterOpen = $state(false);
	const characterRows = $derived.by((): NeedRow[] => {
		if (!viewQuota || !selected) return [];
		const rows: NeedRow[] = [];
		if (viewQuota.leisure) {
			rows.push({
				label: 'Leisure',
				color: 'var(--leisure)',
				value: viewQuota.leisure.plannedMin,
				floor: viewQuota.leisure.floorMin,
				ceil: viewQuota.leisure.ceilMin,
				amount: leisureLine?.amount ?? '',
				note: isViewingToday ? (leisureLine?.note ?? null) : null
			});
		}
		rows.push({
			label: 'Mind engaged',
			color: 'var(--mind)',
			value: selected.balance.focusMin ?? 0,
			amount: `${hoursish(selected.balance.focusMin ?? 0)} engaged — the workday included`,
			note: null
		});
		if (viewQuota.movement) {
			const mv =
				(!isViewingFuture ? workedOutFor(selected.date) : null) ?? viewQuota.movement.plannedMin;
			rows.push({
				label: 'Body moved',
				color: 'var(--kind-movement)',
				value: mv,
				floor: viewQuota.movement.floorMin,
				ceil: viewQuota.movement.ceilMin,
				amount: movementLine?.amount ?? '',
				note: isViewingToday ? (movementLine?.note ?? null) : null,
				src: movementLine?.src,
				srcTitle: movementLine?.src === 'measured' ? 'Measured by your device.' : undefined
			});
		}
		return rows;
	});

	// Deliberate practice, PER STREAM (Ericsson 1993): each practice the day
	// holds gets its own 0.5–4h envelope — 3h piano + 2h drawing is two
	// healthy streams, never a five-hour aggregate. They live in a quiet
	// disclosure so a day of many practices doesn't crowd the needs view.
	const practiceStreams = $derived(selected?.balance.practice ?? []);
	let practiceOpen = $state(false);
	const practiceRows = $derived.by((): NeedRow[] =>
		practiceStreams.map((stream) => {
			const state =
				stream.minutes < QUOTA_TUNING.practiceStreamFloorMin
					? 'thin'
					: stream.minutes > QUOTA_TUNING.practiceStreamCeilMin
						? 'high'
						: 'ok';
			return {
				label: stream.label,
				color: 'var(--kind-personal)',
				value: stream.minutes,
				floor: QUOTA_TUNING.practiceStreamFloorMin,
				ceil: QUOTA_TUNING.practiceStreamCeilMin,
				amount: `${hoursish(stream.minutes)} of practice`,
				note: isViewingToday
					? state === 'high'
						? 'past where practice stays sharp — rest is part of training'
						: state === 'thin'
							? 'a short touch — showing up still counts'
							: null
					: null
			};
		})
	);

	// The needs bars: one bar per need, value vs its band — minutes can feed
	// several needs at once here (the donut still shares each minute once).
	const needRows = $derived.by((): NeedRow[] => {
		if (!viewQuota || !viewSleep || !selected) return [];
		// Notes stay quiet on revisits except where they carry facts.
		const noteGate = (label: string, n: string | null | undefined): string | null =>
			n && (isViewingToday || label === 'Sleep' || label === 'Obligations') ? n : null;
		const srcTitle = (s: string | null): string | undefined =>
			s === 'yours'
				? 'A target you set — canonical.'
				: s === 'logged'
					? 'Hours you logged — reality over allotment.'
					: s === 'measured'
						? 'Measured by your device.'
						: s === 'suggested'
							? 'A research suggestion — set your own to make it canon.'
							: undefined;
		const rows: NeedRow[] = [];
		rows.push({
			label: 'Sleep',
			color: 'var(--kind-rest)',
			value: viewSleep.effective,
			floor: viewQuota.sleep.targetMin - 60,
			ceil: viewQuota.sleep.targetMin + 60,
			target: viewQuota.sleep.targetMin,
			amount: sleepLine?.amount ?? '',
			note: noteGate('Sleep', sleepLine?.note),
			src: viewSleep.actual != null ? 'measured' : sleepLine?.src,
			srcTitle: srcTitle(viewSleep.actual != null ? 'measured' : (sleepLine?.src ?? null))
		});
		const youVal = viewActuals?.youTimeMin ?? viewQuota.youTime.plannedMin;
		rows.push({
			label: 'You time',
			color: 'var(--kind-personal)',
			value: youVal,
			floor: youBand.min,
			ceil: youBand.max,
			target: youBand.target,
			amount: youTimeLine?.amount ?? '',
			note: noteGate('You time', youTimeLine?.note),
			src: youTimeLine?.src,
			srcTitle: srcTitle(youTimeLine?.src ?? null)
		});
		const socVal = viewActuals?.socialMin ?? viewQuota.social.plannedMin;
		rows.push({
			label: 'Social',
			color: 'var(--kind-connection)',
			value: socVal,
			floor: socialBand.min,
			ceil: socialBand.max,
			target: socialBand.target,
			amount: socialLine?.amount ?? '',
			note: noteGate('Social', socialLine?.note),
			src: socialLine?.src,
			srcTitle: srcTitle(socialLine?.src ?? null)
		});
		if (viewQuota.obligated?.loaded) {
			rows.push({
				label: 'Obligations',
				color: 'var(--kind-work)',
				value: viewQuota.obligated.plannedMin,
				ceil: viewQuota.obligated.maxMin,
				ceilingMode: true,
				amount: obligatedLine?.amount ?? '',
				note: noteGate('Obligations', obligatedLine?.note),
				src: obligatedLine?.src,
				srcTitle: srcTitle(obligatedLine?.src ?? null)
			});
		}
		return rows;
	});

	// ── Logging what actually happened (the personality-matched invite) ──────
	let actualOpen = $state(false);
	let actualValue = $state('');
	function openActualLog() {
		if (!logInvite) return;
		const existing = logInvite === 'social' ? viewActuals?.socialMin : viewActuals?.youTimeMin;
		actualValue = existing != null ? String(Math.round(existing / 30) / 2) : '';
		actualOpen = true;
	}
	async function saveActual() {
		if (!selected || !logInvite) return;
		const h = Number(actualValue);
		if (!Number.isFinite(h) || h < 0 || h > 24) {
			toast.error('Hours between 0 and 24, halves are fine.');
			return;
		}
		const min = Math.round(h * 60);
		try {
			const saved = await api.logCycleActuals({
				date: selected.date,
				...(logInvite === 'social' ? { socialMin: min } : { youTimeMin: min })
			});
			history = (history ?? []).map((d) =>
				d.date === saved.date
					? {
							...d,
							actuals: {
								...d.actuals,
								...(saved.socialMin != null ? { socialMin: saved.socialMin } : {}),
								...(saved.youTimeMin != null ? { youTimeMin: saved.youTimeMin } : {})
							}
						}
					: d
			);
			actualOpen = false;
		} catch {
			toast.error("Couldn't log that.");
		}
	}

	// ── Tap a column → how that day holds the quota ──────────────────────────
	let quotaDialog = $state<{ metric: QuotaMetric; date: string } | null>(null);
	const openQuota = (metric: QuotaMetric) => (date: string) => {
		quotaDialog = { metric, date };
	};
	const quotaDay = $derived(
		quotaDialog ? (history?.find((d) => d.date === quotaDialog!.date) ?? null) : null
	);
	/** The same effective value + band text the page already shows. */
	const quotaSummary = $derived.by(() => {
		const q = quotaDialog;
		if (!q) return null;
		const d = quotaDay;
		const bal = d?.balance;
		switch (q.metric) {
			case 'sleep': {
				const measured = sleptFor(q.date);
				return {
					value: measured ?? bal?.sleepMin ?? 0,
					bandText: `target ${hoursish(sleepTarget)}`,
					stateNote: measured != null ? 'measured by your device' : null
				};
			}
			case 'youTime':
				return {
					value: d?.actuals?.youTimeMin ?? d?.quota?.youTime.plannedMin ?? 0,
					bandText: `band ${hoursish(youBand.min)}–${hoursish(youBand.max)} · target ${hoursish(youBand.target)}`,
					stateNote: null
				};
			case 'social':
				return {
					value: d?.actuals?.socialMin ?? d?.quota?.social.plannedMin ?? 0,
					bandText: `band ${hoursish(socialBand.min)}–${hoursish(socialBand.max)} · target ${hoursish(socialBand.target)}`,
					stateNote: null
				};
			case 'obligated':
				return {
					value: bal?.obligatedMin ?? 0,
					bandText: `ceiling ${hoursish(obligatedCeiling)}`,
					stateNote:
						d?.quota?.obligated?.loaded === false ? 'a free day, by your own schedule' : null
				};
			case 'leisure':
				return {
					value: bal?.leisureMin ?? 0,
					bandText: `band ${hoursish(leisureBand.min)}–${hoursish(leisureBand.max)}`,
					stateNote: null
				};
			case 'mind':
				return {
					value: bal?.focusMin ?? 0,
					bandText: 'descriptive — no band, by design',
					stateNote: null
				};
			case 'movement':
				return {
					value: workedOutFor(q.date) ?? bal?.movementMin ?? 0,
					bandText: `band ${hoursish(movementBand.min)}–${hoursish(movementBand.max)}`,
					stateNote: workedOutFor(q.date) != null ? 'measured by your device' : null
				};
		}
	});

	// ── The fortnight charts ─────────────────────────────────────────────────
	// Sleep actuals come from the phone-synced health snapshot (≤14 nights).
	// Full night objects — the stage breakdown rides along where the device
	// recorded stages (deep/core/REM + the awake cap).
	const sleepNights = $derived(health.snapshot?.nights ?? []);
	const pastAndToday = $derived((history ?? []).filter((d) => d.date <= today));
	const youTimeDays = $derived(
		pastAndToday.map((d) => ({
			date: d.date,
			value:
				d.actuals?.youTimeMin ??
				d.quota?.youTime.plannedMin ??
				Math.max(0, d.balance.freeMin + d.balance.personalMin - (d.balance.connectionMin ?? 0))
		}))
	);
	const socialDays = $derived(
		pastAndToday.map((d) => ({
			date: d.date,
			value: d.actuals?.socialMin ?? d.quota?.social.plannedMin ?? d.balance.connectionMin ?? 0
		}))
	);
	const obligatedDays = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.obligatedMin }))
	);

	// User-canonical bands: a target outside the suggested band widens it.
	const youBand = $derived({
		min: Math.min(QUOTA_TUNING.youTimeFloorMin, youTimeTarget),
		max: Math.max(QUOTA_TUNING.youTimeCeilMin, youTimeTarget),
		target: youTimeTarget
	});
	const socialBand = $derived({
		min: Math.min(QUOTA_TUNING.socialFloorMin, socialTarget),
		max: Math.max(QUOTA_TUNING.socialCeilMin, socialTarget),
		target: socialTarget
	});

	// Body movement: the device's measured workout minutes beat the plan
	// (reality over allotment), same as measured sleep.
	const workedOutFor = (date: string): number | null =>
		health.snapshot?.workoutHistory?.find((w) => w.date === date)?.minutes ?? null;
	// Movement is the two-source chart: bars carry what the device RECORDED
	// (nothing recorded → the resting dash), dots carry what the plan
	// COMMITTED — each at its own height, no verdict drawn between them.
	const movementRecorded = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: workedOutFor(d.date) ?? 0 }))
	);
	const movementCommitted = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.movementMin ?? 0 }))
	);
	const movementBand = { min: QUOTA_TUNING.movementFloorMin, max: QUOTA_TUNING.movementCeilMin };
	const leisureDays = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.leisureMin ?? 0 }))
	);
	const leisureBand = { min: QUOTA_TUNING.leisureFloorMin, max: QUOTA_TUNING.leisureCeilMin };
	const mindDays = $derived(
		pastAndToday.map((d) => ({ date: d.date, value: d.balance.focusMin ?? 0 }))
	);

	// Workouts per week vs the exercise hobby's cadence.
	const exerciseGoal = $derived(profile.goals.find((g) => g.category === 'exercise'));
	const workoutWeeks = $derived.by(() => {
		const days = health.snapshot?.workoutHistory ?? [];
		if (!days.length) return [];
		const weeks = new SvelteMap<string, number>();
		for (const d of days) {
			const t = Date.parse(`${d.date}T00:00:00Z`);
			const weekStart = new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86400000)
				.toISOString()
				.slice(0, 10);
			weeks.set(weekStart, (weeks.get(weekStart) ?? 0) + d.sessions);
		}
		return [...weeks.entries()]
			.sort(([a], [b]) => a.localeCompare(b))
			.slice(-3)
			.map(([start, count]) => ({ label: `wk ${start.slice(5).replace('-', '/')}`, count }));
	});
</script>

<div class="space-y-5">
	<div class="flex items-start justify-between gap-3">
		<div class="space-y-0.5">
			<p class="text-sm">
				Sleep <span class="font-medium">{hoursish(sleepTarget)}</span>
				· you-time <span class="font-medium">{hoursish(youTimeTarget)}</span>
				· social <span class="font-medium">{hoursish(socialTarget)}</span>
				· obligations ≤ <span class="font-medium">{hoursish(obligatedCeiling)}</span>
				<span class="text-muted-foreground"> per cycle</span>
			</p>
			<p class="text-xs text-muted-foreground">
				{profile.quotas
					? 'Your targets are canon — the suggested ones fill any you leave blank.'
					: 'Suggestions from the research — set your own and they become canon.'}
			</p>
		</div>
		<Button variant="outline" size="sm" onclick={() => (quotasOpen = true)}>
			<SlidersHorizontal class="size-3.5" /> Adjust
		</Button>
	</div>

	<!-- ── The cycle, up close — today by default; the arrows walk back ─────── -->
	{#if history == null}
		<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
	{:else if selected}
		<div class="rounded-xl border p-4">
			<div class="mb-2 flex items-center justify-between">
				<button
					type="button"
					class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
					aria-label="Earlier cycle"
					disabled={selected.idx === 0}
					onclick={() => (viewIdx = selected!.idx - 1)}
				>
					<ChevronLeft class="size-4" />
				</button>
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					{isViewingToday
						? 'Today, up close'
						: isViewingFuture
							? 'A cycle ahead — the plan'
							: 'A cycle, revisited'}
				</p>
				<button
					type="button"
					class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-30"
					aria-label="Later cycle"
					disabled={selected.idx >= (history?.length ?? 1) - 1}
					onclick={() => (viewIdx = selected!.idx + 1)}
				>
					<ChevronRight class="size-4" />
				</button>
			</div>
			<div class="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
				<CycleDonut
					segments={donutSegments}
					ideal={idealSegments}
					lenses={donutLenses}
					{centerTitle}
					{centerSub}
					ariaLabel="How this cycle's 24 hours are shaped: sleep, obligations, you-time, social, and upkeep — the dashed inner ring is the shape your targets describe"
					class="shrink-0"
				/>
				<div class="w-full min-w-0 flex-1 space-y-2">
					<!-- Needs, not budgets: one minute can feed several bars at once —
					     a meal while watching anime fills upkeep, you-time, AND
					     leisure. The ring keeps the strict 24h split. -->
					<NeedsBars rows={needRows} />
					{#if characterRows.length}
						<!-- The character lenses fold away like practice streams. -->
						<div>
							<button
								type="button"
								class="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
								aria-expanded={characterOpen}
								onclick={() => (characterOpen = !characterOpen)}
							>
								<ChevronRight
									class="size-3 transition-transform {characterOpen ? 'rotate-90' : ''}"
								/>
								Character — leisure · mind · body
							</button>
							{#if characterOpen}
								<NeedsBars rows={characterRows} class="mt-2 pl-4" />
							{/if}
						</div>
					{/if}
					{#if practiceRows.length}
						<!-- Learning experiences fold away — each stream has its own
						     0.5–4h envelope, so days of many practices stay tidy. -->
						<div>
							<button
								type="button"
								class="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
								aria-expanded={practiceOpen}
								onclick={() => (practiceOpen = !practiceOpen)}
							>
								<ChevronRight
									class="size-3 transition-transform {practiceOpen ? 'rotate-90' : ''}"
								/>
								Practice — {practiceRows.length}
								{practiceRows.length === 1 ? 'stream' : 'streams'}
							</button>
							{#if practiceOpen}
								<NeedsBars rows={practiceRows} class="mt-2 pl-4" />
							{/if}
						</div>
					{/if}
					<div class="flex items-baseline gap-2 text-sm">
						<span
							class="size-2 shrink-0 translate-y-px rounded-full"
							style="background: var(--kind-meal)"
							aria-hidden="true"
						></span>
						<span class="text-muted-foreground">Meals & easing</span>
						<span class="text-muted-foreground tabular-nums">
							{hoursish(donutSegments.find((s) => s.label === 'Meals & easing')?.minutes ?? 0)}
						</span>
					</div>
					{#if viewSleep?.actual == null}
						<p class="text-[10px] text-muted-foreground">
							Sleep here is the plan — measured nights take over once your phone syncs.
						</p>
					{/if}
					{#if logInvite && !isViewingFuture && selected}
						<!-- The social-battery invite: introverts log the social hours they
						     spent, extroverts the solo hours they carved. Reality over
						     allotment — the donut and charts speak from it. -->
						<Popover.Root bind:open={actualOpen}>
							<Popover.Trigger
								class="flex items-center gap-1.5 text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
								onclick={openActualLog}
							>
								<PenLine class="size-3" />
								{#if logInvite === 'social'}
									{viewActuals?.socialMin != null
										? `social logged: ${hoursish(viewActuals.socialMin)} — adjust`
										: isViewingToday
											? 'log the social time that actually happened'
											: 'log what social time really happened'}
								{:else}
									{viewActuals?.youTimeMin != null
										? `you-time logged: ${hoursish(viewActuals.youTimeMin)} — adjust`
										: isViewingToday
											? 'log the time that was actually yours'
											: 'log what time was really yours'}
								{/if}
							</Popover.Trigger>
							<Popover.Content class="w-72 space-y-2.5" align="start">
								<div>
									<p class="text-sm font-medium">
										{logInvite === 'social' ? 'Social time' : 'You time'} — what really happened
									</p>
									<p class="text-xs text-muted-foreground">
										{centerSub} · in hours, halves are fine. Logged, never judged.
									</p>
								</div>
								<form
									class="flex gap-2"
									onsubmit={(e) => {
										e.preventDefault();
										void saveActual();
									}}
								>
									<Input
										type="number"
										min="0"
										max="24"
										step="0.5"
										bind:value={actualValue}
										placeholder="e.g. 1.5"
										class="flex-1"
									/>
									<Button type="submit" size="sm">Log</Button>
								</form>
							</Popover.Content>
						</Popover.Root>
					{/if}
				</div>
			</div>
			<p class="mt-2 text-[10px] text-muted-foreground">
				The ring shares each minute once (where the hours live); the bars let one minute feed
				several needs at once (what the hours give back). Dashed inner ring = your targets. The thin
				arcs are character shares of the same day, whichever budget they live in:
				<span style="color: var(--leisure)">leisure</span>,
				<span style="color: var(--mind)">mind engaged</span>,
				<span style="color: var(--kind-movement)">body moved</span>.
			</p>
			{#if reflection?.text}
				<!-- The sparkle marks AI-written words; the plain line is the engine's. -->
				<p
					class="mt-3 flex items-start gap-1.5 border-t pt-3 text-xs leading-relaxed text-muted-foreground"
				>
					{#if reflection.aiAvailable}
						<Sparkles class="mt-0.5 size-3 shrink-0" />
					{/if}
					<span>{reflection.text}</span>
				</p>
			{/if}
		</div>
	{/if}

	<!-- ── The last two weeks ──────────────────────────────────────────────── -->
	{#if history?.length || sleepNights.length}
		<p class="text-xs text-muted-foreground">
			Below: the last ~14 cycles. Solid bars sit inside a comfort band, hollow ones drifted out —
			context, not judgment. Dotted lines are targets, the dot follows the cycle selected above (it
			leaves the charts with it), and a thin dash at the floor is a free day by your own schedule.
		</p>
	{/if}

	<!-- Sleep — device actuals, when the phone has synced them. -->
	<div class="space-y-1.5">
		<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Sleep</p>
		{#if sleepNights.length}
			<SleepStagesChart
				data={sleepNights}
				band={{ min: sleepTarget - 60, max: sleepTarget + 60, target: sleepTarget }}
				{today}
				marked={selected?.date}
				onSelect={openQuota('sleep')}
				ariaLabel="Sleep per night against your target band, stage-detailed where the device recorded stages"
			/>
			<p class="text-xs text-muted-foreground">
				Nights measured by your device against the {hoursish(sleepTarget)} target ({source(
					profile.quotas?.sleepMin != null
				)}) ± an hour of grace — deep grounds the bar, core carries it, REM crowns it, and the
				hollow cap is the night's awake time. Phone-only nights know the total, not the shape.
			</p>
		{:else}
			<p class="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
				Sleep charts appear once your phone syncs health data.
			</p>
		{/if}
	</div>

	<!-- You-time, social & obligations, from the planned cycles. -->
	{#if history == null}
		<div class="h-28 animate-pulse rounded-xl bg-muted"></div>
	{:else if history.length}
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">You time</p>
			<CycleBandChart
				data={youTimeDays}
				band={youBand}
				color="var(--kind-personal)"
				{today}
				marked={selected?.date}
				aboveOk
				onSelect={openQuota('youTime')}
				ariaLabel="Solo you-time per cycle against the comfort band"
			/>
			<p class="text-xs text-muted-foreground">
				Time that's yours alone — social lives on its own chart below. Your target is
				{hoursish(youTimeTarget)} ({source(profile.quotas?.youTimeMin != null)}); above the band is
				never a problem, so tall days stay solid.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Social</p>
			<CycleBandChart
				data={socialDays}
				band={socialBand}
				color="var(--kind-connection)"
				{today}
				marked={selected?.date}
				onSelect={openQuota('social')}
				ariaLabel="Social time per cycle against the comfort band"
			/>
			<p class="text-xs text-muted-foreground">
				Connection each cycle — its own thing, not a slice of you-time. Target
				{hoursish(socialTarget)} ({source(profile.quotas?.socialMin != null)}): too little isolates,
				too much crowds out the quiet — both just context.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Obligations</p>
			<CycleBandChart
				data={obligatedDays}
				band={{ min: 0, max: obligatedCeiling }}
				color="var(--kind-work)"
				{today}
				marked={selected?.date}
				mode="ceiling"
				onSelect={openQuota('obligated')}
				ariaLabel="Obligated time per cycle against the ceiling"
			/>
			<p class="text-xs text-muted-foreground">
				Work, classes and fixed commitments — loaded days measure against the
				{hoursish(obligatedCeiling)} ceiling ({source(profile.quotas?.obligatedMaxMin != null)});
				free days rest as a dash. Your schedule decides which is which — not the calendar.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Leisure</p>
			<CycleBandChart
				data={leisureDays}
				band={leisureBand}
				color="var(--leisure)"
				{today}
				marked={selected?.date}
				onSelect={openQuota('leisure')}
				ariaLabel="Leisure-character minutes per cycle against the soft band"
			/>
			<p class="text-xs text-muted-foreground">
				Restorative play wherever it lives — a leisure work dinner counts. Thin on loaded days is
				circumstance, never a failing; far past the band, day after day, quietly crowds out the rest
				— both just context.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Mind engaged</p>
			<CycleBandChart
				data={mindDays}
				band={{ min: 0 }}
				color="var(--mind)"
				{today}
				marked={selected?.date}
				aboveOk
				onSelect={openQuota('mind')}
				ariaLabel="Mental-engagement minutes per cycle — descriptive, no band"
			/>
			<p class="text-xs text-muted-foreground">
				Every focus-character minute, the workday included — purely descriptive, no band by design:
				how much is right depends on the day you're living. Practice envelopes (per skill) live up
				in the day view.
			</p>
		</div>
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				Movement — body
			</p>
			<CycleBandChart
				data={movementRecorded}
				dots={movementCommitted}
				dotLabel="committed"
				band={movementBand}
				color="var(--kind-movement)"
				{today}
				marked={selected?.date}
				aboveOk
				onSelect={openQuota('movement')}
				ariaLabel="Body movement per cycle: recorded activity as bars, the plan's committed minutes as dots, against the WHO-derived band"
			/>
			<p class="text-xs text-muted-foreground">
				Two sources, no verdict: bars are what your device recorded; each hollow dot is what the
				plan committed that day — above, under, or inside the WHO zone. How they meet is yours to
				read.
			</p>
		</div>
	{/if}

	<!-- Workouts vs the exercise hobby's cadence. -->
	{#if exerciseGoal && workoutWeeks.length}
		<div class="space-y-1.5">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				{exerciseGoal.label} — {exerciseGoal.cadencePerWeek}×/week
			</p>
			<CadenceDots weeks={workoutWeeks} target={exerciseGoal.cadencePerWeek} />
		</div>
	{/if}
</div>

<QuotasForm bind:open={quotasOpen} {profile} onSaved={onProfileSaved} />

{#if quotaDialog && quotaSummary}
	<QuotaDayDialog
		bind:open={() => quotaDialog !== null, (v) => !v && (quotaDialog = null)}
		metric={quotaDialog.metric}
		date={quotaDialog.date}
		day={quotaDay}
		{profile}
		value={quotaSummary.value}
		bandText={quotaSummary.bandText}
		stateNote={quotaSummary.stateNote}
	/>
{/if}
