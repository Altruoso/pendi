<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile, PlaceCandidate } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import * as Popover from '@pendi/ui/popover';
	import * as Command from '@pendi/ui/command';
	import { buttonVariants } from '@pendi/ui/button';
	import { cn } from '@pendi/ui/utils';
	import { MapPin, LoaderCircle, ChevronsUpDown } from '@lucide/svelte';
	import { api } from '$lib/api.js';

	// Operates on the profile form's `location` object. The picker resolves a
	// precise place (lat/lon/timezone) so weather stops guessing — but free text
	// still works: anything typed and committed is stored as a bare label the
	// server geocodes, exactly as before (the picker is an accelerator, not a gate).
	let {
		form,
		label = 'Where are you?'
	}: {
		form: SuperForm<OnboardingProfile>;
		/** Field label — overridden where a surrounding heading already asks the
		 *  question (the onboarding location micro-step), so it never reads twice. */
		label?: string;
	} = $props();
	const { form: formData } = form;

	let open = $state(false);
	let query = $state('');
	let candidates = $state<PlaceCandidate[]>([]);
	let loading = $state(false);
	let resolving = $state(false);
	let session = $state('');
	let reqSeq = 0;

	const currentLabel = $derived($formData.location?.label ?? '');
	const q = $derived(query.trim());
	const pickerAvailable = typeof api.placesAutocomplete === 'function';

	function newSession(): string {
		try {
			return crypto.randomUUID();
		} catch {
			return `${Date.now()}-${Math.random()}`;
		}
	}

	// Fresh Google session token each time the picker opens (couples the
	// autocomplete burst with its details call for billing).
	$effect(() => {
		if (open) {
			session = newSession();
			query = '';
			candidates = [];
		}
	});

	// Debounced type-ahead. A monotonic sequence drops out-of-order responses so
	// fast typing never lands a stale list.
	$effect(() => {
		const term = q;
		if (!pickerAvailable || term.length < 3) {
			candidates = [];
			loading = false;
			return;
		}
		loading = true;
		const mine = ++reqSeq;
		const t = setTimeout(async () => {
			try {
				const res = await api.placesAutocomplete(term, { session });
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
		if (resolving) return; // a details lookup is already in flight
		let { lat, lon, timezone } = c;
		// Google candidates arrive without coords — resolve them now (with a
		// spinner, since this round-trip can be slow).
		if ((lat == null || lon == null) && typeof api.placeDetails === 'function') {
			resolving = true;
			try {
				const d = await api.placeDetails(c.id, { session });
				if (d) {
					lat = d.lat;
					lon = d.lon;
					timezone = d.timezone ?? timezone;
				}
			} catch {
				// Coords didn't resolve — store the label; the server geocodes it.
			} finally {
				resolving = false;
			}
		}
		$formData.location = { label: c.label, lat, lon, timezone };
		close();
	}

	// Keep whatever the user typed as a bare label — the legacy server-geocoded path.
	function commitFreeText() {
		if (!q) return;
		$formData.location = { label: q };
		close();
	}

	function close() {
		open = false;
		query = '';
		candidates = [];
		session = newSession();
	}
</script>

<Form.Field {form} name="location.label">
	<Form.Control>
		{#snippet children({ props })}
			<Form.Label>{label}</Form.Label>
			{#if pickerAvailable}
				<Popover.Root bind:open>
					<Popover.Trigger
						{...props}
						class={cn(
							buttonVariants({ variant: 'outline' }),
							'w-full justify-between font-normal',
							!currentLabel && 'text-muted-foreground'
						)}
					>
						<span class="flex min-w-0 items-center gap-2">
							<MapPin class="size-4 shrink-0 text-muted-foreground" />
							<span class="truncate">{currentLabel || 'City or region'}</span>
						</span>
						<ChevronsUpDown class="size-4 shrink-0 opacity-50" />
					</Popover.Trigger>
					<Popover.Content class="w-(--bits-popover-anchor-width) p-0" align="start">
						<Command.Root shouldFilter={false}>
							<Command.Input bind:value={query} placeholder="Search for your city…" />
							<Command.List>
								{#if loading || resolving}
									<div class="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
										<LoaderCircle class="size-4 animate-spin" />
										{resolving ? 'Getting that spot…' : 'Searching…'}
									</div>
								{:else if !candidates.length}
									<!-- Plain markup, not Command.Empty: with a synthetic free-text
									     item always present, Empty's count-based gate never fires. -->
									<div class="px-3 py-4 text-sm text-muted-foreground">
										{q.length < 3
											? 'Type at least 3 letters to search.'
											: 'No matches. You can still use what you typed below.'}
									</div>
								{/if}
								{#if candidates.length}
									<Command.Group heading="Places">
										{#each candidates as c (c.id)}
											<Command.Item value={c.id} onSelect={() => pick(c)}>
												<MapPin class="size-4 text-muted-foreground" />
												<div class="min-w-0 flex-1">
													<p class="truncate text-sm">{c.label}</p>
													{#if c.secondary}
														<p class="truncate text-xs text-muted-foreground">
															{c.secondary}
														</p>
													{/if}
												</div>
											</Command.Item>
										{/each}
									</Command.Group>
								{/if}
								{#if q}
									<Command.Group heading="Use what you typed">
										<Command.Item value={`free:${q}`} onSelect={commitFreeText}>
											<MapPin class="size-4 text-muted-foreground" />
											<span class="flex-1 truncate">
												Use <span class="font-medium">{q}</span>
											</span>
										</Command.Item>
									</Command.Group>
								{/if}
							</Command.List>
						</Command.Root>
					</Popover.Content>
				</Popover.Root>
			{:else}
				<!-- No geocoding service reachable — plain text still works. -->
				<input
					{...props}
					bind:value={$formData.location.label}
					placeholder="City or region"
					class={cn(buttonVariants({ variant: 'outline' }), 'w-full justify-start font-normal')}
				/>
			{/if}
		{/snippet}
	</Form.Control>
	<Form.Description>
		Pick your place so Pendi reads the right local weather into your day.
	</Form.Description>
	<Form.FieldErrors />
</Form.Field>
