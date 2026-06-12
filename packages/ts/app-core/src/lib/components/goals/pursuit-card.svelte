<script lang="ts">
	import { toast } from 'svelte-sonner';
	import type { Pursuit, TrackedMedia } from '@pendi/types';
	import {
		goalDistanceOf,
		paceNeededMinPerWeek,
		projectedFinishDate,
		pursuitRemainingMin,
		recentPaceMinPerWeek,
		PURSUIT_TUNING
	} from '@pendi/engine';
	import { DateFormatter, parseDate } from '@internationalized/date';
	import * as Popover from '@pendi/ui/popover';
	import * as DropdownMenu from '@pendi/ui/dropdown-menu';
	import PursuitPace from '@pendi/ui/pursuit-pace';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Archive, Flag, MoreHorizontal, Pencil, Plus, Trash2, Zap } from '@lucide/svelte';
	import { api } from '$lib/api.js';

	// One pursuit: progress, pace feedback (Locke & Latham — trajectory AND
	// required pace), and the explicit one-tap log (Harkin — recording beats
	// acknowledging). The finish-push CTA arms on the home stretch only.
	let {
		pursuit,
		linkedMedia = null,
		onChanged,
		onEdit,
		onFinishPush
	}: {
		pursuit: Pursuit;
		/** The tracked media row this pursuit was promoted from, if any. */
		linkedMedia?: TrackedMedia | null;
		onChanged: (p: Pursuit) => void;
		onEdit: (p: Pursuit) => void;
		onFinishPush: (p: Pursuit) => void;
	} = $props();

	const today = (): string => new Date().toISOString().slice(0, 10);

	const d = $derived(goalDistanceOf(pursuit));
	const pct = $derived(d != null ? Math.round((1 - d) * 100) : null);
	const remainingMin = $derived(pursuitRemainingMin(pursuit));
	const pace = $derived(recentPaceMinPerWeek(pursuit, today()));
	const needed = $derived(paceNeededMinPerWeek(pursuit, today()));
	const projected = $derived(projectedFinishDate(pursuit, today()));
	const pushReady = $derived(
		pursuit.status === 'active' && d != null && d <= PURSUIT_TUNING.pushMaxDistance
	);

	/** Watchlist progress that hasn't been credited here yet (user confirms). */
	const uncredited = $derived.by(() => {
		if (!linkedMedia) return 0;
		if (pursuit.progress.unit !== 'episodes' && pursuit.progress.unit !== 'chapters') return 0;
		return Math.max(0, linkedMedia.watchedEpisodes.length - pursuit.progress.current);
	});

	const dayFmt = new DateFormatter(
		typeof navigator !== 'undefined' ? navigator.language : 'en-US',
		{ month: 'short', day: 'numeric' }
	);
	const dayLabel = (iso: string): string => dayFmt.format(parseDate(iso).toDate('UTC'));
	const hoursish = (min: number): string => {
		const h = Math.round(min / 30) / 2;
		return h >= 1 ? `${h} h` : `${min} min`;
	};

	const UNIT_STEP: Record<Pursuit['progress']['unit'], { delta: number; label: string }> = {
		hours: { delta: 0.5, label: '+30 min' },
		percent: { delta: 5, label: '+5%' },
		episodes: { delta: 1, label: '+1 ep' },
		chapters: { delta: 1, label: '+1 ch' },
		pages: { delta: 10, label: '+10 pages' },
		sessions: { delta: 1, label: '+1 session' }
	};
	const step = $derived(UNIT_STEP[pursuit.progress.unit]);

	let logOpen = $state(false);
	let customAmount = $state('');
	let customNote = $state('');
	let busy = $state(false);

	async function log(delta: number, note?: string) {
		if (busy) return;
		busy = true;
		try {
			const updated = await api.logPursuitProgress(pursuit.id, { delta, note });
			onChanged(updated);
			if (updated.status === 'done') {
				toast.success(`"${updated.title}" — finished. Savor it.`);
			}
			logOpen = false;
			customAmount = '';
			customNote = '';
		} catch {
			toast.error("Couldn't log that.");
		} finally {
			busy = false;
		}
	}

	async function creditWatchlist() {
		if (!linkedMedia) return;
		await log(uncredited, 'synced from the watchlist');
	}

	async function setStatus(status: Pursuit['status']) {
		try {
			onChanged(await api.updatePursuit(pursuit.id, { status }));
		} catch {
			toast.error("Couldn't update that.");
		}
	}

	async function remove() {
		try {
			await api.deletePursuit(pursuit.id);
			onChanged({ ...pursuit, status: 'done', id: `deleted-${pursuit.id}` });
		} catch {
			toast.error("Couldn't remove that.");
		}
	}

	/** Cumulative points for the pace chart, derived from the log. */
	const pacePoints = $derived.by(() => {
		let v = 0;
		const pts: { at: string; value: number }[] = [];
		for (const e of pursuit.log) {
			v = Math.max(0, v + e.delta);
			pts.push({ at: e.at, value: v });
		}
		return pts;
	});
</script>

<div class="space-y-2.5 rounded-xl border p-3">
	<div class="flex items-start gap-2.5">
		{#if pursuit.imageUrl}
			<img
				src={pursuit.imageUrl}
				alt=""
				class="h-14 w-10 shrink-0 rounded-md object-cover"
				loading="lazy"
			/>
		{:else}
			<span class="flex h-14 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
				<Flag class="size-4" />
			</span>
		{/if}
		<div class="min-w-0 flex-1">
			<p class="truncate text-sm font-medium">{pursuit.title}</p>
			<p class="text-xs text-muted-foreground">
				{#if pursuit.progress.total != null}
					{pursuit.progress.current}/{pursuit.progress.total}
					{pursuit.progress.unit}{pct != null ? ` · ${pct}%` : ''}
				{:else}
					<!-- Open finish line (an ongoing show, an unsized book) — the
					     journey logs all the same; edit to set a target anytime. -->
					{pursuit.progress.current}
					{pursuit.progress.unit} so far{pursuit.mediaId ? ' · ongoing' : ''}
				{/if}
				{#if pursuit.status === 'shelved'}&nbsp;· shelved{/if}
			</p>
		</div>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				class="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted"
				aria-label="Pursuit options"
			>
				<MoreHorizontal class="size-4" />
			</DropdownMenu.Trigger>
			<DropdownMenu.Content align="end">
				<DropdownMenu.Item onclick={() => onEdit(pursuit)}>
					<Pencil class="size-4" /> Edit
				</DropdownMenu.Item>
				{#if pursuit.status === 'active'}
					<DropdownMenu.Item onclick={() => setStatus('shelved')}>
						<Archive class="size-4" /> Shelve for now
					</DropdownMenu.Item>
				{:else if pursuit.status === 'shelved'}
					<DropdownMenu.Item onclick={() => setStatus('active')}>
						<Flag class="size-4" /> Pick it back up
					</DropdownMenu.Item>
				{/if}
				<DropdownMenu.Item class="text-destructive" onclick={remove}>
					<Trash2 class="size-4" /> Remove
				</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</div>

	{#if pursuit.progress.total != null}
		<div class="flex h-1.5 overflow-hidden rounded-full bg-muted">
			<div class="bg-primary transition-all" style="width:{pct}%"></div>
		</div>
	{/if}

	{#if pursuit.status === 'active'}
		{#if pacePoints.length > 1 && pursuit.progress.total != null}
			<PursuitPace
				points={pacePoints}
				total={pursuit.progress.total}
				targetDate={pursuit.targetDate}
				projectedDate={projected ?? undefined}
			/>
		{/if}

		<!-- Pace feedback: trajectory, then (only when a date asks) the required
		     pace — informational, never red. -->
		{#if pace > 0 && projected}
			<p class="text-xs text-muted-foreground">
				At about {hoursish(pace)} a week you'll finish around {dayLabel(projected)}.
				{#if needed != null && needed > pace}
					Your target wants about {hoursish(needed)} a week.
				{/if}
			</p>
		{:else if remainingMin != null && remainingMin > 0}
			<p class="text-xs text-muted-foreground">
				About {hoursish(remainingMin)} to the ending.
			</p>
		{/if}

		<div class="flex flex-wrap items-center gap-1.5">
			<Button variant="outline" size="sm" disabled={busy} onclick={() => log(step.delta)}>
				<Plus class="size-3.5" />
				{step.label}
			</Button>
			<Popover.Root bind:open={logOpen}>
				<Popover.Trigger
					class="rounded-md border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
				>
					Log…
				</Popover.Trigger>
				<Popover.Content class="w-64 space-y-2" align="start">
					<p class="text-xs font-medium">Log progress ({pursuit.progress.unit})</p>
					<Input
						type="number"
						step="any"
						bind:value={customAmount}
						placeholder={`e.g. 2 ${pursuit.progress.unit}`}
					/>
					<Input bind:value={customNote} placeholder="Note (optional)" />
					<Button
						size="sm"
						class="w-full"
						disabled={busy || !Number(customAmount)}
						onclick={() => log(Number(customAmount), customNote.trim() || undefined)}
					>
						Record it
					</Button>
				</Popover.Content>
			</Popover.Root>

			{#if uncredited > 0}
				<!-- Auto-detected progress is offered, never auto-logged (Harkin). -->
				<button
					type="button"
					class="rounded-md border border-dashed px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
					disabled={busy}
					onclick={creditWatchlist}
				>
					Sync from your watchlist (+{uncredited})
				</button>
			{/if}

			{#if pushReady}
				<Button
					variant="ghost"
					size="sm"
					class="ml-auto gap-1.5 text-primary"
					onclick={() => onFinishPush(pursuit)}
				>
					<Zap class="size-3.5" /> Plan a finish push
				</Button>
			{/if}
		</div>
	{/if}
</div>
