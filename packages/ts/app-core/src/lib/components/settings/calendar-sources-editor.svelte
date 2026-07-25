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
	import { z } from 'zod';
	import { superForm, defaults, setError } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import type {
		CalendarSource,
		CalendarSourceKind,
		CalendarSyncResult,
		ConnectivityMode
	} from '@pendi/types';
	import { CreateCalendarSourceRequest, isPollableCalendarSource } from '@pendi/types';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import Loader from '@pendi/ui/loader';
	import * as Form from '@pendi/ui/form';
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
	let fileInput = $state<HTMLInputElement | null>(null);
	let refreshing = $state<string | null>(null);

	// The form schema EXTENDS the shared request schema rather than restating it,
	// so the wire contract and the form can't drift. The extra keys are the two
	// things the request pair carries separately: the edit target (`sourceId`,
	// which is also `ImportCalendarFileRequest`'s import target) and the picked
	// file's text (`ics`, that request's payload).
	const CalendarSourceForm = CreateCalendarSourceRequest.extend({
		name: z
			.string()
			.trim()
			.min(1, 'Give it a name you’ll recognise — anything you like.')
			.max(120, 'A shorter name will be easier to spot.'),
		url: z.string().optional(),
		enabled: z.boolean(),
		sourceId: z.string().optional(),
		ics: z.string().optional(),
		fileName: z.string().optional()
	}).superRefine((v, ctx) => {
		// The one axis this form branches on: can this kind be polled (so it needs
		// a link) or not (so it needs a file)? Never `kind === 'ics_url'` — a new
		// pollable kind must be a data change, never a code change.
		if (isPollableCalendarSource(v.kind)) {
			const url = v.url?.trim() ?? '';
			if (!url) {
				ctx.addIssue({
					code: 'custom',
					path: ['url'],
					message: 'Paste the .ics address your other calendar gives you.'
				});
			} else if (!z.url().safeParse(url).success) {
				ctx.addIssue({
					code: 'custom',
					path: ['url'],
					message: 'That doesn’t look like a web address yet — it usually starts with https://.'
				});
			}
		} else if (!v.sourceId && !v.ics) {
			// Replacing the file of an existing calendar is optional; the first
			// import has nothing to import without one.
			ctx.addIssue({
				code: 'custom',
				path: ['ics'],
				message: 'Choose a .ics file to bring in.'
			});
		}
	});
	type CalendarSourceForm = z.infer<typeof CalendarSourceForm>;

	const seed = (s: CalendarSource | null): CalendarSourceForm => ({
		sourceId: s?.id,
		kind: s?.kind ?? defaultKind,
		name: s?.name ?? '',
		url: s?.url ?? '',
		enabled: s?.enabled ?? true
	});

	const form = superForm(defaults(seed(null), zod4(CalendarSourceForm)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(CalendarSourceForm),
		resetForm: false,
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			const d = f.data;
			const name = d.name.trim();
			// The browser is the only reliable read of the user's real zone (no
			// device row on web, and a hand-typed profile city is never geocoded),
			// so the server would otherwise resolve zoned/UTC ICS times against UTC
			// and shift every event. Captured here and persisted on the source so
			// the background poller reuses it.
			const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
			const url = d.url?.trim() ?? '';
			const target = editing;
			try {
				if (target) {
					upsertLocal(
						await api.updateCalendarSource(target.id, {
							name,
							enabled: d.enabled,
							...(isPollableCalendarSource(target.kind) ? { url } : {})
						})
					);
					// A replacement file re-imports over the same source, so its events
					// swap in place instead of arriving as a second calendar.
					if (d.ics) {
						applyResult(
							await api.importCalendarFile({ sourceId: target.id, ics: d.ics, timeZone })
						);
					}
				} else if (!isPollableCalendarSource(d.kind)) {
					applyResult(await api.importCalendarFile({ name, ics: d.ics ?? '', timeZone }));
				} else {
					const created = await api.createCalendarSource({
						kind: d.kind,
						name,
						url,
						enabled: d.enabled,
						timeZone
					});
					upsertLocal(created);
					applyResult(await api.syncCalendarSource(created.id));
				}
				open = false;
			} catch (e) {
				// Say it where the problem is. A subscription link in a standalone
				// mode is a fact about the link field, not a mystery about the form.
				if (e instanceof ServerRequiredError) {
					setError(
						f,
						'url',
						'Subscription links need a server connection. A file import works right here.'
					);
				} else {
					setError(f, 'That didn’t go through. Have another go in a moment.');
				}
			}
		}
	});
	const { form: formData, enhance, submitting, reset } = form;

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
		reset({ data: seed(null) });
		open = true;
	}
	function openEdit(s: CalendarSource) {
		editing = s;
		reset({ data: seed(s) });
		open = true;
	}

	async function onFilePicked(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		// The file's TEXT is the form value — that is what `importCalendarFile`
		// takes, and holding it here means submit never has to re-read the disk.
		$formData.ics = await file.text();
		$formData.fileName = file.name;
		// Name the calendar after the file the first time, so the common path is
		// pick-and-done; anything the user typed always wins.
		if (!$formData.name.trim()) {
			$formData.name = file.name.replace(/\.ics$/i, '').slice(0, 120);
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

	async function refresh(s: CalendarSource) {
		if (refreshing) return;
		refreshing = s.id;
		try {
			// Send the browser's zone so a refresh corrects a source connected
			// before we captured one — refresh should heal, not just re-fetch.
			const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
			applyResult(await api.syncCalendarSource(s.id, timeZone));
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
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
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
										<Loader size="sm" />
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
	<form method="POST" use:enhance class="space-y-4">
		{#if !editing && KIND_ITEMS.length > 1}
			<Form.Field {form} name="kind">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>How would you like to add it?</Form.Label>
						<SegmentedControl
							{...props}
							value={$formData.kind}
							onValueChange={(v) => ($formData.kind = (v as CalendarSourceKind) || defaultKind)}
							items={KIND_ITEMS}
							aria-label="How would you like to add it"
						/>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		<Form.Field {form} name="name">
			<Form.Control>
				{#snippet children({ props })}
					<Form.Label>Name</Form.Label>
					<Input {...props} bind:value={$formData.name} placeholder="e.g. Work, Family" />
				{/snippet}
			</Form.Control>
			<Form.Description>Yours to recognise it by — anything you like.</Form.Description>
			<Form.FieldErrors />
		</Form.Field>

		{#if isPollableCalendarSource(editing?.kind ?? $formData.kind)}
			<Form.Field {form} name="url">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>Subscription link</Form.Label>
						<Input
							{...props}
							type="url"
							bind:value={$formData.url}
							placeholder="https://…/basic.ics"
							autocomplete="off"
						/>
					{/snippet}
				</Form.Control>
				<Form.Description>
					The secret .ics address your other calendar offers under sharing or export. Pendi checks
					it for you now and then.
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
		{:else}
			<Form.Field {form} name="ics">
				<Form.Control>
					{#snippet children({ props })}
						<Form.Label>{editing ? 'Replace the file' : 'Calendar file'}</Form.Label>
						<input
							bind:this={fileInput}
							type="file"
							accept=".ics,text/calendar"
							class="hidden"
							onchange={onFilePicked}
						/>
						<div class="flex items-center gap-2">
							<Button
								{...props}
								type="button"
								variant="outline"
								size="sm"
								onclick={() => fileInput?.click()}
							>
								<FileUp class="size-4" />
								{$formData.fileName ? 'Choose another' : 'Choose a .ics file'}
							</Button>
							{#if $formData.fileName}
								<span class="min-w-0 truncate text-xs text-muted-foreground"
									>{$formData.fileName}</span
								>
							{/if}
						</div>
					{/snippet}
				</Form.Control>
				<Form.Description>
					{#if editing}
						Optional. A new file replaces this calendar's events.
					{:else}
						Export from your other calendar app, then pick the file here.
					{/if}
				</Form.Description>
				<Form.FieldErrors />
			</Form.Field>
		{/if}

		{#if editing}
			<Form.Field {form} name="enabled">
				<Form.Control>
					{#snippet children({ props })}
						<div class="flex items-center justify-between gap-3 rounded-xl border p-3">
							<div class="min-w-0">
								<Form.Label>Plan around it</Form.Label>
								<p class="text-xs text-muted-foreground">
									Off keeps the calendar here but leaves your days free of it.
								</p>
							</div>
							<Switch {...props} bind:checked={$formData.enabled} />
						</div>
					{/snippet}
				</Form.Control>
				<Form.FieldErrors />
			</Form.Field>
			{#if editing.lastSyncStatus === 'error' && editing.lastSyncError}
				<p class="rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground">
					Last time Pendi looked: {editing.lastSyncError}
				</p>
			{/if}
		{/if}

		<Form.Button class="w-full" disabled={$submitting}>
			{#if $submitting}
				<Loader size="sm" />
			{/if}
			{editing ? 'Save calendar' : 'Add calendar'}
		</Form.Button>
	</form>
</ResponsiveModal>
