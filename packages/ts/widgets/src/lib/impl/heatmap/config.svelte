<script lang="ts">
	// The tracker widget's OWN config. A tracker is a SURFACE over data that already
	// exists — so this is mostly a picker, not a setup:
	//   • WHICH tracker this placement shows (pick an existing one or make a new one).
	//   • For a NEW/edited tracker, its SURFACE:
	//       - "I log it"        → manual taps (off-app metrics: water, pushups).
	//       - "From my activity" → an AMBIENT signal (messages, episodes, pursuits,
	//                              rhythms, plan…) computed on read — nothing to set up.
	//       - "External"        → fed by an outside app/script (POST …/ingest).
	//   • HOW it's shown here (representation + span).
	// Ambient signals can fold MANY sources (specific refs, a reusable group, or a
	// dynamic "any of a kind" filter) by an operator — the "family" / "any anime" cases.
	//
	// The tracker's own definition is a real form: it validates against the same
	// DTOs the ports take (`tracker-form.ts`), so a name the server would refuse
	// is refused HERE, on the field, and a daily goal can finally be REMOVED —
	// emptying it sends the update's `null`, where it used to send `undefined`,
	// which under merge semantics meant "leave it exactly as it was". The
	// placement itself (which tracker, which view, which span) is not part of that
	// form: it is this widget's own config, not the tracker's.
	import { untrack } from 'svelte';
	import { superForm } from 'sveltekit-superforms';
	import { zod4Client } from 'sveltekit-superforms/adapters';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Collapsible from '@pendi/ui/collapsible';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Button } from '@pendi/ui/button';
	import EmojiPicker from '@pendi/ui/emoji-picker';
	import InfoHint from '@pendi/ui/info-hint';
	import { cn } from '@pendi/ui/utils';
	import {
		ChevronDown,
		Plus,
		Trash2,
		LayoutGrid,
		BarChart3,
		TrendingUp,
		Users,
		Check
	} from '@lucide/svelte';
	import {
		MediaKind,
		type TrackerAggregate,
		type TrackerSignalDef,
		type TrackerSignalSpec,
		type TrackerSource,
		type TrackerSystem
	} from '@pendi/types';
	import type { TrackerCtx } from '../../types.js';
	import { HEAT_COLORS, baseColor } from './palette.js';
	import {
		TrackerForm,
		foldKeepsUnit,
		trackerCreatePayload,
		trackerFormDefaults,
		trackerFormError,
		trackerFormSeed,
		trackerUpdatePayload
	} from './tracker-form.js';
	import { createSignalCatalogAsk } from './signal-catalog.js';
	import GroupManager from './group-manager.svelte';

	let {
		open = $bindable(false),
		ctx,
		trackerId,
		initial = {},
		manage = false,
		onsave
	}: {
		open?: boolean;
		ctx: TrackerCtx;
		trackerId?: string;
		initial?: Record<string, unknown>;
		// `manage` = a standalone create/edit/delete editor (the Life › You listing):
		// no placement picker, no view/span — just the tracker's own definition.
		manage?: boolean;
		onsave?: (cfg: { trackerId: string; view: string; span: string }) => void;
	} = $props();

	const VIEWS = [
		{ v: 'heatmap', l: 'Heatmap', icon: LayoutGrid },
		{ v: 'histogram', l: 'Bars', icon: BarChart3 },
		{ v: 'line', l: 'Line', icon: TrendingUp }
	] as const;
	const SPANS = [
		{ v: 'month', l: 'Month' },
		{ v: 'quarter', l: 'Quarter' },
		{ v: 'year', l: 'Year' }
	] as const;
	const SURFACES: { v: TrackerSource; l: string; hint: string }[] = [
		{ v: 'derived', l: 'From my activity', hint: 'Already tracked. Just pick what to show.' },
		{ v: 'manual', l: 'I log it', hint: 'Tap to add each day; edit any past day.' },
		{ v: 'external', l: 'External', hint: 'Fed by an outside app or script.' }
	];
	const FOLDS: { v: TrackerAggregate; l: string }[] = [
		{ v: 'sum', l: 'Total' },
		{ v: 'any', l: 'Did any' },
		{ v: 'distinct', l: 'How many' },
		{ v: 'max', l: 'Peak' }
	];

	// ── placement config (this widget's, not the tracker's — so not in the form) ──
	let pickedId = $state<string | null>(null);
	let view = $state('heatmap');
	let span = $state('quarter');

	// ── the tracker entity's own form (create or edit) ──
	// Seeded DATA-FIRST from the tracker being edited: `zod4(TrackerForm).defaults`
	// is `{ target: null }` (superforms defaults every nullable field to null), so
	// a form built from the bare schema would submit a CLEAR for a goal nobody
	// touched. `trackerFormDefaults` is the one place that call is written.
	const form = superForm(trackerFormDefaults(null), {
		SPA: true,
		dataType: 'json',
		resetForm: false,
		validators: zod4Client(TrackerForm, { error: trackerFormError }),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			saveError = '';
			// An ambient tracker's unit is the catalog signal's, which is reference
			// data rather than something the form owns — so this hands over the
			// catalog's word and nothing else. WHETHER it still describes the number
			// is the fold's business, and the payload builder settles that from the
			// signal the form carries (`foldKeepsUnit`), so no call site has to
			// remember the rule.
			const signalUnit = signalDef?.unit;
			try {
				if (showForm || !pickedId) {
					const t = await ctx.createTracker?.(trackerCreatePayload(f.data, signalUnit));
					if (!t) {
						saveError = "That didn't save. Give it another go in a moment.";
						return;
					}
					pickedId = t.id;
					seededFor = t.id;
					showForm = false;
				} else {
					await ctx.updateTracker?.(pickedId, trackerUpdatePayload(f.data, signalUnit));
				}
			} catch {
				saveError = "That didn't save. Give it another go in a moment.";
				return;
			}
			if (!pickedId) return;
			onsave?.({ trackerId: pickedId, view, span });
			open = false;
		}
	});
	const { form: formData, errors, enhance, submitting, reset } = form;

	let showForm = $state(false); // true while creating a new tracker
	/** The surface, read straight off the form so there is one copy of it. */
	const surface = $derived($formData.source ?? 'derived');
	// derived-signal form (the picker chips — inputs to the signal, not fields of it)
	let sSystem = $state<TrackerSystem>('plan');
	let sMetric = $state('personalMin');
	let include = $state<'all' | 'specific' | 'group' | 'filter'>('all');
	let sRefs = $state<string[]>([]);
	let sGroupId = $state<string | undefined>(undefined);
	let sFilterKind = $state<string>('anime');
	let sFold = $state<TrackerAggregate>('sum');
	let settingsOpen = $state(false);
	let groupsOpen = $state(false);
	/** A port that refused the write. Widgets can't read a server's reason (that
	 *  would need a new WidgetContext callback), so this says what is true and no
	 *  more, rather than leaving the modal open in silence the way it used to. */
	let saveError = $state('');

	// ── loaded reference data ──
	let catalog = $state<TrackerSignalDef[]>([]);
	/** The host answered about signals — even if the answer was "none". Separate
	 *  from the catalog because an empty catalog is exactly what both an answer of
	 *  "none" and a question never asked look like (see `signal-catalog.ts`). */
	let catalogAnswered = $state(false);
	const askForCatalog = createSignalCatalogAsk();
	let refs = $state<Array<{ id: string; label: string }>>([]);
	let loadingRefs = $state(false);
	let refsForSystem = $state<string | null>(null);

	const trackers = $derived(ctx.listTrackers?.() ?? undefined);
	const picked = $derived(pickedId ? ctx.resolveTracker?.(pickedId) : null);
	const groups = $derived(ctx.listTrackerGroups?.() ?? undefined);

	// The chosen signal's catalog def (unit/label/refKind/facets).
	const signalDef = $derived(catalog.find((s) => s.system === sSystem && s.metric === sMetric));
	// Groups usable with the current signal (matching refKind).
	const usableGroups = $derived(
		(groups ?? []).filter((g) => signalDef?.refKind && g.refKind === signalDef.refKind)
	);
	const canFold = $derived(
		include === 'group' || include === 'filter' || (include === 'specific' && sRefs.length > 1)
	);
	// A derived signal must resolve to SOMETHING. A signal narrowed to "specific"
	// with no refs (or a group/filter left unset) derives an empty series, and a
	// needsRef signal can't run whole-system at all. Manual/external surfaces are
	// always valid here. This predicate decides whether the form CARRIES a signal
	// at all; `TrackerForm` turns its absence on a derived tracker into a field
	// error, so an unresolved pick is now explained rather than silently sitting
	// behind a Save button that won't press.
	const signalValid = $derived.by(() => {
		if (surface !== 'derived') return true;
		if (!signalDef) return false;
		if (include === 'group') return !!sGroupId;
		if (include === 'filter') return !!sFilterKind;
		if (include === 'specific') return sRefs.length > 0;
		return !signalDef.needsRef; // include === 'all'
	});
	// The fold that will actually TRAVEL, which is not always the one the chips
	// show. A lone specific ref is ONE source and there is nothing to fold it with:
	// "Did any" would replace its real daily count with a 0/1 flag and "How many"
	// with a flat 1, so a plain total is the only honest answer there — which is
	// why the "Combine as" row isn't offered at all (`canFold`). Everything that
	// reads the fold — `buildSignal` below, and the unit this labels the goal with
	// — has to answer for the one that gets STORED, not for the chip.
	const effectiveFold = $derived(canFold ? sFold : 'sum');
	// The unit a "daily goal" is counted in. For a self-logged/external tracker it's
	// whatever unit the user typed; for an ambient signal it's the signal's own unit
	// (min / episodes / messages…) — EXCEPT where the fold makes the number mean
	// something else, which is `foldKeepsUnit`'s call rather than a second copy of
	// its reasoning here. Empty when there isn't one, and this label and the unit
	// the tracker SAVES now come to that conclusion the same way.
	const effectiveUnit = $derived(
		surface !== 'derived'
			? ($formData.unit ?? '').trim()
			: foldKeepsUnit(effectiveFold)
				? (signalDef?.unit ?? '')
				: ''
	);
	// What the "daily goal" field actually does, in plain language (shown on the
	// info hint). Blank and `0` are both available and they are not the same
	// answer — the only other place that says so is the validator's message for a
	// negative number, which most people will never see.
	const goalHint = $derived(
		`Optional. The number you're aiming to reach each day${effectiveUnit ? `, in ${effectiveUnit}` : ''}. Leave it blank to just watch the trend over time, or set 0 when “none today” is the goal.`
	);
	// How many comparisons this tracker's numbers already reach, so the goal field
	// can say so where the number is actually changed — this editor carries no
	// comparison context of its own, and the goal travels out of it (see
	// WidgetContext.countTrackerComparisons). Only ever asked about a SAVED tracker:
	// a form still being filled in is bound to nothing. A host that can't answer
	// leaves the port off and this stays 0, which renders nothing at all rather than
	// a claim that the tracker is private.
	const comparisonCount = $derived(
		pickedId && !showForm ? (ctx.countTrackerComparisons?.(pickedId) ?? 0) : 0
	);

	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) seed();
		wasOpen = open;
	});

	// Ask the host for the signal catalog once (it filters server-only signals in
	// local mode, and may have none to offer at all). `askForCatalog` owns the
	// "have we asked?" latch, because the catalog itself cannot answer that
	// question and asking it that way spun this effect forever — see
	// `signal-catalog.ts`.
	$effect(() => {
		// Read both synchronously, so this depends on the editor opening AND on a
		// host that wires the port up after we were already mounted.
		const list = ctx.listTrackerSignals;
		void askForCatalog(open, list).then((answer) => {
			// `null` means it didn't ask. An empty array is an ANSWER, and lands once.
			if (answer === null) return;
			catalog = answer;
			catalogAnswered = true;
		});
	});

	// Load selectable refs when the signal's system changes (and it takes refs).
	$effect(() => {
		const sys = sSystem;
		if (!showForm || surface !== 'derived' || !signalDef?.refKind || !ctx.listSignalRefs) return;
		if (refsForSystem === sys) return;
		refsForSystem = sys;
		loadingRefs = true;
		void ctx
			.listSignalRefs(sys)
			.then((r) => (refs = r))
			.catch(() => (refs = []))
			.finally(() => (loadingRefs = false));
	});

	// The signal the chips currently describe, mirrored into the form so the
	// schema can require one of a derived tracker and the payload builder stays
	// pure. Written through `untrack` so reading `$formData` to set it doesn't
	// make this effect depend on the rest of the form.
	$effect(() => {
		const next = surface === 'derived' && signalValid ? buildSignal() : undefined;
		untrack(() => {
			if (JSON.stringify($formData.signal ?? null) !== JSON.stringify(next ?? null))
				$formData.signal = next;
		});
	});

	function seed() {
		seededFor = null;
		settingsOpen = false;
		saveError = '';
		if (manage) {
			// Standalone editor (Life › You listing): edit the given tracker, or a
			// blank create form. No placement picker / view / span here.
			if (trackerId) {
				pickedId = trackerId;
				showForm = false;
			} else startNew();
			return;
		}
		pickedId = typeof initial.trackerId === 'string' ? initial.trackerId : (trackerId ?? null);
		view =
			initial.view === 'histogram' || initial.view === 'line'
				? (initial.view as string)
				: 'heatmap';
		span =
			initial.span === 'month' || initial.span === 'year' ? (initial.span as string) : 'quarter';
		showForm = false;
		const list = ctx.listTrackers?.();
		if (!pickedId && (!list || list.length === 0)) startNew();
	}

	// When editing an existing tracker, seed the form from it.
	let seededFor: string | null = null;
	$effect(() => {
		const t = picked;
		if (!t || showForm) return;
		if (seededFor === t.id) return;
		seededFor = t.id;
		reset({ data: trackerFormSeed(t) });
		seedSignalFrom(t.signal);
	});

	function seedSignalFrom(sig: TrackerSignalSpec | undefined) {
		if (!sig) {
			sSystem = 'plan';
			sMetric = 'personalMin';
			include = 'all';
			sRefs = [];
			sGroupId = undefined;
			sFold = 'sum';
			return;
		}
		sSystem = sig.system;
		sMetric = sig.metric;
		sFold = sig.aggregate ?? 'sum';
		sGroupId = sig.groupId;
		const srcs = sig.sources ?? [];
		if (sig.groupId) include = 'group';
		else if (srcs.length === 1 && srcs[0].filter) {
			include = 'filter';
			sFilterKind = srcs[0].filter.kind ?? 'anime';
		} else if (srcs.length > 0 && srcs.some((s) => s.ref)) {
			include = 'specific';
			sRefs = srcs.filter((s) => s.ref).map((s) => s.ref as string);
		} else include = 'all';
	}

	function startNew() {
		showForm = true;
		pickedId = null;
		// Cleared too, so picking the tracker that was just open re-seeds the form
		// from it instead of leaving the blank create state standing.
		seededFor = null;
		saveError = '';
		reset({ data: trackerFormSeed(null) });
		seedSignalFrom(undefined);
		refsForSystem = null;
	}

	function pickSignal(def: TrackerSignalDef) {
		sSystem = def.system;
		sMetric = def.metric;
		include = def.needsRef ? 'specific' : 'all';
		sRefs = [];
		sGroupId = undefined;
		sFold = 'sum';
		if (!$formData.name.trim()) $formData.name = def.label;
		refsForSystem = null;
	}

	function toggleRef(id: string) {
		sRefs = sRefs.includes(id) ? sRefs.filter((r) => r !== id) : [...sRefs, id];
	}

	function buildSignal(): TrackerSignalSpec {
		// `effectiveFold` throughout, never `sFold`: whether the picked fold survives
		// is judged in ONE place, so the signal that gets stored and the unit the
		// editor labels the goal with can never disagree about which fold applies.
		if (include === 'group' && sGroupId)
			return { system: sSystem, metric: sMetric, aggregate: effectiveFold, groupId: sGroupId };
		if (include === 'filter' && sFilterKind)
			return {
				system: sSystem,
				metric: sMetric,
				aggregate: effectiveFold,
				sources: [{ system: sSystem, metric: sMetric, filter: { kind: sFilterKind } }]
			};
		if (include === 'specific' && sRefs.length)
			return {
				system: sSystem,
				metric: sMetric,
				aggregate: effectiveFold,
				sources: sRefs.map((ref) => ({ system: sSystem, metric: sMetric, ref }))
			};
		// Whole system: one implicit source → always a plain sum.
		return { system: sSystem, metric: sMetric, aggregate: 'sum' };
	}

	async function del() {
		if (!pickedId || !ctx.deleteTracker) return;
		if (
			typeof window !== 'undefined' &&
			!window.confirm('Delete this tracker and all its history?')
		)
			return;
		try {
			await ctx.deleteTracker(pickedId);
		} catch {
			saveError = "That didn't delete. Give it another go in a moment.";
			return;
		}
		pickedId = null;
		seededFor = null;
		if (manage) {
			open = false;
			return;
		}
		startNew();
	}
</script>

{#snippet colorSwatches(selected: string, onpick: (k: string) => void)}
	<div class="flex flex-wrap gap-1.5">
		{#each HEAT_COLORS as c (c.key)}
			<button
				type="button"
				class={cn(
					'size-7 rounded-full border-2 transition-transform hover:scale-110',
					selected === c.key ? 'border-foreground' : 'border-transparent'
				)}
				style="background: {baseColor(c.key)}"
				aria-label={c.label}
				title={c.label}
				onclick={() => onpick(c.key)}
			></button>
		{/each}
	</div>
{/snippet}

{#snippet fields()}
	<!-- Surface -->
	<div class="space-y-1.5">
		<span class="text-[11px] font-medium text-muted-foreground">How is it tracked</span>
		<div class="flex flex-col gap-1">
			{#each SURFACES as s (s.v)}
				<button
					type="button"
					class={cn(
						'flex flex-col items-start rounded-lg border px-2.5 py-1.5 text-left transition-colors',
						surface === s.v ? 'border-primary bg-primary/10' : 'hover:bg-muted/60'
					)}
					onclick={() => ($formData.source = s.v)}
				>
					<span class="text-sm font-medium">{s.l}</span>
					<span class="text-[11px] text-muted-foreground">{s.hint}</span>
				</button>
			{/each}
		</div>
	</div>

	{#if surface === 'derived'}
		<!-- Signal picker -->
		<div class="space-y-1.5">
			<span class="text-[11px] font-medium text-muted-foreground">What to track</span>
			{#if catalog.length === 0}
				<!-- The same conflation that spun the effect, said out loud: a host with
				     no ambient signals (or no port for them) has ANSWERED, and a line
				     that goes on claiming to be loading is simply untrue. It points at
				     the surface that does work instead of stopping at the bad news. -->
				<p class="text-xs text-muted-foreground">
					{catalogAnswered || !ctx.listTrackerSignals
						? 'Nothing to draw from yet — “I log it” tracks anything.'
						: 'Loading signals…'}
				</p>
			{:else}
				<select
					class="w-full rounded-lg border bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-primary/40"
					value={`${sSystem}:${sMetric}`}
					onchange={(e) => {
						const [sys, met] = (e.currentTarget as HTMLSelectElement).value.split(':');
						const def = catalog.find((c) => c.system === sys && c.metric === met);
						if (def) pickSignal(def);
					}}
				>
					{#each catalog as def (def.system + def.metric)}
						<option value={`${def.system}:${def.metric}`}>{def.label}</option>
					{/each}
				</select>
			{/if}
			<!-- "Pick some" with nothing picked used to be a Save button that simply
			     wouldn't press. It says what is missing now. -->
			{#if $errors.signal?._errors?.length}
				<p class="text-xs text-destructive">{$errors.signal._errors[0]}</p>
			{/if}
		</div>

		{#if signalDef?.refKind}
			<!-- Which of them -->
			<div class="space-y-1.5">
				<div class="flex items-center justify-between">
					<span class="text-[11px] font-medium text-muted-foreground">Which ones</span>
					{#if signalDef.refKind !== 'libraryKind'}
						<button
							type="button"
							class="flex items-center gap-1 text-[11px] text-primary hover:underline"
							onclick={() => (groupsOpen = true)}
						>
							<Users class="size-3" /> Manage groups
						</button>
					{/if}
				</div>
				<div class="flex flex-wrap gap-1">
					{#if !signalDef.needsRef}
						<button
							type="button"
							class={cn(
								'rounded-full border px-2.5 py-1 text-xs transition-colors',
								include === 'all'
									? 'border-primary bg-primary/10 text-primary'
									: 'text-muted-foreground hover:bg-muted/60'
							)}
							onclick={() => (include = 'all')}>Everything</button
						>
					{/if}
					<button
						type="button"
						class={cn(
							'rounded-full border px-2.5 py-1 text-xs transition-colors',
							include === 'specific'
								? 'border-primary bg-primary/10 text-primary'
								: 'text-muted-foreground hover:bg-muted/60'
						)}
						onclick={() => (include = 'specific')}>Pick some</button
					>
					{#if usableGroups.length > 0}
						<button
							type="button"
							class={cn(
								'rounded-full border px-2.5 py-1 text-xs transition-colors',
								include === 'group'
									? 'border-primary bg-primary/10 text-primary'
									: 'text-muted-foreground hover:bg-muted/60'
							)}
							onclick={() => (include = 'group')}>A group</button
						>
					{/if}
					{#if signalDef.filterFacets?.includes('kind')}
						<button
							type="button"
							class={cn(
								'rounded-full border px-2.5 py-1 text-xs transition-colors',
								include === 'filter'
									? 'border-primary bg-primary/10 text-primary'
									: 'text-muted-foreground hover:bg-muted/60'
							)}
							onclick={() => (include = 'filter')}>Any of a kind</button
						>
					{/if}
				</div>

				{#if include === 'specific'}
					{#if loadingRefs}
						<p class="text-xs text-muted-foreground">Loading…</p>
					{:else if refs.length === 0}
						<p class="text-xs text-muted-foreground">Nothing to pick here yet.</p>
					{:else}
						<div class="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border p-1">
							{#each refs as r (r.id)}
								{@const on = sRefs.includes(r.id)}
								<button
									type="button"
									class={cn(
										'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
										on ? 'bg-primary/10' : 'hover:bg-muted/60'
									)}
									onclick={() => toggleRef(r.id)}
								>
									<span
										class={cn(
											'flex size-4 shrink-0 items-center justify-center rounded border',
											on
												? 'border-primary bg-primary text-primary-foreground'
												: 'border-muted-foreground/40'
										)}
									>
										{#if on}<Check class="size-3" />{/if}
									</span>
									<span class="min-w-0 flex-1 truncate">{r.label}</span>
								</button>
							{/each}
						</div>
					{/if}
				{:else if include === 'group'}
					<div class="flex flex-wrap gap-1">
						{#each usableGroups as g (g.id)}
							<button
								type="button"
								class={cn(
									'flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
									sGroupId === g.id
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted/60'
								)}
								onclick={() => (sGroupId = g.id)}
							>
								<span>{g.emoji ?? '👪'}</span>{g.name}
							</button>
						{/each}
					</div>
				{:else if include === 'filter'}
					<select
						class="w-full rounded-lg border bg-background px-2 py-1.5 text-sm outline-none focus:ring-1 focus:ring-primary/40"
						bind:value={sFilterKind}
					>
						{#each MediaKind.options as k (k)}
							<option value={k}>Any {k}</option>
						{/each}
					</select>
				{/if}
			</div>

			{#if canFold}
				<div class="space-y-1.5">
					<span class="text-[11px] font-medium text-muted-foreground">Combine as</span>
					<div class="flex gap-1">
						{#each FOLDS as f (f.v)}
							<button
								type="button"
								class={cn(
									'flex-1 rounded-md border px-2 py-1 text-xs transition-colors',
									sFold === f.v
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted/60'
								)}
								onclick={() => (sFold = f.v)}>{f.l}</button
							>
						{/each}
					</div>
				</div>
			{/if}
		{/if}
	{/if}

	<!-- Name / icon / color (all surfaces) -->
	<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
		<Form.Field {form} name="name" class="space-y-1.5 sm:col-span-2">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label class="text-[11px] font-medium text-muted-foreground">Name</Form.Label>
					<Input {...props} bind:value={$formData.name} placeholder="What are you tracking?" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors class="text-xs" />
		</Form.Field>
		<div class="space-y-1.5">
			<span class="text-[11px] font-medium text-muted-foreground">Icon</span>
			<EmojiPicker
				value={$formData.emoji ?? ''}
				onSelect={(e) => ($formData.emoji = e)}
				placeholder="📊"
			/>
		</div>
		<div class="space-y-1.5">
			<span class="text-[11px] font-medium text-muted-foreground">Color</span>
			{@render colorSwatches($formData.color ?? '', (k) => ($formData.color = k))}
		</div>
		{#if surface !== 'derived'}
			<Form.Field {form} name="unit" class="space-y-1.5">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label class="text-[11px] font-medium text-muted-foreground">
							Unit (optional)
						</Form.Label>
						<Input {...props} bind:value={$formData.unit} placeholder="episodes, hours…" />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors class="text-xs" />
			</Form.Field>
		{/if}
		<Form.Field {form} name="target" class="space-y-1.5">
			<Form.Control>
				{#snippet children({ props })}
					<div class="flex items-center gap-1">
						<Form.Label class="text-[11px] font-medium text-muted-foreground">
							Daily goal (optional)
						</Form.Label>
						<InfoHint label="What is a daily goal?" text={goalHint} />
					</div>
					<div class="flex items-center gap-2">
						<!-- Empty is `null`, which REMOVES the goal — the whole point of the
						     field being nullable. `0` is a goal OF zero and stays `0`; a
						     negative stays negative for the validator to refuse, because
						     clamping it would invent an abstinence goal nobody typed. -->
						<Input
							{...props}
							type="number"
							min="0"
							bind:value={
								() => $formData.target ?? undefined,
								(v) => ($formData.target = typeof v === 'number' && Number.isFinite(v) ? v : null)
							}
							placeholder="e.g. 2"
							class="flex-1"
						/>
						{#if effectiveUnit}
							<span class="shrink-0 text-xs text-muted-foreground">{effectiveUnit}</span>
						{/if}
					</div>
				{/snippet}
			</Form.Control>
			<Form.FieldErrors class="text-xs" />
			{#if comparisonCount > 0}
				<!-- The same fact the tracker picker states when somebody first agrees to a
				     comparison, and the Life › You row repeats — met a third time, here at
				     the field the goal is actually typed into. Nothing else on this editor
				     mentions a comparison, so without this line a person changes what a
				     group sees while reading a form that never said so. It informs; it does
				     not warn — no icon, no caution colour, no suggestion that editing your
				     own goal is a mistake. -->
				<p class="text-[11px] text-muted-foreground">
					In {comparisonCount === 1 ? 'a comparison' : `${comparisonCount} comparisons`}: this goal
					is shared, with the tracker's daily numbers and unit — never its name.
				</p>
			{/if}
		</Form.Field>
	</div>
{/snippet}

<ResponsiveModal
	bind:open
	title={manage ? (trackerId ? 'Edit tracker' : 'New tracker') : 'Tracker'}
	description={manage
		? 'A tracker surfaces something worth watching each day. Log it yourself or draw it from your activity.'
		: 'Show something that matters each day. Pick what to track and how it appears here.'}
>
	<form method="POST" use:enhance class="space-y-5">
		{#if manage}
			<!-- Standalone editor: just the tracker's definition (no placement chrome). -->
			<section class="space-y-3">
				{@render fields()}
				{#if pickedId && !showForm && ctx.deleteTracker}
					<div class="flex justify-start pt-1">
						<Button
							variant="ghost"
							size="sm"
							class="text-destructive hover:text-destructive"
							onclick={del}
						>
							<Trash2 class="size-3.5" /> Delete
						</Button>
					</div>
				{/if}
			</section>
		{:else}
			<!-- Which tracker -->
			<section class="space-y-2">
				<span class="text-xs font-medium text-muted-foreground">Tracker</span>
				<div class="flex flex-wrap gap-2">
					{#if trackers === undefined}
						<span class="text-sm text-muted-foreground">Loading…</span>
					{:else}
						{#each trackers as t (t.id)}
							<button
								type="button"
								class={cn(
									'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors',
									pickedId === t.id && !showForm
										? 'border-primary bg-primary/10'
										: 'text-muted-foreground hover:bg-muted/60'
								)}
								onclick={() => ((showForm = false), (pickedId = t.id))}
							>
								<span>{t.emoji ?? '📊'}</span>
								<span class="max-w-[10rem] truncate">{t.name}</span>
							</button>
						{/each}
					{/if}
					<button
						type="button"
						class={cn(
							'flex items-center gap-1 rounded-full border border-dashed px-3 py-1.5 text-sm transition-colors hover:bg-muted/60',
							showForm ? 'border-primary text-primary' : 'text-muted-foreground'
						)}
						onclick={startNew}
					>
						<Plus class="size-3.5" /> New
					</button>
				</div>
			</section>

			<!-- New tracker form -->
			{#if showForm}
				<section class="space-y-3 rounded-xl border bg-muted/30 p-3">
					{@render fields()}
				</section>
			{/if}

			{#if pickedId && picked && !showForm}
				<!-- How it shows here -->
				<section class="space-y-2">
					<span class="text-xs font-medium text-muted-foreground">Show it as</span>
					<div class="flex gap-1.5">
						{#each VIEWS as vw (vw.v)}
							<button
								type="button"
								class={cn(
									'flex flex-1 flex-col items-center gap-1 rounded-lg border py-2 text-xs transition-colors',
									view === vw.v
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted/60'
								)}
								onclick={() => (view = vw.v)}
							>
								<vw.icon class="size-4" />
								{vw.l}
							</button>
						{/each}
					</div>
					<div class="flex gap-1.5">
						{#each SPANS as sp (sp.v)}
							<button
								type="button"
								class={cn(
									'flex-1 rounded-lg border py-1.5 text-xs transition-colors',
									span === sp.v
										? 'border-primary bg-primary/10 text-primary'
										: 'text-muted-foreground hover:bg-muted/60'
								)}
								onclick={() => (span = sp.v)}>{sp.l}</button
							>
						{/each}
					</div>
				</section>

				<!-- Edit this tracker's details -->
				<Collapsible.Root bind:open={settingsOpen}>
					<Collapsible.Trigger
						class="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/60"
					>
						<span class="flex-1 text-left">Tracker details</span>
						<ChevronDown
							class="size-4 text-muted-foreground transition-transform {settingsOpen
								? 'rotate-180'
								: ''}"
						/>
					</Collapsible.Trigger>
					<Collapsible.Content>
						<div class="space-y-3 pt-3">
							{@render fields()}
							<div class="flex justify-between pt-1">
								<Button
									variant="ghost"
									size="sm"
									class="text-destructive hover:text-destructive"
									onclick={del}
								>
									<Trash2 class="size-3.5" /> Delete
								</Button>
							</div>
						</div>
					</Collapsible.Content>
				</Collapsible.Root>
			{/if}
		{/if}

		{#if saveError}<p class="text-sm text-destructive" role="alert">{saveError}</p>{/if}

		<div class="flex justify-end gap-2 pt-1">
			<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
			<Form.Button disabled={$submitting || (!pickedId && !showForm)}>Save</Form.Button>
		</div>
	</form>
</ResponsiveModal>

<GroupManager bind:open={groupsOpen} {ctx} />
