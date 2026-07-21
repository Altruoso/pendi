<script lang="ts">
	/**
	 * Add or edit a project's RECURRING work — the standing weekly changelog, the
	 * review that comes round every fortnight, invites going out every Monday.
	 *
	 * Not a step, and the difference is structural rather than cosmetic: the whole
	 * scheduling apparatus assumes a step is a finite effort bucket
	 * (`capacityFill` terminates on remaining effort reaching zero, the CCPM
	 * buffer sums per-step safety, CPM float is meaningless without a finish), so
	 * unbounded work modelled as a step poisons all four. This is a standing
	 * charge on capacity instead (docs/PROJECTS.md).
	 *
	 * **The "so much time, whenever it suits" form is preselected, on purpose.**
	 * A volume across a period with the days left open beat a weekday-pinned
	 * schedule in the largest field test in the canon (Rai et al. 2022,
	 * N = 9,108). A discriminated union has no first-arm default, so if this form
	 * did not make the choice the one defaulting decision the evidence actually
	 * asked us to spend would be made by omission.
	 *
	 * The word this file is named after never appears in the interface.
	 */
	import type { ProjectCadence, ProjectCadenceRecurrence, Weekday } from '@pendi/types';
	import { cadenceWindowOk } from '@pendi/types';
	import { toast } from 'svelte-sonner';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import DateField from '@pendi/ui/date-field';
	import Notice from '@pendi/ui/notice';
	import DurationField from '@pendi/ui/duration-field';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import WeekdayPicker from '@pendi/ui/weekday-picker';
	import { api } from '$lib/api.js';

	let {
		open = $bindable(false),
		projectId,
		cadence = null,
		onSaved
	}: {
		open?: boolean;
		projectId: string;
		/** null = add; a row = edit. */
		cadence?: ProjectCadence | null;
		onSaved: () => void | Promise<void>;
	} = $props();

	type Shape = ProjectCadenceRecurrence['kind'];
	/** Order is the guidance: the flexible form first, and preselected.
	 *
	 *  Each `d` describes the SHAPE the person is recording, never what Pendi
	 *  does with it. "Pendi finds the days for you" was a flat promise of
	 *  scheduling that docs/PROJECTS.md marks NOT IMPLEMENTED, and it sat on the
	 *  preselected arm, so it was the first thing most people read. */
	const SHAPES: { v: Shape; l: string; d: string }[] = [
		{ v: 'volume', l: 'So much time, whenever it suits', d: 'An amount, with no fixed days.' },
		{ v: 'weekdays', l: 'On certain days', d: 'You pick which days it happens.' },
		{ v: 'interval', l: 'Every so many days', d: 'A steady gap, whatever the weekday.' }
	];

	let shape = $state<Shape>('volume');
	let title = $state('');
	let everyNDays = $state(3);
	let minutesPerPeriod = $state<number | undefined>(120);
	let periodDays = $state(14);
	let days = $state<string[]>(['MO']);
	let minutesPerOccurrence = $state<number | undefined>(45);
	let from = $state<string | undefined>(undefined);
	let to = $state<string | undefined>(undefined);
	let saving = $state(false);

	// Seed each time the modal opens, so a second edit never inherits the first.
	$effect(() => {
		if (!open) return;
		const c = cadence;
		title = c?.title ?? '';
		from = c?.from;
		to = c?.to;
		const r = c?.recurrence;
		shape = r?.kind ?? 'volume';
		minutesPerPeriod = r?.kind === 'volume' ? r.minutesPerPeriod : 120;
		periodDays = r?.kind === 'volume' ? r.periodDays : 14;
		days = r?.kind === 'weekdays' ? [...r.days] : ['MO'];
		minutesPerOccurrence =
			r?.kind === 'weekdays' || r?.kind === 'interval' ? r.minutesPerOccurrence : 45;
		everyNDays = r?.kind === 'interval' ? r.everyNDays : 3;
	});

	const recurrence = $derived.by((): ProjectCadenceRecurrence | null => {
		if (shape === 'volume') {
			if (!minutesPerPeriod || periodDays < 1) return null;
			return { kind: 'volume', minutesPerPeriod, periodDays };
		}
		if (shape === 'weekdays') {
			if (!days.length || !minutesPerOccurrence) return null;
			return { kind: 'weekdays', days: days as Weekday[], minutesPerOccurrence };
		}
		if (!everyNDays || !minutesPerOccurrence) return null;
		return { kind: 'interval', everyNDays, minutesPerOccurrence };
	});

	/** The volume must fit the period. Said here, in the form, rather than left
	 *  for the server to reject: a fortnight does not hold a month of work, and a
	 *  charge bigger than its window is what makes the fill spin. */
	const overfilled = $derived(
		shape === 'volume' && !!minutesPerPeriod && minutesPerPeriod > periodDays * 1440
	);
	const windowOk = $derived(cadenceWindowOk({ from, to }));
	const valid = $derived(!!title.trim() && !!recurrence && !overfilled && windowOk);

	async function save() {
		if (!valid || !recurrence || saving) return;
		saving = true;
		try {
			const common = { title: title.trim(), recurrence };
			if (cadence) {
				// An EXISTING window clears with an explicit `null`. The update is a
				// merge, so an omitted key keeps the stored date — which is why these
				// fields were once un-clearable rather than lyingly clearable. The
				// request shape is nullable now, so the honest control is a working
				// one. `null` only where a date was stored and has been removed;
				// omitted when there was nothing there to erase.
				await api.updateProjectCadence(projectId, cadence.id, {
					...common,
					...(from ? { from } : cadence.from ? { from: null } : {}),
					...(to ? { to } : cadence.to ? { to: null } : {})
				});
			} else {
				await api.addProjectCadence(projectId, {
					projectId,
					...common,
					...(from ? { from } : {}),
					...(to ? { to } : {})
				});
			}
			open = false;
			await onSaved();
		} catch (e) {
			toast.error("Couldn't save that just now.", {
				description: e instanceof Error ? e.message : undefined
			});
		} finally {
			saving = false;
		}
	}
</script>

<ResponsiveModal
	bind:open
	title={cadence ? 'Edit this recurring work' : 'Work that keeps coming round'}
	description="Something with no finish line, like a standing review or a weekly tidy-up."
>
	<div class="space-y-4">
		<!-- Repeated inside the form on purpose: this modal is reachable without
		     the shelf's own notice having been read, and the moment someone is
		     filling the fields is the moment the caveat is worth most. -->
		<Notice>
			<p class="text-xs text-muted-foreground">
				Pendi does not shape your days around this yet, so nothing you set here is taking time from
				them.
			</p>
		</Notice>
		<div class="space-y-1">
			<label class="text-xs text-muted-foreground" for="cad-title">What is it?</label>
			<Input id="cad-title" bind:value={title} maxlength={160} placeholder="The weekly changelog" />
		</div>

		<fieldset class="space-y-2">
			<legend class="text-xs text-muted-foreground">How it comes round</legend>
			<div class="space-y-1.5">
				{#each SHAPES as s (s.v)}
					<button
						type="button"
						class="flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors {shape ===
						s.v
							? 'border-primary/50 bg-primary/5'
							: 'hover:bg-muted/40'}"
						aria-pressed={shape === s.v}
						onclick={() => (shape = s.v)}
					>
						<span class="min-w-0 flex-1">
							<span class="block text-sm font-medium">{s.l}</span>
							<span class="block text-xs text-muted-foreground">{s.d}</span>
						</span>
					</button>
				{/each}
			</div>
		</fieldset>

		{#if shape === 'volume'}
			<div class="grid gap-3 sm:grid-cols-2">
				<div class="space-y-1">
					<span class="text-xs text-muted-foreground">Time to spend</span>
					<DurationField
						bind:value={minutesPerPeriod}
						min={5}
						max={175200}
						step={15}
						aria-label="Time to spend"
					/>
				</div>
				<div class="space-y-1">
					<label class="text-xs text-muted-foreground" for="cad-period">Across every (days)</label>
					<Input id="cad-period" type="number" min="1" max="365" bind:value={periodDays} />
				</div>
			</div>
			{#if overfilled}
				<p class="text-xs text-destructive">That is more time than the stretch holds.</p>
			{/if}
		{:else if shape === 'weekdays'}
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Which days</span>
				<WeekdayPicker bind:value={days} aria-label="Which days" />
			</div>
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Each time</span>
				<DurationField
					bind:value={minutesPerOccurrence}
					min={5}
					max={1440}
					step={5}
					aria-label="Each time"
				/>
			</div>
		{:else}
			<div class="grid gap-3 sm:grid-cols-2">
				<div class="space-y-1">
					<label class="text-xs text-muted-foreground" for="cad-every">Every (days)</label>
					<Input id="cad-every" type="number" min="1" max="365" bind:value={everyNDays} />
				</div>
				<div class="space-y-1">
					<span class="text-xs text-muted-foreground">Each time</span>
					<DurationField
						bind:value={minutesPerOccurrence}
						min={5}
						max={1440}
						step={5}
						aria-label="Each time"
					/>
				</div>
			</div>
		{/if}

		<!-- Clearable on an existing row too, now that the request shape is nullable
		     and `save()` sends the erase. These were withheld while an omitted key
		     silently kept the stored date, on the rule that no control beats a lying
		     one; that was a symptom of the missing null, and the null is here. -->
		<div class="grid gap-3 sm:grid-cols-2">
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Starts (optional)</span>
				<DateField bind:value={from} clearable aria-label="Starts" />
			</div>
			<div class="space-y-1">
				<span class="text-xs text-muted-foreground">Stops (optional)</span>
				<DateField bind:value={to} min={from} clearable aria-label="Stops" />
			</div>
		</div>
		{#if !windowOk}
			<p class="text-xs text-destructive">The stop date comes before the start.</p>
		{/if}
		<p class="text-xs text-muted-foreground">
			Leave both blank and it runs as long as the project does.
		</p>

		<div class="flex justify-end">
			<Button onclick={save} disabled={!valid || saving}>
				{cadence ? 'Save' : 'Add it'}
			</Button>
		</div>
	</div>
</ResponsiveModal>
