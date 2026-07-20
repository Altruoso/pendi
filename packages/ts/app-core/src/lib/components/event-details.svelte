<script lang="ts">
	// Read-first event view: tapping a block opens THIS (full title, times,
	// the whole recommendation — nothing clipped like on the timeline), and
	// editing is an explicit second step.
	import { toast } from 'svelte-sonner';
	import type { KnownPlace, PlanBlock, Pursuit } from '@pendi/types';
	import { minPerUnitOf } from '@pendi/engine';
	import {
		CalendarClock,
		Flag,
		FolderKanban,
		Guitar,
		Library,
		MapPin,
		Pencil,
		Trash2,
		Sparkles,
		CircleCheck,
		CircleX,
		UtensilsCrossed
	} from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import DetailHero from '@pendi/ui/detail-hero';
	import { KIND_ICON, GOAL_ICON } from '@pendi/ui/activity-style';
	import { Button } from '@pendi/ui/button';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { trackerState } from '$lib/tracker-state.svelte.js';
	import { formatClockRange } from '$lib/time-format.js';
	import type { NativeSheetRow } from '$lib/native-nav.js';

	// A project-placed block's uid is `project-<projectId>-<stepId>`.
	const projectRef = (b: PlanBlock): string | null =>
		/^project-([^-]+)-[^-]+$/.exec(b.uid)?.[1] ?? null;

	// Route a source href through resolve() (base-path aware). The path part
	// before '?' is always one of the app's own routes.
	const sourceHref = (href: string): string => {
		const [path, query] = href.split('?');
		return `${resolve(path as '/')}${query ? `?${query}` : ''}`;
	};

	// Every placed block that has a SOURCE OF TRUTH links back to it — the
	// same close-the-loop affordance project blocks pioneered. The engine's
	// uid prefixes are the routing table.
	// Icons mirror each source's own surface: FolderKanban is the projects
	// nav, CalendarClock the commitments section, Guitar the practices, Flag
	// the pursuits, Library the media lists, UtensilsCrossed the Essentials
	// in Life > You.
	type SourceLink = { label: string; href: string; icon: typeof FolderKanban; sfSymbol: string };
	const sourceLink = (b: PlanBlock): SourceLink | null => {
		const uid = b.uid;
		const ref = projectRef(b);
		if (ref)
			return {
				label: 'See the project timeline',
				href: `/projects?p=${ref}&tab=timeline`,
				icon: FolderKanban,
				sfSymbol: 'chart.bar.doc.horizontal'
			};
		if (uid.startsWith('commit-'))
			return {
				label: 'See the commitment',
				href: '/life?tab=you',
				icon: CalendarClock,
				sfSymbol: 'calendar.badge.clock'
			};
		if (uid.startsWith('goal-'))
			return {
				label: 'See the practice',
				href: '/life?tab=you',
				icon: Guitar,
				sfSymbol: 'music.note'
			};
		if (uid.startsWith('pursuit-'))
			return { label: 'See the pursuit', href: '/life?tab=you', icon: Flag, sfSymbol: 'flag' };
		if (uid.startsWith('release-'))
			return {
				label: 'See your watchlist',
				href: '/life?tab=you',
				icon: Library,
				sfSymbol: 'play.tv'
			};
		if (
			uid === 'breakfast' ||
			uid === 'lunch' ||
			uid === 'dinner' ||
			uid === 'gentle-start' ||
			uid === 'wind-down'
		)
			return {
				label: 'Tune your essentials',
				href: '/life?tab=you',
				icon: UtensilsCrossed,
				sfSymbol: 'fork.knife'
			};
		return null;
	};

	let {
		open = $bindable(false),
		block,
		places = [],
		onEdit,
		onRemove,
		onOutcome
	}: {
		open?: boolean;
		block: PlanBlock | null;
		/** The profile's known places — resolves the block's placeId to a
		 *  label + a Directions door. */
		places?: KnownPlace[];
		onEdit?: (block: PlanBlock) => void;
		onRemove?: (block: PlanBlock) => void;
		/** Mark reality by hand — done / didn't happen / null to UNMARK (a
		 *  mistaken tap, or it hasn't happened yet after all). AI can do this
		 *  too, but never ONLY the AI (PRODUCT.md principle 7). */
		onOutcome?: (block: PlanBlock, outcome: 'success' | 'fail' | null) => void;
	} = $props();

	const isoMin = (iso: string) => Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
	// Detected workouts are device facts — viewable, never editable.
	const isFact = $derived(block?.uid.startsWith('workout-') ?? false);

	// The block's place (arrival check-ins) — a label + a Directions door out
	// to the platform maps app; Pendi never becomes a map. nativeNav is the
	// Apple-shell signal (iOS/macOS only), everywhere else the Google Maps
	// directions URL opens the platform's own maps app.
	const place = $derived(
		block?.placeId ? (places.find((p) => p.id === block.placeId) ?? null) : null
	);
	function openDirections() {
		if (!place) return;
		const url = runtime.nativeNav()
			? `https://maps.apple.com/?daddr=${place.lat},${place.lon}`
			: `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}`;
		const external = runtime.openExternal();
		if (external) void external(url);
		else window.open(url, '_blank', 'noopener');
	}

	// ── Pursuit sessions: an explicit one-tap log (Harkin 2016) ───────────────
	// A `pursuit-<id>` / `pursuit-push-<id>` block can credit its minutes to
	// the pursuit right from here — recording beats acknowledging.
	const pursuitId = $derived.by(() => {
		const uid = block?.uid ?? '';
		if (uid.startsWith('pursuit-push-'))
			return uid.slice('pursuit-push-'.length).replace(/-\d+$/, '');
		if (uid.startsWith('pursuit-')) return uid.slice('pursuit-'.length);
		return null;
	});
	let pursuit = $state<Pursuit | null>(null);
	let logBusy = $state(false);
	let logged = $state(false);
	$effect(() => {
		const id = open ? pursuitId : null;
		pursuit = null;
		logged = false;
		if (!id) return;
		void api
			.getPursuits()
			.then((list) => {
				if (pursuitId === id)
					pursuit = list.find((p) => p.id === id && p.status === 'active') ?? null;
			})
			.catch(() => {});
	});
	const sessionDelta = $derived.by(() => {
		if (!pursuit) return null;
		const per = minPerUnitOf(pursuit);
		if (per == null) return null;
		const units = durationMin / per;
		return Math.round(units * 2) / 2 || null; // half-unit grain, never 0
	});
	async function logSession() {
		if (!pursuit || sessionDelta == null || logBusy) return;
		logBusy = true;
		try {
			const updated = await api.logPursuitProgress(pursuit.id, {
				delta: sessionDelta,
				note: 'from a scheduled session'
			});
			// Refresh any visible ambient pursuit mini for this pursuit.
			trackerState.invalidateSignal('pursuit', pursuit.id);
			logged = true;
			toast.success(
				updated.status === 'done'
					? `"${updated.title}" — finished. Savor it.`
					: `Logged toward "${updated.title}".`
			);
		} catch {
			toast.error("Couldn't log that.");
		} finally {
			logBusy = false;
		}
	}
	const durationMin = $derived.by(() => {
		if (!block) return 0;
		const d = isoMin(block.end) - isoMin(block.start);
		return d > 0 ? d : d + 1440;
	});
	const durationLabel = $derived(
		durationMin >= 60
			? `${Math.floor(durationMin / 60)}h${durationMin % 60 ? ` ${durationMin % 60}m` : ''}`
			: `${durationMin}m`
	);

	// ── The hero band (the block is the primary object; it owns the top) ──────
	// "9:00 → 10:30 AM · 1h 30m" — the arithmetic done for the user.
	const rangeLabel = $derived(
		block ? `${formatClockRange(isoMin(block.start), isoMin(block.end))} · ${durationLabel}` : ''
	);
	const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
	// The same glyph the timeline tile renders — the detail must not demote it.
	const HeroIcon = $derived(
		block ? (block.category ? GOAL_ICON[block.category] : KIND_ICON[block.kind]) : null
	);

	// ── Native sheet rows (iOS) — mirror the web body below ──────────────────
	const metaDetail = $derived.by(() => {
		if (!block) return '';
		const parts = [rangeLabel, block.kind, `${block.energy} energy`];
		if (block.outcome === 'success') parts.push('✓ done');
		else if (block.outcome === 'fail') parts.push('skipped');
		return parts.join(' · ');
	});
	const sheetRows = $derived.by<NativeSheetRow[]>(() => {
		if (!block) return [];
		const rows: NativeSheetRow[] = [
			{ id: 'header', header: true, label: block.title, detail: metaDetail, sfSymbol: 'calendar' }
		];
		if (block.recommendation) rows.push({ id: 'rec', kind: 'text', label: block.recommendation });
		if (block.blockedBy)
			rows.push({ id: 'waits', kind: 'text', label: `Waits on ${block.blockedBy}.` });
		{
			const src = sourceLink(block);
			if (src) rows.push({ id: 'source', label: src.label, sfSymbol: src.sfSymbol });
		}
		if (block.phases?.warmUpMin)
			rows.push({
				id: 'phase-warm',
				kind: 'text',
				label: `Ease in, first ${block.phases.warmUpMin} min. A slow start still counts.`
			});
		if (block.phases?.wrapUpMin)
			rows.push({
				id: 'phase-wrap',
				kind: 'text',
				label: `Wrap up, last ${block.phases.wrapUpMin} min. ${block.phases.wrapUp ?? ''}`.trim()
			});
		if (block.interest)
			rows.push({ id: 'interest', kind: 'text', label: `Featuring ${block.interest}` });
		if (block.notes) rows.push({ id: 'notes', kind: 'text', label: block.notes });
		if (pursuit && sessionDelta != null && !logged)
			rows.push({
				id: 'log',
				label: `Log toward ${pursuit.title} (+${sessionDelta} ${pursuit.progress.unit})`,
				sfSymbol: 'flag'
			});
		if (isFact) {
			rows.push({
				id: 'fact',
				kind: 'text',
				label: "Detected from your health data — this one's a fact, not a plan."
			});
		} else {
			if (onOutcome) {
				rows.push({ id: 'done', label: 'Done', sfSymbol: 'checkmark.circle' });
				rows.push({ id: 'fail', label: "Didn't happen", sfSymbol: 'xmark.circle' });
			}
			if (onEdit) rows.push({ id: 'edit', label: 'Edit', sfSymbol: 'pencil' });
			if (onRemove)
				rows.push({ id: 'remove', label: 'Remove', sfSymbol: 'trash', destructive: true });
		}
		return rows;
	});
	function onSheetRow(rowId: string) {
		if (!block) return;
		const b = block;
		switch (rowId) {
			case 'log':
				void logSession();
				break; // keeps the sheet open
			case 'done':
				open = false;
				onOutcome?.(b, b.outcome === 'success' ? null : 'success');
				break;
			case 'fail':
				open = false;
				onOutcome?.(b, b.outcome === 'fail' ? null : 'fail');
				break;
			case 'edit':
				open = false;
				onEdit?.(b);
				break;
			case 'remove':
				open = false;
				onRemove?.(b);
				break;
			case 'source': {
				const src = sourceLink(b);
				if (src) {
					open = false;
					// eslint-disable-next-line svelte/no-navigation-without-resolve -- routed through the shim
					void goto(sourceHref(src.href));
				}
				break;
			}
		}
	}
</script>

<ResponsiveModal
	bind:open
	id="event-details"
	rows={sheetRows}
	onRow={onSheetRow}
	title={block?.title ?? 'Event'}
	headed={false}
	class="gap-4 px-5 sm:max-w-md"
>
	{#if block}
		<DetailHero
			accent="var(--kind-{block.kind})"
			title={block.title}
			meta={[rangeLabel, `${cap(block.kind)} · ${cap(block.energy)} energy`]}
		>
			{#snippet icon()}
				{#if HeroIcon}<HeroIcon class="size-5" />{/if}
			{/snippet}
			{#snippet badge()}
				{#if block!.outcome === 'success'}
					<span
						class="flex items-center gap-1 rounded-full bg-emerald-600/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
					>
						<CircleCheck class="size-3.5" /> done
					</span>
				{:else if block!.outcome === 'fail'}
					<span
						class="bg-muted text-muted-foreground flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
					>
						<CircleX class="size-3.5" /> skipped
					</span>
				{/if}
			{/snippet}
		</DetailHero>

		{#if block.recommendation}
			<p class="text-sm leading-relaxed">{block.recommendation}</p>
		{/if}
		{#if block.activation?.firstStep || block.activation?.ifThen}
			<!-- Activation scaffold (docs/ATTENTION_STYLE.md): the tiny first step
			     and the if-then plan, rendered gently; never a demand. -->
			<div class="space-y-1 rounded-lg border border-dashed p-2.5 text-sm">
				{#if block.activation.firstStep}
					<p class="leading-snug">
						<span class="text-muted-foreground">Start small:</span>
						{block.activation.firstStep}
					</p>
				{/if}
				{#if block.activation.ifThen}
					<p class="text-muted-foreground text-xs leading-snug italic">
						{block.activation.ifThen}
					</p>
				{/if}
			</div>
		{/if}
		{#if block.blockedBy}
			<p class="rounded-lg border border-dashed p-2.5 text-sm text-muted-foreground">
				Waits on <span class="font-medium text-foreground">{block.blockedBy}</span>. It holds this
				slot so the day's shape stays honest; it starts the moment that lands.
			</p>
		{/if}
		{#if sourceLink(block)}
			{@const src = sourceLink(block)!}
			<!-- Close the loop: the block links back to the thing that placed it. -->
			<Button
				variant="outline"
				size="sm"
				class="w-full gap-1.5"
				onclick={() => {
					open = false;
					// eslint-disable-next-line svelte/no-navigation-without-resolve -- routed through the shim below
					void goto(sourceHref(src.href));
				}}
			>
				<src.icon class="size-3.5" />
				{src.label}
			</Button>
		{/if}
		{#if block.phases?.warmUpMin || block.phases?.wrapUpMin}
			<!-- Intra-block phases (docs/ATTENTION_STYLE.md §7): the block's gentle
			     time-shape. Informational, never a timer. -->
			<div class="space-y-1.5 text-sm">
				{#if block.phases.warmUpMin}
					<p class="leading-snug">
						<span class="text-muted-foreground">Ease in · first {block.phases.warmUpMin} min:</span>
						arriving is part of the block. A slow start still counts.
					</p>
				{/if}
				{#if block.phases.wrapUpMin}
					<p class="leading-snug">
						<span class="text-muted-foreground">Wrap up · last {block.phases.wrapUpMin} min:</span>
						{block.phases.wrapUp ?? 'a soft landing before the next thing.'}
					</p>
				{/if}
			</div>
		{/if}
		{#if place}
			<div class="flex items-center gap-1.5">
				<p class="text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5 text-xs">
					<MapPin class="size-3.5 shrink-0" />
					<span class="truncate">At {place.label}</span>
				</p>
				<Button variant="ghost" size="sm" class="h-7 px-2 text-xs" onclick={openDirections}>
					Directions
				</Button>
			</div>
		{/if}
		{#if block.interest}
			<p class="text-muted-foreground flex items-center gap-1.5 text-xs">
				<Sparkles class="size-3.5" /> Featuring {block.interest}
			</p>
		{/if}
		{#if block.notes}
			<p class="text-muted-foreground text-sm leading-relaxed">{block.notes}</p>
		{/if}

		{#if pursuit && sessionDelta != null && !logged}
			<button
				type="button"
				class="group flex w-full items-center gap-2.5 rounded-xl border border-dashed p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/40"
				disabled={logBusy}
				onclick={logSession}
			>
				<Flag class="size-4 shrink-0 text-primary" />
				<span class="min-w-0 flex-1 text-sm">
					Log this session toward <span class="font-medium">{pursuit.title}</span>
					<span class="text-muted-foreground"> (+{sessionDelta} {pursuit.progress.unit})</span>
				</span>
			</button>
		{/if}

		{#if isFact}
			<p class="text-muted-foreground text-xs">
				Detected from your health data — this one's a fact, not a plan.
			</p>
		{:else}
			<div class="flex items-center justify-between gap-2 pt-1">
				{#if onRemove}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="text-destructive"
						onclick={() => {
							open = false;
							onRemove?.(block!);
						}}
					>
						<Trash2 class="size-4" /> Remove
					</Button>
				{:else}
					<span></span>
				{/if}
				<div class="flex items-center gap-2">
					{#if onOutcome && !isFact}
						<!-- Reality, one tap away — and one tap back: tapping the
							     active state again unmarks it (mistaken clicks happen). -->
						<Button
							type="button"
							size="sm"
							variant={block.outcome === 'success' ? 'default' : 'outline'}
							title={block.outcome === 'success' ? 'Tap again to unmark' : undefined}
							onclick={() => {
								open = false;
								onOutcome?.(block!, block!.outcome === 'success' ? null : 'success');
							}}
						>
							<CircleCheck class="size-4" /> Done
						</Button>
						<Button
							type="button"
							size="sm"
							variant={block.outcome === 'fail' ? 'default' : 'outline'}
							title={block.outcome === 'fail' ? 'Tap again to unmark' : undefined}
							onclick={() => {
								open = false;
								onOutcome?.(block!, block!.outcome === 'fail' ? null : 'fail');
							}}
						>
							<CircleX class="size-4" /> Didn't happen
						</Button>
					{/if}
					{#if onEdit}
						<Button
							type="button"
							size="sm"
							onclick={() => {
								open = false;
								onEdit?.(block!);
							}}
						>
							<Pencil class="size-4" /> Edit
						</Button>
					{/if}
				</div>
			</div>
		{/if}
	{/if}
</ResponsiveModal>
