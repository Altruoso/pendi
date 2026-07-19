<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import { toast } from 'svelte-sonner';
	import type {
		CreatePursuitRequest,
		OnboardingProfile,
		Rhythm,
		RhythmCategory,
		RhythmSuggestion
	} from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import LifeSection from '$lib/components/life-section.svelte';
	import { Check, Clock, Flag, Pencil, Plus, Sparkles, Trash2, X } from '@lucide/svelte';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import { lifeSignal } from '$lib/life-signal.svelte.js';
	import RhythmEditor from '$lib/components/rhythm-editor.svelte';
	import PursuitEditor from './pursuit-editor.svelte';
	import TrackerMiniView from '$lib/components/tracker-mini-view.svelte';
	import { trackerState } from '$lib/tracker-state.svelte.js';

	// The Rhythms shelf: things you like coming back to, tracked by when you last
	// did them. The "Suggest" button ranks what's gone quiet (deterministic —
	// works with no AI key) and seeds from amenities/practices you already have.
	// Warm and optional: never a chore list, never guilt.
	let { profile }: { profile: OnboardingProfile } = $props();

	let rhythms = $state<Rhythm[]>([]);
	let loaded = $state(false);
	let suggestions = $state<RhythmSuggestion[]>([]);
	let suggesting = $state(false);
	let suggested = $state(false);
	let sectionOpen = $state(false);
	let editorOpen = $state(false);
	let editing = $state<Rhythm | null>(null);
	let pursuitOpen = $state(false);
	let pursuitPrefill = $state<Partial<CreatePursuitRequest> | null>(null);

	// LOCAL calendar day, never a UTC slice: the "Did it" counter and the tracker
	// heatmap both bucket by the user's local day, so `toISOString()` would drop an
	// evening tick onto tomorrow's cell (or hide it) for anyone west of UTC.
	const today = (): string => {
		const d = new Date();
		const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
		return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	};

	const CATEGORY_LABEL: Record<RhythmCategory, string> = {
		chore: 'Chore',
		hobby: 'Hobby',
		play: 'Play',
		movement: 'Movement',
		social: 'Social',
		selfcare: 'Self-care',
		outdoor: 'Outdoors',
		other: 'Other'
	};

	const active = $derived(rhythms.filter((r) => !r.archived));

	function lastDoneLabel(r: Rhythm): string {
		if (!r.lastDoneAt) return 'not logged yet';
		const d = Math.max(0, Math.round((Date.parse(today()) - Date.parse(r.lastDoneAt)) / 86400000));
		if (d === 0) return 'today';
		if (d === 1) return 'yesterday';
		if (d < 14) return `${d} days ago`;
		if (d < 60) return `${Math.round(d / 7)} weeks ago`;
		return `${Math.round(d / 30)} months ago`;
	}

	async function load() {
		try {
			rhythms = await api.getRhythms();
		} catch {
			/* empty list renders the invitation */
		} finally {
			loaded = true;
		}
	}

	onMount(load);

	// AI mutations land without a reload: the chat bumps the life-signal once
	// per turn naming the anchors it touched.
	let seenSignal = lifeSignal.version;
	$effect(() => {
		const v = lifeSignal.version;
		if (v === seenSignal) return;
		seenSignal = v;
		if (lifeSignal.kinds.includes('rhythm')) void load();
	});

	// A chat card's "Edit in form" files a life-intent; consume it once the
	// list is in (not before — consuming is one-shot) and open the same editor
	// the row's pencil does. A stale id/label just swallows the intent.
	$effect(() => {
		if (!lifeIntent.current || !loaded) return;
		const req = consumeLifeIntent('rhythm');
		if (!req) return;
		const target =
			rhythms.find((r) => r.id === req.entityId) ??
			rhythms.find((r) => r.label.toLowerCase() === req.label?.toLowerCase());
		if (target) openEdit(target);
	});

	function openCreate() {
		editing = null;
		editorOpen = true;
	}
	function openEdit(r: Rhythm) {
		editing = r;
		editorOpen = true;
	}

	function onSaved(r: Rhythm) {
		rhythms = rhythms.some((x) => x.id === r.id)
			? rhythms.map((x) => (x.id === r.id ? r : x))
			: [...rhythms, r];
	}

	// An explicit "Did it" tick, not a metadata edit: it always adds one to today's
	// count, so a rhythm you do several times in a day is logged each time (the
	// heatmap shows the real count). `updateRhythm` would only move the date and a
	// same-day re-mark wouldn't register.
	async function markDone(r: Rhythm) {
		try {
			const updated = await api.tickRhythm(r.id, today());
			onSaved(updated);
			suggestions = suggestions.filter((s) => s.rhythmId !== r.id);
			// Drop just THIS rhythm's cached ambient series so its streak mini shows the
			// fresh tick; other rows' minis keep their cache (no blanket refetch).
			trackerState.invalidateSignal('rhythm', r.id);
			toast.success(`Nice, ${r.label} marked done.`);
		} catch {
			toast.error("Couldn't update that.");
		}
	}

	async function remove(r: Rhythm) {
		try {
			await api.deleteRhythm(r.id);
			rhythms = rhythms.filter((x) => x.id !== r.id);
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	async function suggest() {
		suggesting = true;
		sectionOpen = true; // the picks land in the body; make sure they're in view

		try {
			const res = await api.getRhythmSuggestions(today());
			suggestions = res.suggestions;
			suggested = true;
		} catch (err) {
			if (!(err instanceof ServerRequiredError)) toast.error("Couldn't fetch suggestions.");
		} finally {
			suggesting = false;
		}
	}

	/** A seeded amenity/practice suggestion has no Rhythm yet — create it so
	 *  "Did it" can reset the clock later. */
	async function ensureRhythm(s: RhythmSuggestion): Promise<Rhythm | null> {
		if (s.rhythmId) return rhythms.find((r) => r.id === s.rhythmId) ?? null;
		try {
			const created = await api.createRhythm({
				label: s.label,
				category: s.category,
				amenityLabel: s.amenityLabel,
				tags: [],
				archived: false
			});
			onSaved(created);
			return created;
		} catch {
			toast.error("Couldn't start tracking that.");
			return null;
		}
	}

	// Category → a sensible event seed for "Plan it today".
	const EVENT_PREFILL: Record<RhythmCategory, { kind: string; act: string }> = {
		chore: { kind: 'personal', act: 'other' },
		hobby: { kind: 'personal', act: 'leisure' },
		play: { kind: 'personal', act: 'leisure' },
		movement: { kind: 'movement', act: 'movement' },
		outdoor: { kind: 'movement', act: 'movement' },
		social: { kind: 'connection', act: 'leisure' },
		selfcare: { kind: 'rest', act: 'rest' },
		other: { kind: 'personal', act: 'leisure' }
	};

	async function planToday(s: RhythmSuggestion) {
		await ensureRhythm(s);
		const pf = EVENT_PREFILL[s.category];
		// resolve('/') handles the base path; the query carries the prefill. Cast
		// mirrors use-synced-tab — a resolved path plus a query is still resolved.
		const target =
			`${resolve('/')}?plan=${encodeURIComponent(s.label)}&kind=${pf.kind}&act=${pf.act}` as ResolvedPathname;
		void goto(target);
	}

	async function makePursuit(s: RhythmSuggestion) {
		await ensureRhythm(s);
		pursuitPrefill = { title: s.label };
		pursuitOpen = true;
	}

	function dismiss(s: RhythmSuggestion) {
		suggestions = suggestions.filter((x) => x !== s);
	}

	function onPursuitSaved(title: string) {
		suggestions = suggestions.filter((s) => s.label !== title);
	}
</script>

<LifeSection
	icon={Clock}
	title="Rhythms"
	subtitle="Things you like coming back to. Pendi nudges what's gone quiet."
	count={active.length}
	bind:open={sectionOpen}
>
	{#snippet actions()}
		<div class="flex items-center gap-1.5">
			<Button variant="ghost" size="sm" disabled={suggesting} onclick={suggest}>
				<Sparkles class="size-4" />
				{suggesting ? 'Looking…' : 'Suggest'}
			</Button>
			<Button variant="outline" size="sm" onclick={openCreate}>
				<Plus class="size-4" /> Add
			</Button>
		</div>
	{/snippet}

	<div class="space-y-4">
		<!-- Suggestions -->
		{#if suggestions.length}
			<div class="space-y-2">
				<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Worth picking up
				</p>
				{#each suggestions as s (s.label)}
					<div class="rounded-xl border border-dashed p-3">
						<p class="text-sm">{s.reason}</p>
						<div class="mt-2 flex flex-wrap items-center gap-2">
							<Button
								variant="outline"
								size="sm"
								class="h-7 gap-1.5 px-2.5"
								onclick={() => planToday(s)}
							>
								<Clock class="size-3.5" /> Plan it today
							</Button>
							<Button
								variant="ghost"
								size="sm"
								class="h-7 gap-1.5 px-2.5"
								onclick={() => makePursuit(s)}
							>
								<Flag class="size-3.5" /> Make it a pursuit
							</Button>
							<button
								type="button"
								class="ml-auto shrink-0 rounded-md p-1 text-muted-foreground hover:text-foreground"
								aria-label="Not now"
								onclick={() => dismiss(s)}
							>
								<X class="size-3.5" />
							</button>
						</div>
					</div>
				{/each}
			</div>
		{:else if suggested}
			<p class="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
				Nothing's gone quiet right now. You're keeping up beautifully; check back another day.
			</p>
		{/if}

		<!-- The tracked list -->
		{#if !loaded}
			<div class="space-y-2">
				<div class="h-14 animate-pulse rounded-xl bg-muted"></div>
				<div class="h-14 animate-pulse rounded-xl bg-muted"></div>
			</div>
		{:else if active.length}
			<div class="space-y-2">
				{#each active as r (r.id)}
					<div class="flex items-center gap-2.5 rounded-xl border p-3">
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{r.label}</p>
							<p class="text-xs text-muted-foreground">
								{CATEGORY_LABEL[r.category]} · {lastDoneLabel(r)}
							</p>
							<div class="mt-1.5 max-w-[10rem]">
								<TrackerMiniView
									system="rhythm"
									metric="done"
									signalRef={r.id}
									unit="times"
									windowDays={30}
									variant="streak"
								/>
							</div>
						</div>
						<Button
							variant="ghost"
							size="sm"
							class="h-7 gap-1.5 px-2.5"
							title="Mark done today"
							onclick={() => markDone(r)}
						>
							<Check class="size-3.5" /> Did it
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							class="shrink-0 text-muted-foreground hover:text-foreground"
							aria-label="Edit {r.label}"
							onclick={() => openEdit(r)}
						>
							<Pencil class="size-4" />
						</Button>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							class="shrink-0 text-muted-foreground hover:text-destructive"
							aria-label="Remove {r.label}"
							onclick={() => remove(r)}
						>
							<Trash2 class="size-4" />
						</Button>
					</div>
				{/each}
			</div>
		{:else}
			<div class="rounded-xl border border-dashed p-6 text-center">
				<Clock class="mx-auto size-6 text-muted-foreground" />
				<p class="mt-2 text-sm text-muted-foreground">
					Nothing tracked yet. Add the things you'd hate to let slide (tidying your desk, the
					console gathering dust, the hobby you miss), and Pendi will keep a gentle eye out.
				</p>
			</div>
		{/if}
	</div>
</LifeSection>

<RhythmEditor bind:open={editorOpen} rhythm={editing} {onSaved} />

<PursuitEditor
	bind:open={pursuitOpen}
	prefill={pursuitPrefill}
	goals={profile.goals}
	onSaved={(p) => onPursuitSaved(p.title)}
/>
