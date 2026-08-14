<script lang="ts">
	// The Weather widget's OWN config UI (lives with the widget, opened from the
	// board's edit-mode gear). One thing to decide: which places this tile pages
	// through, and in what order.
	//
	// HOME IS PINNED AND UNDELETABLE. It is a pointer at the profile's location
	// rather than a copy of it (see {@link WeatherPlaceRef}), so it renames itself
	// when the profile moves — and a weather tile that can be configured into
	// showing nowhere you live is a tile that can be configured into being wrong
	// about the day it sits on.
	//
	// THE PICKER IS AN ACCELERATOR, NOT A GATE. `ctx.searchPlaces` is the same
	// geocoding the settings location field uses, and when it is absent (or finds
	// nothing, or the person just keeps typing) the typed text is still a place:
	// it is stored as a bare label and the server geocodes it on the way to a
	// reading, exactly as it does for a label-only profile. Nobody is blocked from
	// adding a city because a suggestion list did not appear.
	import ResponsiveModal from '@pendi/ui/responsive-modal';
	import { Button } from '@pendi/ui/button';
	import { Input } from '@pendi/ui/input';
	import { cn } from '@pendi/ui/utils';
	import { ArrowDown, ArrowUp, House, LocateFixed, MapPin, Plus, Search, X } from '@lucide/svelte';
	import type { PlaceCandidate } from '@pendi/types';
	import { MAX_WEATHER_PLACES, type WeatherPlaceRef } from '../../types.js';
	import { normalizeWeatherPlaces, weatherPlaceKey } from './places.js';

	let {
		open = $bindable(false),
		initial = {},
		homeLabel,
		searchPlaces,
		currentPosition,
		onsave
	}: {
		open?: boolean;
		/** The widget's current config, so re-opening pre-fills the list. */
		initial?: Record<string, unknown>;
		/** What the profile's location is called today — shown on the pinned row so
		 *  the list reads as places rather than as one abstract "home". */
		homeLabel?: string;
		searchPlaces?: (query: string) => Promise<PlaceCandidate[]>;
		/** Absent where the platform cannot locate — the row is then not offered at
		 *  all, rather than offered and certain to fail. */
		currentPosition?: (opts?: {
			force?: boolean;
		}) => Promise<{ lat: number; lon: number; at: number } | null>;
		onsave: (cfg: { places: WeatherPlaceRef[] }) => void;
	} = $props();

	let places = $state<WeatherPlaceRef[]>([{ source: 'home' }]);
	let query = $state('');
	let candidates = $state<PlaceCandidate[]>([]);
	let searching = $state(false);
	let locating = $state(false);
	/** Shown only after an ask that came back empty — a denied prompt is a normal
	 *  answer, and the row has to say so where it was pressed rather than adding a
	 *  page that renders an error. */
	let locateFailed = $state(false);

	// Seed from the current config each time the modal opens — through the SAME
	// reader the tile pages with, so what this list shows and what the tile shows
	// cannot drift apart.
	let wasOpen = false;
	$effect(() => {
		if (open && !wasOpen) {
			places = normalizeWeatherPlaces((initial as { places?: unknown }).places);
			query = '';
			candidates = [];
		}
		wasOpen = open;
	});

	// Debounced type-ahead, with a monotonic sequence so fast typing never lands a
	// stale list — the settings field's own contract, kept identical here.
	let reqSeq = 0;
	$effect(() => {
		const term = query.trim();
		if (!searchPlaces || term.length < 3) {
			candidates = [];
			searching = false;
			return;
		}
		searching = true;
		const mine = ++reqSeq;
		const t = setTimeout(async () => {
			try {
				const res = await searchPlaces(term);
				if (mine === reqSeq) candidates = res.slice(0, 5);
			} catch {
				if (mine === reqSeq) candidates = [];
			} finally {
				if (mine === reqSeq) searching = false;
			}
		}, 250);
		return () => clearTimeout(t);
	});

	const full = $derived(places.length >= MAX_WEATHER_PLACES);
	const canAddTyped = $derived(query.trim().length >= 2 && !full);
	const hasDevice = $derived(places.some((p) => p.source === 'device'));

	/**
	 * Add "Current location" — but ask the device FIRST.
	 *
	 * The fix is thrown away; what it is for is the permission prompt and the
	 * proof that this platform will answer. Adding the page and discovering only
	 * on the board that the browser said no is how a config gains a row that does
	 * nothing, on a surface with no room to explain itself.
	 */
	async function addCurrent() {
		if (!currentPosition || locating || full || hasDevice) return;
		locating = true;
		locateFailed = false;
		try {
			const fix = await currentPosition({ force: true });
			if (fix) places = [...places, { source: 'device' }];
			else locateFailed = true;
		} catch {
			locateFailed = true;
		} finally {
			locating = false;
		}
	}

	function add(label: string, lat?: number, lon?: number) {
		const trimmed = label.trim();
		if (!trimmed || full) return;
		// Same place twice is two identical pages and one wasted request.
		const already = places.some(
			(p) => p.source === 'custom' && p.location.label.toLowerCase() === trimmed.toLowerCase()
		);
		if (!already) {
			places = [
				...places,
				{
					source: 'custom',
					location: { label: trimmed, ...(lat != null && lon != null ? { lat, lon } : {}) }
				}
			];
		}
		query = '';
		candidates = [];
	}

	function remove(i: number) {
		places = places.filter((_, k) => k !== i);
	}

	/** Move a place one slot, never past home — the first row is the one the tile
	 *  opens on, and that is home's by definition. */
	function move(i: number, delta: number) {
		const j = i + delta;
		if (i < 1 || j < 1 || j >= places.length) return;
		const next = places.slice();
		[next[i], next[j]] = [next[j], next[i]];
		places = next;
	}

	function labelOf(p: WeatherPlaceRef): string {
		if (p.source === 'home') return homeLabel || 'Your location';
		if (p.source === 'device') return 'Current location';
		return p.location.label;
	}

	function save() {
		onsave({ places });
		open = false;
	}
</script>

<ResponsiveModal
	bind:open
	title="Weather"
	description="The places this tile shows. Swipe between them on the board."
>
	<div class="space-y-4">
		<ul class="space-y-1.5">
			{#each places as p, i (weatherPlaceKey(p))}
				<li
					class={cn(
						'flex items-center gap-2 rounded-xl border p-2.5',
						p.source === 'home' && 'bg-muted/40'
					)}
				>
					{#if p.source === 'home'}
						<House class="size-4 shrink-0 text-primary" />
					{:else if p.source === 'device'}
						<LocateFixed class="size-4 shrink-0 text-muted-foreground" />
					{:else}
						<MapPin class="size-4 shrink-0 text-muted-foreground" />
					{/if}
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium">{labelOf(p)}</span>
						{#if p.source === 'home'}
							<span class="block text-xs text-muted-foreground">
								From your profile — changes when you change it
							</span>
						{:else if p.source === 'device'}
							<span class="block text-xs text-muted-foreground">
								Wherever you are when you look — asked for, never tracked
							</span>
						{/if}
					</span>
					{#if p.source !== 'home'}
						<div class="flex shrink-0 items-center gap-0.5">
							<Button
								variant="ghost"
								size="icon"
								class="size-8"
								disabled={i <= 1}
								aria-label="Move {labelOf(p)} up"
								onclick={() => move(i, -1)}
							>
								<ArrowUp class="size-4" />
							</Button>
							<Button
								variant="ghost"
								size="icon"
								class="size-8"
								disabled={i >= places.length - 1}
								aria-label="Move {labelOf(p)} down"
								onclick={() => move(i, 1)}
							>
								<ArrowDown class="size-4" />
							</Button>
							<Button
								variant="ghost"
								size="icon"
								class="size-8"
								aria-label="Remove {labelOf(p)}"
								onclick={() => remove(i)}
							>
								<X class="size-4" />
							</Button>
						</div>
					{/if}
				</li>
			{/each}
		</ul>

		<div class="space-y-2">
			<div class="relative">
				<Search
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					bind:value={query}
					disabled={full}
					class="pl-8"
					placeholder={full
						? `That's ${MAX_WEATHER_PLACES} places — the most a tile holds`
						: 'Add a place'}
					aria-label="Add a place"
					onkeydown={(e: KeyboardEvent) => {
						if (e.key === 'Enter' && canAddTyped) {
							e.preventDefault();
							add(query);
						}
					}}
				/>
			</div>

			{#if candidates.length}
				<ul class="space-y-1">
					{#each candidates as c (c.id)}
						<li>
							<button
								type="button"
								class="w-full rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted/60"
								onclick={() => add(c.label, c.lat, c.lon)}
							>
								<span class="block truncate">{c.label}</span>
							</button>
						</li>
					{/each}
				</ul>
			{:else if canAddTyped}
				<!-- No suggestions (none matched, or nothing is wired to suggest): what
				     was typed is still a place, and the server geocodes it. -->
				<Button variant="outline" size="sm" class="w-full" onclick={() => add(query)}>
					<Plus class="mr-1.5 size-4" />
					Add “{query.trim()}”
				</Button>
			{:else if searching}
				<p class="px-1 text-xs text-muted-foreground">Looking…</p>
			{/if}

			<!-- Offered only where it can work and only once — "wherever I am" twice
			     is the same page twice. It asks the device on press, so the browser's
			     permission prompt arrives attached to the thing that wanted it. -->
			{#if currentPosition && !hasDevice}
				<Button
					variant="outline"
					size="sm"
					class="w-full"
					disabled={full || locating}
					onclick={addCurrent}
				>
					<LocateFixed class="mr-1.5 size-4" />
					{locating ? 'Finding you…' : 'Use my current location'}
				</Button>
				{#if locateFailed}
					<p class="px-1 text-xs text-muted-foreground">
						Couldn’t get your location. Check the permission, or search for the place instead.
					</p>
				{/if}
			{/if}
		</div>
	</div>

	<div class="mt-4 flex justify-end gap-2">
		<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
		<Button onclick={save}>Save</Button>
	</div>
</ResponsiveModal>
