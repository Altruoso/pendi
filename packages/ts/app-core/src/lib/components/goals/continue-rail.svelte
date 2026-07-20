<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import type { Pursuit, Rhythm, RhythmCategory, TrackedMedia } from '@pendi/types';
	import { rankRhythms } from '@pendi/engine';
	import { Button } from '@pendi/ui/button';
	import {
		Check,
		Clapperboard,
		Footprints,
		Gamepad2,
		Heart,
		Home,
		Palette,
		Plus,
		Sparkles,
		TreePine,
		Users
	} from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { localDateStr } from '$lib/local-date.js';
	import { media } from '$lib/media-store.svelte.js';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import { computeBacklog, unitOf } from './media-backlog.js';

	// The "Pick back up" rail: the open threads of a whole life, one small card
	// each — a rhythm that has room today, a pursuit mid-way, the next episode
	// of a show. Life first, media last and capped, so the top of the You tab
	// reads as a day-and-wellbeing companion rather than a watchlist. Renders
	// nothing at all when there's nothing to pick up (no empty chrome).

	const RHYTHM_LIMIT = 2;
	const PURSUIT_LIMIT = 2;
	const MEDIA_LIMIT = 4;

	let rhythms = $state<Rhythm[]>([]);
	let pursuits = $state<Pursuit[]>([]);

	onMount(() => {
		// The media store dedupes, so this is free when Playlist loaded first.
		// The other two are small owned lists; a failure just leaves that lane
		// out of the rail (guest/on-device variants degrade the same way).
		void media.load();
		void api
			.getRhythms()
			.then((r) => (rhythms = r))
			.catch(() => {});
		void api
			.getPursuits()
			.then((p) => (pursuits = p))
			.catch(() => {});
	});

	// Rhythms: the engine's canonical staleness ranking (due and near-due only);
	// seeded suggestions carry no id and belong to the Rhythms section, not here.
	const rhythmCards = $derived(
		rankRhythms(rhythms, localDateStr(), { limit: RHYTHM_LIMIT + 2 })
			.filter((s) => s.rhythmId)
			.slice(0, RHYTHM_LIMIT)
	);

	// Pursuits: active, mid-way, standalone. Media-linked ones are excluded
	// (their next step is the episode card) and exams have their own cadence.
	const pursuitCards = $derived(
		pursuits
			.filter((p) => p.status === 'active' && !p.mediaId && !p.exam && p.progress.current > 0)
			.slice(0, PURSUIT_LIMIT)
	);

	const mediaCards = $derived(
		media.unavailable
			? []
			: computeBacklog(media.tracked, media.releases, media.pastReleases).slice(0, MEDIA_LIMIT)
	);

	const CATEGORY_ICON: Record<RhythmCategory, typeof Sparkles> = {
		chore: Home,
		hobby: Palette,
		play: Gamepad2,
		movement: Footprints,
		social: Users,
		selfcare: Heart,
		outdoor: TreePine,
		other: Sparkles
	};

	const lastDoneLine = (daysSince: number | undefined): string => {
		if (daysSince == null) return 'Ready when you are';
		if (daysSince === 0) return 'Done today';
		if (daysSince === 1) return 'Last done yesterday';
		if (daysSince < 14) return `Last done ${daysSince} days ago`;
		return `Last done ${Math.round(daysSince / 7)} weeks ago`;
	};

	// One in-flight write per card, so a double-tap can't record twice.
	const busy = new SvelteSet<string>();

	async function tickRhythm(id: string, label: string) {
		if (busy.has(id)) return;
		busy.add(id);
		try {
			const updated = await api.tickRhythm(id, localDateStr());
			rhythms = rhythms.map((r) => (r.id === updated.id ? updated : r));
			trackerState.invalidateSignal('rhythm', id);
			toast.success(`Nice, ${label} marked done.`);
		} catch {
			toast.error("Couldn't mark that done.");
		} finally {
			busy.delete(id);
		}
	}

	async function logPursuitUnit(p: Pursuit) {
		if (busy.has(p.id)) return;
		busy.add(p.id);
		try {
			const updated = await api.logPursuitProgress(p.id, { delta: 1 });
			pursuits = pursuits.map((x) => (x.id === updated.id ? updated : x));
			trackerState.invalidateSignal('pursuit', p.id);
			toast.success(
				`Logged. ${updated.progress.current}${
					updated.progress.total ? `/${updated.progress.total}` : ''
				} ${updated.progress.unit}.`
			);
		} catch {
			toast.error("Couldn't log that.");
		} finally {
			busy.delete(p.id);
		}
	}

	async function markNextEpisode(t: TrackedMedia, n: number) {
		if (busy.has(t.id)) return;
		busy.add(t.id);
		const prev = [...t.watchedEpisodes];
		const unit = unitOf(t.kind);
		try {
			const updated = await media.patch(t.id, { watchedEpisodes: [...prev, n] });
			// Undo restores the exact previous progress; if this mark finished the
			// series, it also un-completes it (same shape as "Reset progress").
			toast.success(`${unit} ${n} of “${t.title}” watched.`, {
				action: {
					label: 'Undo',
					onClick: () => {
						void media
							.patch(t.id, {
								watchedEpisodes: prev,
								...(updated.completedAt ? { completed: false } : {})
							})
							.catch(() => toast.error("Couldn't undo that."));
					}
				}
			});
		} catch {
			toast.error("Couldn't mark that watched.");
		} finally {
			busy.delete(t.id);
		}
	}

	const hasCards = $derived(
		rhythmCards.length > 0 || pursuitCards.length > 0 || mediaCards.length > 0
	);
</script>

{#snippet card(
	title: string,
	subline: string,
	action: string,
	actionLabel: string,
	disabled: boolean,
	onclick: () => void,
	imageUrl: string | undefined,
	Icon: typeof Sparkles
)}
	<div class="flex w-44 shrink-0 snap-start flex-col rounded-xl border bg-card p-2">
		<div class="flex min-w-0 items-center gap-2">
			{#if imageUrl}
				<img
					src={imageUrl}
					alt=""
					loading="lazy"
					class="size-9 shrink-0 rounded-md border object-cover"
				/>
			{:else}
				<div
					class="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground"
				>
					<Icon class="size-4" />
				</div>
			{/if}
			<div class="min-w-0">
				<p class="line-clamp-1 text-xs leading-tight font-medium" {title}>{title}</p>
				<p class="mt-0.5 truncate text-[10px] text-muted-foreground">{subline}</p>
			</div>
		</div>
		<Button
			type="button"
			variant="outline"
			size="sm"
			class="mt-2 h-9 w-full gap-1 text-xs"
			{disabled}
			aria-label={actionLabel}
			{onclick}
		>
			{#if action === '+1'}<Plus class="size-3.5" />{:else}<Check class="size-3.5" />{/if}
			{action}
		</Button>
	</div>
{/snippet}

{#if hasCards}
	<div class="space-y-2 pb-2">
		<p class="px-1 text-xs font-semibold tracking-wider uppercase text-muted-foreground/60">
			Pick back up
		</p>
		<div
			class="scroll-fade-x -mx-1 flex max-w-full snap-x gap-2 overflow-x-auto px-4 pb-1 scroll-pl-4 [--scroll-fade:1rem]"
		>
			{#each rhythmCards as s (s.rhythmId)}
				{@render card(
					s.label,
					lastDoneLine(s.daysSince),
					'Did it',
					`Mark ${s.label} done today`,
					busy.has(s.rhythmId ?? ''),
					() => void tickRhythm(s.rhythmId ?? '', s.label),
					undefined,
					CATEGORY_ICON[s.category]
				)}
			{/each}
			{#each pursuitCards as p (p.id)}
				{@render card(
					p.title,
					`${p.progress.current}${p.progress.total ? `/${p.progress.total}` : ''} ${p.progress.unit}`,
					'+1',
					`Log one ${p.progress.unit.replace(/s$/, '')} on ${p.title}`,
					busy.has(p.id),
					() => void logPursuitUnit(p),
					p.imageUrl,
					Sparkles
				)}
			{/each}
			{#each mediaCards as item (item.t.id)}
				{@const unit = unitOf(item.t.kind)}
				{@const next = item.unwatched[0]}
				{@const eps = item.t.meta?.episodes ?? 0}
				{@render card(
					item.t.title,
					`${unit} ${next} next${eps ? ` · ${item.t.watchedEpisodes.length}/${eps}` : ''}`,
					'Watched',
					`Mark ${unit} ${next} of ${item.t.title} watched`,
					busy.has(item.t.id),
					() => void markNextEpisode(item.t, next),
					item.t.imageUrl,
					Clapperboard
				)}
			{/each}
		</div>
	</div>
{/if}
