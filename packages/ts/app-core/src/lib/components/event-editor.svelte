<script lang="ts">
	import { z } from 'zod';
	import {
		TimeKind,
		ActivityType,
		ClockTime,
		DEFAULT_NOTIFY_LEAD_MIN,
		type NatureTag,
		type PlanBlock,
		type TaskAppeal
	} from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import * as Collapsible from '@pendi/ui/collapsible';
	import * as Form from '@pendi/ui/form';
	import * as Select from '@pendi/ui/select';
	import { Input } from '@pendi/ui/input';
	import TimeField from '@pendi/ui/time-field';
	import DurationField from '@pendi/ui/duration-field';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import TimeRangeReadout, { formatClockRange } from '@pendi/ui/time-range-readout';
	import ConfirmDialog from '@pendi/ui/confirm-dialog';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import { Button } from '@pendi/ui/button';
	import { ChevronDown } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { formatClock, isHour12 } from '$lib/time-format.js';
	import { api } from '$lib/api.js';
	import Time from '$lib/components/time.svelte';
	import {
		addOneTime,
		addRecurring,
		editAll,
		editThisDay,
		removeAll,
		removeThisDay,
		fieldsOf,
		hhmm,
		type EventFields,
		type Weekday
	} from '$lib/events.js';

	let {
		open = $bindable(false),
		date,
		block = null,
		defaultStartMin = 540,
		prefill = null,
		sleep = null,
		wake = null,
		dayBlocks = [],
		onsaved,
		onEdited,
		onRemove
	}: {
		open?: boolean;
		date: string;
		block?: PlanBlock | null;
		defaultStartMin?: number;
		/** Seed a fresh add (e.g. "Plan it today" from a rhythm) — title + kind. */
		prefill?: {
			title?: string;
			kind?: TimeKind;
			activityType?: ActivityType;
			natures?: NatureTag[];
		} | null;
		/** The user's usual sleep time ("HH:mm") — powers the gentle past-wind-down note. */
		sleep?: string | null;
		/** The user's usual wake ("HH:mm") — powers the honest "that lands before
		 *  your usual start" note on a nudge. Never a block, only a heads-up. */
		wake?: string | null;
		/** Today's other blocks, so the nudge control can say how many already
		 *  ask for one. Self-regulation the user does, not a ceiling Pendi imposes. */
		dayBlocks?: PlanBlock[];
		onsaved: () => void;
		/** After a this-day edit of an existing block, before the refresh —
		 *  the page mirrors project-block minutes back onto the step's pin. */
		onEdited?: (block: PlanBlock, fields: EventFields) => Promise<void> | void;
		/** Route a this-day remove through the page's Undo-toast path (the same
		 *  one the timeline × uses) so it's reversible from here too. */
		onRemove?: (block: PlanBlock) => Promise<void> | void;
	} = $props();

	const EventForm = z.object({
		title: z.string().min(1, 'Give it a title'),
		kind: TimeKind,
		activityType: ActivityType,
		start: ClockTime,
		durationMin: z.number().int().min(5).max(1440),
		goal: z.string().optional()
	});

	// Warm labels over enum dumps (DESIGN.md → Forms): the select speaks
	// Pendi, the value stays the engine's.
	const KINDS: { v: TimeKind; l: string }[] = [
		{ v: 'work', l: 'Work & obligations' },
		{ v: 'personal', l: 'Personal time' },
		{ v: 'connection', l: 'With people' },
		{ v: 'movement', l: 'Movement' },
		{ v: 'rest', l: 'Rest' },
		{ v: 'break', l: 'Break' }
	];
	const ACTS: { v: ActivityType; l: string }[] = [
		{ v: 'focus', l: 'Deep focus — the mind at work' },
		{ v: 'movement', l: 'Physical — the body at work' },
		{ v: 'leisure', l: 'Leisure — restorative play' },
		{ v: 'rest', l: 'Rest — winding down' },
		{ v: 'break', l: 'Break' },
		{ v: 'other', l: 'Other' }
	];
	const NATURES: { v: NatureTag; l: string; d: string }[] = [
		{ v: 'personal', l: 'For me', d: 'your own time' },
		{ v: 'social', l: 'With people', d: 'counts as social time' },
		{ v: 'obligation', l: 'An obligation', d: 'owed — under your ceiling' },
		{ v: 'leisure', l: 'Leisure', d: 'restorative play, not effort' }
	];
	let natures = $state<NatureTag[]>([]);
	function toggleNature(tag: NatureTag) {
		natures = natures.includes(tag) ? natures.filter((t) => t !== tag) : [...natures, tag];
	}
	// How THIS task sits with them — per-task, their call, never assumed from
	// the category (docs/ATTENTION_STYLE.md). Tap again to clear.
	const APPEALS: { v: TaskAppeal; l: string; d: string }[] = [
		{ v: 'dread', l: 'Not my thing', d: 'gets a tiny first step and honest padding' },
		{ v: 'love', l: 'Love it', d: 'gets landing room after it, never a start-small nudge' }
	];
	let appeal = $state<TaskAppeal | undefined>(undefined);
	function toggleAppeal(v: TaskAppeal) {
		appeal = appeal === v ? undefined : v;
	}
	// A nudge shortly before this one starts. Per-block on purpose: the
	// notification category is off by default AND every block starts unmarked,
	// so Pendi only ever speaks up about the handful of things the person
	// actually asked it to hold for them. Never a default, never all of them.
	const LEADS = [
		{ v: 5, l: '5 min' },
		{ v: 10, l: '10 min' },
		{ v: 15, l: '15 min' },
		{ v: 30, l: '30 min' },
		{ v: 60, l: '1 hour' }
	];
	let notifyAtStart = $state(false);
	let notifyLeadMin = $state(DEFAULT_NOTIFY_LEAD_MIN);
	// Is the CATEGORY on? The nudge is per block, but the category gates all of
	// them, so pointing at settings is only useful for someone who has not
	// turned it on. Loaded lazily and never blocking: unknown reads as on, so a
	// failed fetch cannot nag someone who is already set up.
	let categoryOn = $state<boolean | null>(null);
	$effect(() => {
		if (!open || categoryOn !== null) return;
		void api
			.getNotificationPrefs()
			.then((p) => (categoryOn = p.planBlocks))
			.catch(() => (categoryOn = true));
	});

	// Select speaks strings; the wire wants minutes. An unparseable value falls
	// back to the default rather than writing NaN into the plan.
	function setLead(v: string) {
		const n = Number(v);
		notifyLeadMin = Number.isFinite(n) ? n : DEFAULT_NOTIFY_LEAD_MIN;
	}

	const WEEKDAYS: { v: Weekday; l: string }[] = [
		{ v: 'MO', l: 'Mon' },
		{ v: 'TU', l: 'Tue' },
		{ v: 'WE', l: 'Wed' },
		{ v: 'TH', l: 'Thu' },
		{ v: 'FR', l: 'Fri' },
		{ v: 'SA', l: 'Sat' },
		{ v: 'SU', l: 'Sun' }
	];

	let repeat = $state<'once' | 'repeat'>('once'); // add mode
	let scope = $state<'day' | 'all'>('day'); // edit mode (recurring)
	let days = $state<Weekday[]>(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);
	let busy = $state(false);

	// The quick path is title → time → save; category, character, tags, appeal, and
	// goal live one tap away in "More about this time" (the Life-tab collapsible
	// pattern), with a compact readback on the trigger so what's set stays legible.
	let moreOpen = $state(false);
	const moreSummary = $derived.by(() => {
		const parts: string[] = [];
		const kind = KINDS.find((k) => k.v === $formData.kind)?.l;
		if (kind) parts.push(kind);
		const act = ACTS.find((a) => a.v === $formData.activityType)?.l.split(' — ')[0];
		if (act) parts.push(act);
		if (natures.length) parts.push(`+${natures.length} tag${natures.length > 1 ? 's' : ''}`);
		if (appeal) parts.push(APPEALS.find((a) => a.v === appeal)?.l ?? '');
		if ($formData.goal) parts.push('goal');
		if (notifyAtStart) parts.push('nudge');
		return parts.join(' · ');
	});

	// Do-the-math (issue #157): the form performs the start+duration arithmetic
	// and surfaces it live — between the inputs and on the CTA — instead of
	// leaving "when does this end?" to mental reconstruction.
	const DURATION_PICKS = [
		{ value: '15', label: '15m' },
		{ value: '30', label: '30m' },
		{ value: '45', label: '45m' },
		{ value: '60', label: '1h' },
		{ value: '90', label: '90m' }
	];
	const toMin = (hm?: string | null): number | null => {
		const m = /^(\d{1,2}):(\d{2})/.exec(hm ?? '');
		return m ? Number(m[1]) * 60 + Number(m[2]) : null;
	};
	const hour12 = $derived(isHour12());

	// How many OTHER blocks today already ask for a nudge. Purely informational:
	// per-block consent IS the design, so Pendi never caps this. It just makes
	// the running total visible so the person can self-regulate rather than
	// having a ceiling imposed on a choice they keep making deliberately.
	const otherNudges = $derived(
		dayBlocks.filter((b) => b.notifyAtStart && b.uid !== block?.uid).length
	);

	/** Is this minute-of-day inside the user's usual night? The complement of
	 *  the waking band, wrapping midnight for a past-midnight bedtime. */
	function inUsualNight(min: number): boolean {
		const w = toMin(wake);
		const s = toMin(sleep);
		if (w == null || s == null || w === s) return false;
		return w < s ? min < w || min >= s : min < w && min >= s;
	}

	// Where the nudge actually lands. This is the honest replacement for the
	// server-side waking-band filter that used to DROP such nudges: reaching
	// that queue takes three deliberate acts, so the consequence belongs here
	// at the point of consent, as a heads-up that never blocks, rather than in
	// a queue nobody can see.
	const nudgeAt = $derived.by(() => {
		const startMin = toMin($formData.start);
		if (startMin == null) return null;
		return (((startMin - notifyLeadMin) % 1440) + 1440) % 1440;
	});
	const nudgeInNight = $derived(nudgeAt !== null && inUsualNight(nudgeAt));
	const span = $derived.by(() => {
		const startMin = toMin($formData.start);
		const durationMin = Number($formData.durationMin);
		return startMin != null && Number.isInteger(durationMin) && durationMin >= 5
			? { startMin, durationMin }
			: null;
	});
	const rangeLabel = $derived(
		span ? formatClockRange(span.startMin, span.durationMin, hour12) : null
	);
	const pastSleep = $derived.by(() => {
		if (!span) return false;
		const s = toMin(sleep);
		if (s == null) return false;
		// A before-noon bedtime means past midnight.
		const sleepAbs = s < 720 ? s + 1440 : s;
		return span.startMin + span.durationMin > sleepAbs;
	});

	const form = superForm(defaults(zod4(EventForm)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		validators: zod4Client(EventForm),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			const fields = {
				title: f.data.title,
				kind: f.data.kind,
				activityType: f.data.activityType,
				start: f.data.start,
				durationMin: Number(f.data.durationMin),
				goal: f.data.goal || undefined,
				natures: natures.length ? natures : undefined,
				appeal,
				notifyAtStart,
				notifyLeadMin: notifyAtStart ? notifyLeadMin : undefined
			};
			busy = true;
			try {
				if (!block) {
					if (repeat === 'repeat') await addRecurring(date, fields, days);
					else await addOneTime(date, fields);
				} else if (block.recurring && scope === 'all') {
					await editAll(date, block, fields, days);
				} else {
					await editThisDay(date, block, fields);
					await onEdited?.(block, fields);
				}
				open = false;
				onsaved();
				toast.success(block ? 'Event updated' : 'Event added');
			} catch {
				toast.error("Couldn't save that change.");
			} finally {
				busy = false;
			}
		}
	});
	const { form: formData, enhance, submitting } = form;

	// Repopulate whenever the dialog opens (for a block or a fresh add).
	$effect(() => {
		if (!open) return;
		const f = block
			? fieldsOf(block)
			: {
					title: prefill?.title ?? '',
					kind: prefill?.kind ?? ('personal' as TimeKind),
					activityType: prefill?.activityType ?? ('leisure' as ActivityType),
					// Seeded from whatever proposed this block. The register is the
					// person's declaration, so a session proposed for a project they
					// called leisure must arrive tagged that way — otherwise the
					// saved block reads as unstated and picks up a clock time.
					natures: prefill?.natures,
					start: hhmm(defaultStartMin),
					durationMin: 45,
					goal: undefined
				};
		$formData.title = f.title;
		$formData.kind = f.kind;
		$formData.activityType = f.activityType;
		$formData.start = f.start;
		$formData.durationMin = f.durationMin;
		$formData.goal = f.goal ?? '';
		natures = f.natures ?? [];
		appeal = f.appeal;
		notifyAtStart = f.notifyAtStart ?? false;
		notifyLeadMin = f.notifyLeadMin ?? DEFAULT_NOTIFY_LEAD_MIN;
		repeat = 'once';
		scope = 'day';
		days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
		moreOpen = false;
	});

	function toggleDay(d: Weekday) {
		days = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
	}

	let confirmAllOpen = $state(false);

	// This-day removes ride the page's Undo-toast path when it's provided, so
	// deleting from the editor is exactly as reversible as the timeline ×.
	async function removeThis() {
		if (!block) return;
		if (onRemove) {
			open = false;
			await onRemove(block);
			return;
		}
		busy = true;
		try {
			await removeThisDay(date, block);
			open = false;
			onsaved();
			toast.success('Event removed');
		} catch {
			toast.error("Couldn't remove that event.");
		} finally {
			busy = false;
		}
	}

	// The all-days wipe is the one irreversible remove here — it goes through
	// the loss-framed confirm, never a single silent tap.
	async function removeEverywhere() {
		if (!block) return;
		busy = true;
		try {
			await removeAll(date, block);
			open = false;
			onsaved();
			toast.success(`Removed "${block.title}" from all days`);
		} catch {
			toast.error("Couldn't remove that event.");
		} finally {
			busy = false;
		}
	}

	const showDays = $derived(
		(!block && repeat === 'repeat') || (block?.recurring && scope === 'all')
	);
</script>

<ResponsiveModal
	bind:open
	headed
	title={block ? 'Edit event' : 'Add event'}
	class="px-5 sm:max-w-md"
>
	<form method="POST" use:enhance class="space-y-4">
		<Form.Field {form} name="title">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Title</Form.Label>
					<Input {...props} bind:value={$formData.title} placeholder="What is it?" />
				{/snippet}
			</Form.Control>
			<Form.FieldErrors />
		</Form.Field>

		<div class="grid grid-cols-2 gap-3">
			<Form.Field {form} name="start">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Start</Form.Label>
						<TimeField {...props} bind:value={$formData.start} {hour12} />
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			<Form.Field {form} name="durationMin">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Duration</Form.Label>
						<DurationField
							id={props.id}
							name={props.name}
							min={5}
							max={1440}
							step={5}
							aria-label="Duration in minutes"
							bind:value={
								() => Number($formData.durationMin), (v) => ($formData.durationMin = v ?? 5)
							}
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		</div>

		<SegmentedControl
			size="sm"
			aria-label="Duration quick picks"
			items={DURATION_PICKS}
			bind:value={
				() => String($formData.durationMin),
				(v) => {
					if (v) $formData.durationMin = Number(v);
				}
			}
		/>

		{#if span}
			<TimeRangeReadout startMin={span.startMin} durationMin={span.durationMin} {hour12} />
			{#if pastSleep}
				<p class="text-xs text-muted-foreground">
					This one runs past your usual wind-down (<Time value={sleep ?? ''} />) — fine if tonight's
					different.
				</p>
			{/if}
		{/if}

		<Collapsible.Root bind:open={moreOpen} class="rounded-lg border">
			<Collapsible.Trigger class="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
				<ChevronDown
					class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 {moreOpen
						? ''
						: '-rotate-90'}"
				/>
				<span class="shrink-0 text-sm font-medium">More about this time</span>
				{#if moreSummary}
					<span class="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
						{moreSummary}
					</span>
				{/if}
			</Collapsible.Trigger>
			<Collapsible.Content class="space-y-4 px-3 pb-3 pt-1">
				<div class="grid grid-cols-2 gap-3">
					<div class="space-y-1">
						<Label>Counts as</Label>
						<Select.Root type="single" bind:value={$formData.kind}>
							<Select.Trigger class="w-full min-w-0">
								<span class="truncate">{KINDS.find((k) => k.v === $formData.kind)?.l}</span>
							</Select.Trigger>
							<Select.Content>
								{#each KINDS as k (k.v)}
									<Select.Item value={k.v} label={k.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					</div>
					<div class="space-y-1">
						<Label>Its character</Label>
						<Select.Root type="single" bind:value={$formData.activityType}>
							<Select.Trigger class="w-full min-w-0">
								<span class="truncate">{ACTS.find((a) => a.v === $formData.activityType)?.l}</span>
							</Select.Trigger>
							<Select.Content>
								{#each ACTS as a (a.v)}
									<Select.Item value={a.v} label={a.l} />
								{/each}
							</Select.Content>
						</Select.Root>
					</div>
				</div>

				<div class="space-y-1">
					<Label
						title="A funeral is with people plus an obligation; a watch party adds leisure. The balance lenses read these."
					>
						Nature tags <span class="font-normal text-muted-foreground">(combine freely)</span>
					</Label>
					<div class="flex flex-wrap gap-1.5">
						{#each NATURES as n (n.v)}
							{@const on = natures.includes(n.v)}
							<button
								type="button"
								title={n.d}
								aria-pressed={on}
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								onclick={() => toggleNature(n.v)}
							>
								{n.l}
							</button>
						{/each}
					</div>
				</div>

				<div class="space-y-1">
					<Label
						title="Unset means Pendi reads the task's own signals (interest, tags) instead of assuming."
					>
						How is this one for you? <span class="font-normal text-muted-foreground"
							>(optional)</span
						>
					</Label>
					<div class="flex flex-wrap gap-1.5">
						{#each APPEALS as a (a.v)}
							{@const on = appeal === a.v}
							<button
								type="button"
								title={a.d}
								aria-pressed={on}
								class="rounded-full border px-2.5 py-1 text-xs transition-colors {on
									? 'border-primary/50 bg-primary/10 font-medium'
									: 'text-muted-foreground hover:bg-muted'}"
								onclick={() => toggleAppeal(a.v)}
							>
								{a.l}
							</button>
						{/each}
					</div>
					{#if appeal === 'dread'}
						<p class="text-xs text-muted-foreground">
							Gets a tiny first step and honest padding; near a deadline, no nudge at all.
						</p>
					{:else if appeal === 'love'}
						<p class="text-xs text-muted-foreground">
							Gets landing room after it, with the meals and wind-down behind it guarded.
						</p>
					{/if}
				</div>

				<div class="space-y-1">
					<Label>Goal (optional)</Label>
					<Input bind:value={$formData.goal} placeholder="e.g. piano, games" />
				</div>

				<div class="space-y-2 border-t pt-3">
					<div class="flex items-start justify-between gap-3">
						<div class="min-w-0 space-y-0.5">
							<Label for="notify-at-start">Nudge me before it starts</Label>
							<p class="text-xs text-muted-foreground">
								Just this one. Nothing else on your day sends a nudge unless you ask it to.
							</p>
						</div>
						<Switch id="notify-at-start" bind:checked={notifyAtStart} />
					</div>
					{#if notifyAtStart}
						<div class="space-y-1">
							<Label for="notify-lead">How much of a head start?</Label>
							<Select.Root type="single" value={String(notifyLeadMin)} onValueChange={setLead}>
								<Select.Trigger id="notify-lead" class="w-full min-w-0">
									<span class="truncate">
										{LEADS.find((l) => l.v === notifyLeadMin)?.l ?? `${notifyLeadMin} min`}
									</span>
								</Select.Trigger>
								<Select.Content>
									{#each LEADS as l (l.v)}
										<Select.Item value={String(l.v)} label={l.l} />
									{/each}
								</Select.Content>
							</Select.Root>
						</div>
						{#if nudgeInNight && nudgeAt !== null}
							<!-- Say it plainly and let them have it. Pendi does not overrule a
							     choice made this deliberately; it just makes sure it was not an
							     accident. -->
							<p class="text-xs text-muted-foreground">
								That lands at {formatClock(nudgeAt, hour12)}, outside your usual
								{formatClock(toMin(wake) ?? 0, hour12)} to {formatClock(toMin(sleep) ?? 0, hour12)} day.
								Pendi will still nudge you.
							</p>
						{/if}
						{#if otherNudges > 0}
							<p class="text-xs text-muted-foreground">
								{otherNudges === 1
									? '1 other block today will nudge you.'
									: `${otherNudges} other blocks today will nudge you.`}
							</p>
						{/if}
						{#if categoryOn === false}
							<p class="text-xs text-muted-foreground">
								Turn on Plan blocks in notification settings for this to reach you.
							</p>
						{/if}
					{/if}
				</div>
			</Collapsible.Content>
		</Collapsible.Root>

		<!-- Repeat (add) / scope (edit a recurring event) -->
		{#if !block}
			<div class="flex gap-2">
				<Button
					type="button"
					variant={repeat === 'once' ? 'default' : 'outline'}
					size="sm"
					onclick={() => (repeat = 'once')}>One-time</Button
				>
				<Button
					type="button"
					variant={repeat === 'repeat' ? 'default' : 'outline'}
					size="sm"
					onclick={() => (repeat = 'repeat')}>Repeats</Button
				>
			</div>
		{:else if block.recurring}
			<div class="flex gap-2">
				<Button
					type="button"
					variant={scope === 'day' ? 'default' : 'outline'}
					size="sm"
					onclick={() => (scope = 'day')}>This day</Button
				>
				<Button
					type="button"
					variant={scope === 'all' ? 'default' : 'outline'}
					size="sm"
					onclick={() => (scope = 'all')}>All upcoming</Button
				>
			</div>
		{/if}

		{#if showDays}
			<div class="flex flex-wrap gap-1.5">
				{#each WEEKDAYS as d (d.v)}
					<button
						type="button"
						onclick={() => toggleDay(d.v)}
						class={'rounded-full border px-3 py-1 text-xs transition-colors ' +
							(days.includes(d.v)
								? 'border-primary bg-primary text-primary-foreground'
								: 'bg-muted text-muted-foreground hover:bg-muted/70')}
					>
						{d.l}
					</button>
				{/each}
			</div>
		{/if}

		<Form.Button disabled={$submitting || busy} class="w-full">
			{#if rangeLabel}
				{block ? 'Save' : 'Add event'} · {rangeLabel}
			{:else}
				{block ? 'Save changes' : 'Add event'}
			{/if}
		</Form.Button>
	</form>

	{#if block}
		<div class="mt-2 flex flex-wrap gap-2 border-t pt-3">
			<Button
				type="button"
				variant="ghost"
				size="sm"
				class="text-destructive"
				disabled={busy}
				onclick={() => void removeThis()}
			>
				{block.recurring ? 'Remove this day' : 'Delete'}
			</Button>
			{#if block.recurring}
				<Button
					type="button"
					variant="ghost"
					size="sm"
					class="text-destructive"
					disabled={busy}
					onclick={() => (confirmAllOpen = true)}
				>
					Remove from all days
				</Button>
			{/if}
		</div>
	{/if}
</ResponsiveModal>

{#if block}
	<ConfirmDialog
		bind:open={confirmAllOpen}
		destructive
		title={`Remove “${block.title}” from every upcoming day?`}
		description="This clears every upcoming instance. If it's just this one, “Remove this day” keeps the rest."
		confirmLabel="Remove from all days"
		cancelLabel="Keep it"
		onConfirm={() => void removeEverywhere()}
	/>
{/if}
