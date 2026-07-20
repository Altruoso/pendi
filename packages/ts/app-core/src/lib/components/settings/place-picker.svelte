<script lang="ts">
	import type { PlaceCandidate } from '@pendi/types';
	import * as Command from '@pendi/ui/command';
	import { MapPin, LoaderCircle, Link2, LocateFixed } from '@lucide/svelte';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';

	// The known-places picker: search (business-capable — kind 'any' lifts the
	// city bias), paste any maps link (Google/Apple/OSM/geo:, resolved
	// server-side or on-device), or use the current position. Every path only
	// PREFILLS via `onpicked` — the caller's form is where the user confirms.
	// Extracted from location-field.svelte, which stays profile-form-coupled.
	let {
		onpicked
	}: {
		onpicked: (p: { label: string; lat?: number; lon?: number }) => void;
	} = $props();

	let query = $state('');
	let candidates = $state<PlaceCandidate[]>([]);
	let loading = $state(false);
	let resolving = $state(false);
	let session = newSession();
	let reqSeq = 0;

	const q = $derived(query.trim());
	const isUrl = $derived(/^(https?:\/\/|geo:)/i.test(q));
	const geoBridge = runtime.geolocation();

	function newSession(): string {
		try {
			return crypto.randomUUID();
		} catch {
			return `${Date.now()}-${Math.random()}`;
		}
	}

	// Debounced type-ahead with stale-response drop; URLs never hit search.
	$effect(() => {
		const term = q;
		if (isUrl || term.length < 3) {
			candidates = [];
			loading = false;
			return;
		}
		loading = true;
		const mine = ++reqSeq;
		const t = setTimeout(async () => {
			try {
				const res = await api.placesAutocomplete(term, { session, kind: 'any' });
				if (mine === reqSeq) candidates = res.candidates;
			} catch {
				if (mine === reqSeq) candidates = [];
			} finally {
				if (mine === reqSeq) loading = false;
			}
		}, 250);
		return () => clearTimeout(t);
	});

	async function pick(c: PlaceCandidate) {
		if (resolving) return;
		let { lat, lon } = c;
		if ((lat == null || lon == null) && typeof api.placeDetails === 'function') {
			resolving = true;
			try {
				const d = await api.placeDetails(c.id, { session });
				if (d) {
					lat = d.lat;
					lon = d.lon;
				}
			} catch {
				/* fall through — caller requires coords and will say so */
			} finally {
				resolving = false;
			}
		}
		session = newSession();
		onpicked({ label: c.label, lat, lon });
	}

	async function pasteUrl() {
		if (resolving || !isUrl) return;
		resolving = true;
		try {
			const res = await api.resolvePlaceUrl(q);
			if (res.resolved && res.lat != null && res.lon != null) {
				onpicked({ label: res.label ?? 'Pinned place', lat: res.lat, lon: res.lon });
				query = '';
			} else {
				// Not resolvable — keep the query so the user can search instead.
				candidates = [];
			}
		} catch {
			/* offline — search still works */
		} finally {
			resolving = false;
		}
	}

	async function useCurrentPosition() {
		if (resolving || !geoBridge) return;
		resolving = true;
		try {
			if ((await geoBridge.checkPermission()) !== 'granted') {
				if ((await geoBridge.requestPermission()) !== 'granted') return;
			}
			const fix = await geoBridge.getCurrentPosition();
			if (fix) onpicked({ label: q || 'Right here', lat: fix.lat, lon: fix.lon });
		} finally {
			resolving = false;
		}
	}
</script>

<Command.Root shouldFilter={false} class="rounded-lg border">
	<Command.Input bind:value={query} placeholder="Search, or paste a maps link…" />
	<Command.List>
		{#if loading || resolving}
			<div class="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
				<LoaderCircle class="size-4 animate-spin" />
				{resolving ? 'Getting that spot…' : 'Searching…'}
			</div>
		{:else if isUrl}
			<Command.Group heading="Pasted link">
				<Command.Item value="resolve-url" onSelect={pasteUrl}>
					<Link2 class="size-4 text-muted-foreground" />
					<span class="flex-1 truncate">Use this maps link</span>
				</Command.Item>
			</Command.Group>
		{:else if !candidates.length}
			<div class="px-3 py-4 text-sm text-muted-foreground">
				{q.length < 3
					? 'Type at least 3 letters, or paste a link from your maps app.'
					: 'No matches — try the full name, or paste a maps link.'}
			</div>
		{/if}
		{#if candidates.length && !isUrl}
			<Command.Group heading="Places">
				{#each candidates as c (c.id)}
					<Command.Item value={c.id} onSelect={() => pick(c)}>
						<MapPin class="size-4 text-muted-foreground" />
						<div class="min-w-0 flex-1">
							<p class="truncate text-sm">{c.label}</p>
							{#if c.secondary}
								<p class="truncate text-xs text-muted-foreground">{c.secondary}</p>
							{/if}
						</div>
					</Command.Item>
				{/each}
			</Command.Group>
		{/if}
		{#if geoBridge && !isUrl}
			<Command.Group heading="Right here">
				<Command.Item value="current-position" onSelect={useCurrentPosition}>
					<LocateFixed class="size-4 text-muted-foreground" />
					<span class="flex-1 truncate">
						Use my current position{q ? ` as “${q}”` : ''}
					</span>
				</Command.Item>
			</Command.Group>
		{/if}
	</Command.List>
</Command.Root>
