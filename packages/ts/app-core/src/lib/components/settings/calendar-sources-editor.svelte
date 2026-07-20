<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import {
		DateFormatter,
		getLocalTimeZone,
		isSameDay,
		parseAbsoluteToLocal,
		toCalendarDate,
		today
	} from '@internationalized/date';
	import type {
		CalendarSource,
		CalendarSourceKind,
		CalendarSyncResult,
		ConnectivityMode
	} from '@pendi/types';
	import { isPollableCalendarSource } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import SegmentedControl from '@pendi/ui/segmented-control';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { Switch } from '@pendi/ui/switch';
	import LifeSection from '$lib/components/life-section.svelte';
	import {
		CalendarPlus,
		FileUp,
		Link2,
		Loader2,
		Pencil,
		RefreshCw,
		Trash2,
		type Icon as LucideIcon
	} from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { api, ServerRequiredError } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { prefs } from '$lib/prefs.svelte.js';

	// Imported calendars are the day's FIXED ANCHORS — the same role commitments
	// play — so this editor sits beside Commitments and Amenities in "your world".
	// It is a plain manual form end to end: pick a file or paste a link, name it,
	// toggle it. No AI anywhere in this flow (AI.md — a capability is never behind
	// the LLM), and no page-level Save; each action persists as you take it.
	let {
		title,
		subtitle,
		icon
	}: {
		title?: string;
		subtitle?: string;
		icon?: typeof LucideIcon;
	} = $props();

	// Subscription URLs are polled by a server on a schedule; standalone modes
	// have no server to poll with. FILE IMPORT STILL WORKS THERE — it is parsed
	// and stored fully on-device — so instead of showing a dead control we simply
	// don't offer the link option, and say why once.
	const mode: ConnectivityMode = runtime.mode();
	const serverBacked = mode === 'hosted' || mode === 'self-hosted';

	// Offered kinds, and the default: the FIRST offered one. A new
	// `CalendarSourceKind` becomes available by gaining a row here (a label is
	// data); nothing below branches on a literal kind, it all keys off
	// `isPollableCalendarSource`.
	const KIND_ITEMS = serverBacked
		? [
				{ value: 'ics_url', label: 'Paste a link', icon: Link2 },
				{ value: 'ics_file', label: 'Upload a file', icon: FileUp }
			]
		: [{ value: 'ics_file', label: 'Upload a file', icon: FileUp }];
	const defaultKind = KIND_ITEMS[0].value as CalendarSourceKind;

	let sources = $state<CalendarSource[]>([]);
	let loading = $state(true);
	/** Some backends have no calendar surface at all — render nothing, not an error. */
	let unavailable = $state(false);
	let sectionOpen = $state(false);

	let open = $state(false);
	let editing = $state<CalendarSource | null>(null);
	let draftName = $state('');
	let draftKind = $state<CalendarSourceKind>(defaultKind);
	/** The one axis the form actually branches on: can this kind be polled (so
	 *  it needs a link) or not (so it needs a file)? Never `kind === 'ics_url'`
	 *  — a future pollable kind must be a data change, never a code change. */
	const draftPollable = $derived(isPollableCalendarSource(draftKind));
	let draftUrl = $state('');
	let draftEnabled = $state(true);
	let pickedFile = $state<File | null>(null);
	let fileInput = $state<HTMLInputElement | null>(null);
	let busy = $state(false);
	let refreshing = $state<string | null>(null);

	async function load() {
		loading = true;
		try {
			sources = await api.getCalendarSources();
		} catch (e) {
			if (e instanceof ServerRequiredError) unavailable = true;
			else toast.error("Couldn't load your calendars just now.");
		} finally {
			loading = false;
		}
	}
	onMount(load);

	function openAdd() {
		editing = null;
		draftName = '';
		draftKind = defaultKind;
		draftUrl = '';
		draftEnabled = true;
		pickedFile = null;
		open = true;
	}
	function openEdit(s: CalendarSource) {
		editing = s;
		draftName = s.name;
		draftKind = s.kind;
		draftUrl = s.url ?? '';
		draftEnabled = s.enabled;
		pickedFile = null;
		open = true;
	}

	function onFilePicked(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		pickedFile = input.files?.[0] ?? null;
		// Name the calendar after the file the first time, so the common path is
		// pick-and-done; anything the user typed always wins.
		if (pickedFile && !draftName.trim()) {
			draftName = pickedFile.name.replace(/\.ics$/i, '').slice(0, 120);
		}
	}

	/** Fold a sync/import result into the list, reporting honestly either way. */
	function applyResult(result: CalendarSyncResult) {
		upsertLocal(result.source);
		if (result.status === 'ok') {
			toast.success(
				result.eventCount === 1
					? '1 event added to your days'
					: `${result.eventCount} events added to your days`
			);
		} else {
			toast.message("Pendi couldn't read that calendar", {
				description: result.error ?? 'It is saved — you can try again whenever.'
			});
		}
	}
	function upsertLocal(s: CalendarSource) {
		sources = sources.some((x) => x.id === s.id)
			? sources.map((x) => (x.id === s.id ? s : x))
			: [...sources, s];
	}

	async function save() {
		if (busy) return;
		const name = draftName.trim();
		if (!name) return;
		busy = true;
		try {
			if (editing) {
				const updated = await api.updateCalendarSource(editing.id, {
					name,
					enabled: draftEnabled,
					...(isPollableCalendarSource(editing.kind) ? { url: draftUrl.trim() } : {})
				});
				upsertLocal(updated);
				// A replacement file re-imports over the same source, so its events
				// swap in place instead of arriving as a second calendar.
				if (pickedFile) {
					applyResult(
						await api.importCalendarFile({ sourceId: editing.id, ics: await pickedFile.text() })
					);
				}
			} else if (!draftPollable) {
				if (!pickedFile) return;
				applyResult(await api.importCalendarFile({ name, ics: await pickedFile.text() }));
			} else {
				const created = await api.createCalendarSource({
					kind: draftKind,
					name,
					url: draftUrl.trim(),
					enabled: draftEnabled
				});
				upsertLocal(created);
				applyResult(await api.syncCalendarSource(created.id));
			}
			open = false;
		} catch (e) {
			toast.error(
				e instanceof ServerRequiredError
					? 'Subscription links need a server connection. A file import works right here.'
					: "That didn't go through. Have another go in a moment."
			);
		} finally {
			busy = false;
		}
	}

	async function refresh(s: CalendarSource) {
		if (refreshing) return;
		refreshing = s.id;
		try {
			applyResult(await api.syncCalendarSource(s.id));
		} catch {
			toast.error("Couldn't reach that calendar just now.");
		} finally {
			refreshing = null;
		}
	}

	async function toggleEnabled(s: CalendarSource, enabled: boolean) {
		const before = s;
		upsertLocal({ ...s, enabled });
		try {
			upsertLocal(await api.updateCalendarSource(s.id, { enabled }));
		} catch {
			upsertLocal(before);
			toast.error("Couldn't change that just now.");
		}
	}

	// Removing a calendar drops every event it put on your days, so it gets the
	// warm Undo pattern rather than a blocking confirm: the row leaves at once and
	// the real delete is held for the life of the toast. Leaving the page commits
	// whatever is still pending — the list must never lie about what is stored.
	const UNDO_MS = 6000;
	const pending = new Map<string, ReturnType<typeof setTimeout>>();
	async function commitRemove(id: string) {
		pending.delete(id);
		try {
			await api.deleteCalendarSource(id);
		} catch {
			toast.error("Couldn't remove that one — it's still here.");
			await load();
		}
	}
	function remove(s: CalendarSource) {
		const idx = sources.findIndex((x) => x.id === s.id);
		if (idx === -1) return;
		sources = sources.filter((x) => x.id !== s.id);
		pending.set(
			s.id,
			setTimeout(() => void commitRemove(s.id), UNDO_MS)
		);
		toast.success(`Removed “${s.name}”`, {
			duration: UNDO_MS,
			action: {
				label: 'Undo',
				onClick: () => {
					const t = pending.get(s.id);
					if (t) clearTimeout(t);
					pending.delete(s.id);
					if (sources.some((x) => x.id === s.id)) return;
					const cur = [...sources];
					cur.splice(Math.min(idx, cur.length), 0, s);
					sources = cur;
				}
			}
		});
	}
	onDestroy(() => {
		for (const [id, t] of pending) {
			clearTimeout(t);
			void api.deleteCalendarSource(id).catch(() => {});
		}
		pending.clear();
	});

	// User-facing dates go through @internationalized/date, never raw Date math.
	const hour12 = $derived(prefs.current.clock === '12h');
	const timeFmt = $derived(new DateFormatter('en', { hour: 'numeric', minute: '2-digit', hour12 }));
	const dayFmt = new DateFormatter('en', { month: 'short', day: 'numeric' });
	function syncedLabel(s: CalendarSource): string {
		if (!s.lastSyncedAt) return 'Not checked yet';
		try {
			const zdt = parseAbsoluteToLocal(s.lastSyncedAt);
			const when = toCalendarDate(zdt);
			const t = today(getLocalTimeZone());
			const at = zdt.toDate();
			if (isSameDay(when, t)) return `Updated today, ${timeFmt.format(at)}`;
			if (isSameDay(when, t.subtract({ days: 1 }))) return 'Updated yesterday';
			return `Updated ${dayFmt.format(at)}`;
		} catch {
			return 'Updated recently';
		}
	}
	const statusLine = (s: CalendarSource): string => {
		// Honest, never alarming: an unreachable calendar is a fact, not a failing,
		// and the events already imported keep working in the meantime.
		if (s.lastSyncStatus === 'error') {
			return "Pendi couldn't reach this one last time — still using what it has.";
		}
		const count = s.eventCount;
		const events = count == null ? '' : count === 1 ? ' · 1 event' : ` · ${count} events`;
		return `${syncedLabel(s)}${events}`;
	};
	const kindLabel = (k: CalendarSourceKind) =>
		isPollableCalendarSource(k) ? 'Subscription link' : 'Imported file';

	const canSave = $derived(
		!!draftName.trim() &&
			(editing != null || (draftPollable ? draftUrl.trim().length > 0 : pickedFile != null))
	);
</script>

{#snippet addBtn()}
	<Button
		type="button"
		variant="outline"
		size="sm"
		class="shrink-0"
		aria-label="Add a calendar"
		onclick={openAdd}
	>
		<CalendarPlus class="size-4" /> Add
	</Button>
{/snippet}

{#if !unavailable}
	<div class="space-y-3">
		{#if title}
			<LifeSection {icon} {title} {subtitle} count={sources.length} bind:open={sectionOpen}>
				{#snippet actions()}
					{@render addBtn()}
				{/snippet}
				{@render sourceList()}
			</LifeSection>
		{:else}
			<div class="flex items-start justify-between gap-3">
				<div class="min-w-0">
					<Label>Your calendars</Label>
					<p class="text-sm text-muted-foreground">
						Bring in what's already booked. Pendi treats those hours as taken and plans the rest of
						the day around them.
					</p>
				</div>
				{@render addBtn()}
			</div>
			{@render sourceList()}
		{/if}

		{#snippet sourceList()}
			{#if loading}
				<p class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
					Looking for your calendars…
				</p>
			{:else if sources.length}
				<ul class="space-y-2">
					{#each sources as s (s.id)}
						<li class="flex items-center gap-3 rounded-xl border p-3">
							<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
								{#if isPollableCalendarSource(s.kind)}
									<Link2 class="size-4" />
								{:else}
									<FileUp class="size-4" />
								{/if}
							</span>
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">{s.name}</p>
								<p class="truncate text-xs text-muted-foreground">
									{kindLabel(s.kind)} · {statusLine(s)}
								</p>
							</div>
							<Switch
								checked={s.enabled}
								onCheckedChange={(v) => toggleEnabled(s, v)}
								aria-label="Plan around {s.name}"
							/>
							{#if serverBacked && isPollableCalendarSource(s.kind)}
								<Button
									type="button"
									variant="ghost"
									size="icon"
									disabled={refreshing === s.id}
									aria-label="Refresh {s.name}"
									onclick={() => refresh(s)}
								>
									{#if refreshing === s.id}
										<Loader2 class="size-4 animate-spin" />
									{:else}
										<RefreshCw class="size-4" />
									{/if}
								</Button>
							{/if}
							<Button
								type="button"
								variant="ghost"
								size="icon"
								aria-label="Edit {s.name}"
								onclick={() => openEdit(s)}
							>
								<Pencil class="size-4" />
							</Button>
							<Button
								type="button"
								variant="ghost"
								size="icon"
								class="text-muted-foreground hover:text-destructive"
								aria-label="Remove {s.name}"
								onclick={() => remove(s)}
							>
								<Trash2 class="size-4" />
							</Button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
					No calendars connected. Add one if your days are already booked elsewhere — Pendi will
					plan around it, and never write to it.
				</p>
			{/if}
			{#if !serverBacked}
				<p class="text-xs text-muted-foreground">
					On this device everything is parsed and stored locally, so calendar files import in full.
					Subscription links need a server to check them for you.
				</p>
			{/if}
		{/snippet}
	</div>
{/if}

<ResponsiveModal
	bind:open
	title={editing ? 'Edit calendar' : 'Add a calendar'}
	description={editing
		? 'Pendi plans around these hours and never writes back to them.'
		: 'Bring in what is already booked. Pendi reads it, and only ever reads it.'}
	contentClass="sm:max-w-md"
>
	<div class="space-y-4">
		{#if !editing && KIND_ITEMS.length > 1}
			<div class="space-y-1">
				<Label>How would you like to add it?</Label>
				<SegmentedControl
					value={draftKind}
					onValueChange={(v) => (draftKind = (v as CalendarSourceKind) || defaultKind)}
					items={KIND_ITEMS}
					aria-label="How would you like to add it"
				/>
			</div>
		{/if}

		<div class="space-y-1">
			<Label for="cal-name">Name</Label>
			<Input id="cal-name" bind:value={draftName} placeholder="e.g. Work, Family" maxlength={120} />
			<p class="text-xs text-muted-foreground">Yours to recognise it by — anything you like.</p>
		</div>

		{#if !editing && draftPollable}
			<div class="space-y-1">
				<Label for="cal-url">Subscription link</Label>
				<Input
					id="cal-url"
					type="url"
					bind:value={draftUrl}
					placeholder="https://…/basic.ics"
					autocomplete="off"
				/>
				<p class="text-xs text-muted-foreground">
					The secret .ics address your other calendar offers under sharing or export. Pendi checks
					it for you now and then.
				</p>
			</div>
		{:else if editing && isPollableCalendarSource(editing.kind)}
			<div class="space-y-1">
				<Label for="cal-url-edit">Subscription link</Label>
				<Input id="cal-url-edit" type="url" bind:value={draftUrl} autocomplete="off" />
			</div>
		{/if}

		{#if !isPollableCalendarSource(editing?.kind ?? draftKind)}
			<div class="space-y-1">
				<Label>{editing ? 'Replace the file' : 'Calendar file'}</Label>
				<input
					bind:this={fileInput}
					type="file"
					accept=".ics,text/calendar"
					class="hidden"
					onchange={onFilePicked}
				/>
				<div class="flex items-center gap-2">
					<Button type="button" variant="outline" size="sm" onclick={() => fileInput?.click()}>
						<FileUp class="size-4" />
						{pickedFile ? 'Choose another' : 'Choose a .ics file'}
					</Button>
					{#if pickedFile}
						<span class="min-w-0 truncate text-xs text-muted-foreground">{pickedFile.name}</span>
					{/if}
				</div>
				<p class="text-xs text-muted-foreground">
					{#if editing}
						Optional. A new file replaces this calendar's events.
					{:else}
						Export from your other calendar app, then pick the file here.
					{/if}
				</p>
			</div>
		{/if}

		{#if editing}
			<div class="flex items-center justify-between gap-3 rounded-xl border p-3">
				<div class="min-w-0">
					<Label for="cal-enabled">Plan around it</Label>
					<p class="text-xs text-muted-foreground">
						Off keeps the calendar here but leaves your days free of it.
					</p>
				</div>
				<Switch id="cal-enabled" bind:checked={draftEnabled} />
			</div>
			{#if editing.lastSyncStatus === 'error' && editing.lastSyncError}
				<p class="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">
					Last time Pendi looked: {editing.lastSyncError}
				</p>
			{/if}
		{/if}

		<Button type="button" class="w-full" onclick={save} disabled={!canSave || busy}>
			{#if busy}
				<Loader2 class="size-4 animate-spin" />
			{/if}
			{editing ? 'Save calendar' : 'Add calendar'}
		</Button>
	</div>
</ResponsiveModal>
