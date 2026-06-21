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
	import { Check, Clock, Flag, Pencil, Plus, Sparkles, Trash2, X } from '@lucide/svelte';
	import { api, ServerRequiredError } from '$lib/api.js';
	import RhythmEditor from '$lib/components/rhythm-editor.svelte';
	import PursuitEditor from './pursuit-editor.svelte';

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
	let editorOpen = $state(false);
	let editing = $state<Rhythm | null>(null);
	let pursuitOpen = $state(false);
	let pursuitPrefill = $state<Partial<CreatePursuitRequest> | null>(null);

	const today = (): string => new Date().toISOString().slice(0, 10);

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

	onMount(async () => {
		try {
			rhythms = await api.getRhythms();
		} catch {
			/* empty list renders the invitation */
		} finally {
			loaded = true;
		}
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

	async function markDone(r: Rhythm) {
		try {
			const updated = await api.updateRhythm(r.id, { lastDoneAt: today() });
			onSaved(updated);
			suggestions = suggestions.filter((s) => s.rhythmId !== r.id);
			toast.success(`Nice — ${r.label} marked done.`);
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

<div class="space-y-5">
	<header class="space-y-1">
		<h2 class="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
			<Clock class="size-5 text-primary" /> Rhythms
		</h2>
		<p class="text-sm text-muted-foreground">
			The things you like coming back to — a chore, a console, a hobby. Track when you last did one
			and Pendi will gently surface what's gone quiet. Entirely optional.
		</p>
	</header>

	<div class="flex flex-wrap gap-2">
		<Button variant="outline" size="sm" class="gap-1.5" disabled={suggesting} onclick={suggest}>
			<Sparkles class="size-4" />
			{suggesting ? 'Looking…' : 'Suggest something to pick up'}
		</Button>
		<Button variant="outline" size="sm" class="gap-1.5" onclick={openCreate}>
			<Plus class="size-4" /> Track something
		</Button>
	</div>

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
			Nothing's gone quiet right now — you're keeping up beautifully. Check back another day.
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
					<button
						type="button"
						class="shrink-0 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
						aria-label="Edit {r.label}"
						onclick={() => openEdit(r)}
					>
						<Pencil class="size-3.5" />
					</button>
					<button
						type="button"
						class="shrink-0 rounded-md p-1.5 text-muted-foreground hover:text-foreground"
						aria-label="Remove {r.label}"
						onclick={() => remove(r)}
					>
						<Trash2 class="size-3.5" />
					</button>
				</div>
			{/each}
		</div>
	{:else}
		<div class="rounded-xl border border-dashed p-6 text-center">
			<Clock class="mx-auto size-6 text-muted-foreground" />
			<p class="mt-2 text-sm text-muted-foreground">
				Nothing tracked yet. Add the things you'd hate to let slide — tidying your desk, the console
				gathering dust, the hobby you miss — and Pendi will keep a gentle eye out.
			</p>
		</div>
	{/if}
</div>

<RhythmEditor bind:open={editorOpen} rhythm={editing} {onSaved} />

<PursuitEditor
	bind:open={pursuitOpen}
	prefill={pursuitPrefill}
	goals={profile.goals}
	onSaved={(p) => onPursuitSaved(p.title)}
/>
