<script lang="ts">
	// Places & check-ins settings. Places are profile data and this page ships
	// on every platform; only the enable/permission section is mobile-gated
	// (arrival.visible — the geolocation bridge exists there). A place is
	// taught once (search / pasted maps link / current position) and any
	// activity can then carry it; arriving during the activity's window earns
	// a warm "mark it done?" — never pressure, never a missed-check-in nag.
	import { MapPin, Pencil, Trash2 } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import type { KnownPlace, OnboardingProfile } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Switch } from '@pendi/ui/switch';
	import * as Select from '@pendi/ui/select';
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { api } from '$lib/api.js';
	import { arrival } from '$lib/arrival.svelte.js';
	import { runtime } from '$lib/runtime.js';
	import { loadProfile } from '$lib/profile.js';
	import PlacePicker from '$lib/components/settings/place-picker.svelte';
	import SuggestionChip from '$lib/components/settings/suggestion-chip.svelte';
	import {
		AMENITY_CATEGORIES,
		AMENITY_ICON,
		AMENITY_LABEL
	} from '$lib/components/settings/labels.js';

	const onDevice = runtime.mode() === 'on-device';

	const RADII: { v: number; l: string }[] = [
		{ v: 100, l: 'Snug — about 100 m' },
		{ v: 150, l: 'Typical — about 150 m' },
		{ v: 250, l: 'Roomy — about 250 m' },
		{ v: 500, l: 'A big campus — about 500 m' },
		{ v: 1000, l: 'The whole area — about 1 km' }
	];

	let profile = $state<OnboardingProfile | null>(null);
	let loadingProfile = $state(true);
	let busy = $state(false);
	let modalOpen = $state(false);

	/** The add/edit draft; `id` empty means "new". */
	let draft = $state({
		id: '',
		label: '',
		lat: undefined as number | undefined,
		lon: undefined as number | undefined,
		radiusM: 150,
		category: 'other' as KnownPlace['category'],
		autoConfirm: false
	});
	const draftReady = $derived(
		draft.label.trim().length > 0 && draft.lat != null && draft.lon != null
	);

	$effect(() => {
		void (async () => {
			try {
				profile = await loadProfile();
			} finally {
				loadingProfile = false;
			}
		})();
	});

	const places = $derived(profile?.places ?? []);

	// Seeded suggestions — prefill the add form from what Pendi already knows;
	// nothing is ever committed without the user finishing the form.
	const seeds = $derived.by(() => {
		if (!profile || places.length > 0) return [];
		const out: { label: string; category: KnownPlace['category']; blurb: string }[] = [];
		if (profile.location?.label) {
			out.push({ label: 'Home', category: 'home', blurb: 'Where your day starts and lands.' });
		}
		for (const a of profile.amenities) {
			if ((a.category === 'fitness' || a.category === 'outdoor') && out.length < 4) {
				out.push({
					label: a.label,
					category: a.category,
					blurb: 'Pin it so showing up counts.'
				});
			}
		}
		for (const c of profile.commitments) {
			if (c.location && out.length < 5) {
				out.push({ label: c.location, category: 'other', blurb: `From “${c.label}”.` });
			}
		}
		return out;
	});

	function openAdd(seed?: { label: string; category: KnownPlace['category'] }) {
		draft = {
			id: '',
			label: seed?.label ?? '',
			lat: undefined,
			lon: undefined,
			radiusM: 150,
			category: seed?.category ?? 'other',
			autoConfirm: false
		};
		modalOpen = true;
	}

	function openEdit(p: KnownPlace) {
		draft = {
			id: p.id,
			label: p.label,
			lat: p.lat,
			lon: p.lon,
			radiusM: p.radiusM,
			category: p.category,
			autoConfirm: p.autoConfirm
		};
		modalOpen = true;
	}

	function onPicked(p: { label: string; lat?: number; lon?: number }) {
		// Prefill, never commit: keep a label the user already typed/edited.
		if (!draft.label.trim() || draft.lat == null) draft.label = p.label;
		draft.lat = p.lat;
		draft.lon = p.lon;
	}

	async function persist(next: KnownPlace[], done: string) {
		busy = true;
		try {
			profile = await api.savePlaces(next);
			toast.success(done);
			modalOpen = false;
		} catch {
			toast.error("Couldn't save that place.");
		} finally {
			busy = false;
		}
	}

	function saveDraft() {
		if (!draftReady || !profile) return;
		const place: KnownPlace = {
			id: draft.id || crypto.randomUUID(),
			label: draft.label.trim(),
			lat: draft.lat!,
			lon: draft.lon!,
			radiusM: draft.radiusM,
			category: draft.category,
			autoConfirm: draft.autoConfirm
		};
		const next = draft.id ? places.map((p) => (p.id === draft.id ? place : p)) : [...places, place];
		void persist(next, draft.id ? 'Place updated.' : `${place.label} saved.`);
	}

	function remove(p: KnownPlace) {
		void persist(
			places.filter((x) => x.id !== p.id),
			`${p.label} removed. Blocks pointing at it just stop checking in.`
		);
	}

	async function setEnabled(v: boolean) {
		if (v) {
			const granted = await arrival.connect();
			if (granted) toast.success('Check-ins on. Pendi only looks when you tap a check-in.');
			else
				toast('Location was declined.', {
					description: 'Check-in notifications still work — Pendi will just ask instead of knowing.'
				});
		} else {
			await arrival.disconnect();
			toast('Check-ins off.', { description: 'Your places are kept; nothing else changes.' });
		}
	}

	const radiusLabel = (v: number) => RADII.find((r) => r.v === v)?.l ?? `About ${v} m`;
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Places & check-ins</h1>
	<p class="text-sm text-muted-foreground">
		Teach Pendi your places — the gym, the studio, that café — and arriving during a planned block
		earns a gentle "mark it done?".
	</p>
</header>

<div class="space-y-6">
	{#if arrival.visible}
		<section class="space-y-3 rounded-xl border p-4">
			<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div class="flex items-start gap-3">
					<MapPin
						class="mt-0.5 size-5 shrink-0 {arrival.status === 'connected'
							? 'text-primary'
							: 'text-muted-foreground'}"
					/>
					<div class="space-y-0.5">
						<Label for="arrival-enabled" class="font-medium">Arrival check-ins</Label>
						<p class="text-sm text-muted-foreground">
							{arrival.status === 'connected'
								? 'On — a check-in notification arrives when a placed block starts.'
								: arrival.status === 'denied'
									? 'On, without location — Pendi asks instead of knowing. Grant location in system settings to verify arrivals.'
									: 'A one-time While-Using-the-App location permission.'}
						</p>
					</div>
				</div>
				<Switch
					id="arrival-enabled"
					checked={arrival.status === 'connected' || arrival.status === 'denied'}
					onCheckedChange={(v) => void setEnabled(v)}
				/>
			</div>
		</section>
	{/if}

	<section class="space-y-3">
		<div class="flex items-center justify-between">
			<h2 class="text-sm font-medium text-muted-foreground">Your places</h2>
			<Button variant="outline" size="sm" onclick={() => openAdd()} disabled={loadingProfile}>
				Add a place
			</Button>
		</div>

		{#if places.length}
			<div class="divide-y overflow-hidden rounded-xl border">
				{#each places as p (p.id)}
					{@const Icon = AMENITY_ICON[p.category]}
					<div class="flex items-center gap-3 p-3">
						<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
							<Icon class="size-4" />
						</span>
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm font-medium">{p.label}</p>
							<p class="truncate text-xs text-muted-foreground">
								{AMENITY_LABEL[p.category]} · within ~{p.radiusM} m{p.autoConfirm
									? ' · checks off on its own'
									: ''}
							</p>
						</div>
						<Button variant="ghost" size="icon" onclick={() => openEdit(p)} title="Edit">
							<Pencil class="size-4" />
						</Button>
						<Button
							variant="ghost"
							size="icon"
							onclick={() => remove(p)}
							disabled={busy}
							title="Remove"
						>
							<Trash2 class="size-4" />
						</Button>
					</div>
				{/each}
			</div>
		{:else if !loadingProfile}
			<div class="space-y-2.5 rounded-xl border border-dashed p-4">
				<p class="text-sm text-muted-foreground">
					No places yet. {seeds.length ? 'Start with what Pendi already knows:' : ''}
				</p>
				{#each seeds as s (s.label)}
					<SuggestionChip
						label={s.label}
						blurb={s.blurb}
						icon={AMENITY_ICON[s.category]}
						onadd={() => openAdd(s)}
					/>
				{/each}
			</div>
		{/if}
	</section>

	<p class="rounded-lg bg-muted/50 px-3 py-2.5 text-sm leading-relaxed text-muted-foreground">
		{#if onDevice}
			Your location is read on this phone, only at the moment of a check-in, matched against your
			saved places right here — and never stored or sent anywhere.
		{:else}
			Your live location is read on your phone, only at the moment of a check-in, and never leaves
			it. Only the places you save here sync to your Pendi account so your other devices can plan
			with them.
		{/if}
		Missing a check-in does nothing at all — a skipped gym day is a normal day.
	</p>
</div>

<ResponsiveModal
	bind:open={modalOpen}
	title={draft.id ? 'Edit place' : 'Add a place'}
	description="Search, paste a maps link, or use where you're standing."
>
	<div class="space-y-4">
		{#if draft.lat == null}
			<PlacePicker onpicked={onPicked} />
		{:else}
			<div class="flex items-center gap-2 rounded-lg border px-3 py-2.5">
				<MapPin class="size-4 shrink-0 text-primary" />
				<p class="min-w-0 flex-1 truncate text-sm">Pinned. Adjust the details below.</p>
				<Button
					variant="ghost"
					size="sm"
					onclick={() => {
						draft.lat = undefined;
						draft.lon = undefined;
					}}
				>
					Re-pick
				</Button>
			</div>
		{/if}

		<div class="space-y-1">
			<Label for="place-label">Name</Label>
			<Input id="place-label" bind:value={draft.label} placeholder="Cult Gym, Sector 70" />
		</div>

		<div class="grid grid-cols-2 gap-3">
			<div class="space-y-1">
				<Label>Counts as arrived within</Label>
				<Select.Root
					type="single"
					value={String(draft.radiusM)}
					onValueChange={(v) => (draft.radiusM = Number(v))}
				>
					<Select.Trigger class="w-full">{radiusLabel(draft.radiusM)}</Select.Trigger>
					<Select.Content>
						{#each RADII as r (r.v)}
							<Select.Item value={String(r.v)} label={r.l} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
			<div class="space-y-1">
				<Label>Kind</Label>
				<Select.Root type="single" bind:value={draft.category}>
					<Select.Trigger class="w-full">{AMENITY_LABEL[draft.category]}</Select.Trigger>
					<Select.Content>
						{#each AMENITY_CATEGORIES as c (c.v)}
							<Select.Item value={c.v} label={c.l} />
						{/each}
					</Select.Content>
				</Select.Root>
			</div>
		</div>

		<div class="flex items-center justify-between gap-3 rounded-lg border p-3">
			<div class="space-y-0.5">
				<Label for="place-auto" class="text-sm font-medium">Check off on its own</Label>
				<p class="text-xs text-muted-foreground">
					Arriving here marks the block done without asking — with an undo, always.
				</p>
			</div>
			<Switch id="place-auto" bind:checked={draft.autoConfirm} />
		</div>

		{#if draft.label.trim() && draft.lat == null}
			<p class="text-xs text-muted-foreground">
				Pick a suggestion, link, or your position above so Pendi knows where this is.
			</p>
		{/if}

		<div class="flex justify-end gap-2">
			<Button variant="ghost" onclick={() => (modalOpen = false)}>Cancel</Button>
			<Button onclick={saveDraft} disabled={!draftReady || busy}>
				{busy ? 'Saving…' : draft.id ? 'Save changes' : 'Add place'}
			</Button>
		</div>
	</div>
</ResponsiveModal>
