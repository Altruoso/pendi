<script lang="ts">
	import { OnboardingProfile, type Sex } from '@pendi/types';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { X, Plus } from '@lucide/svelte';

	let {
		initial,
		submitLabel = 'Save',
		onsubmit
	}: {
		initial?: Partial<OnboardingProfile> | null;
		submitLabel?: string;
		onsubmit: (profile: OnboardingProfile) => Promise<void> | void;
	} = $props();

	// Snapshot the initial profile once — the form owns its state thereafter.
	const init = initial;
	let name = $state(init?.name ?? '');
	let age = $state(init?.age ?? 30);
	let sex = $state<Sex>(init?.sex ?? 'prefer_not_to_say');
	let wake = $state(init?.wake ?? '07:00');
	let sleep = $state(init?.sleep ?? '23:00');
	let amenities = $state<string[]>(init?.amenities ?? []);
	let interests = $state(init?.interests ?? []);
	let locationLabel = $state(init?.location?.label ?? '');
	let cycleEnabled = $state(init?.cycle?.enabled ?? false);
	let lastPeriodStart = $state(init?.cycle?.lastPeriodStart ?? '');
	let avgCycleLength = $state(init?.cycle?.avgCycleLength ?? 28);

	let amenityDraft = $state('');
	let interestDraft = $state('');
	let cadenceDraft = $state(3);
	let errors = $state<string[]>([]);
	let busy = $state(false);

	function addAmenity() {
		const v = amenityDraft.trim();
		if (v && !amenities.includes(v)) amenities = [...amenities, v];
		amenityDraft = '';
	}
	function addInterest() {
		const v = interestDraft.trim();
		if (v && !interests.some((i) => i.label === v))
			interests = [...interests, { label: v, cadencePerWeek: cadenceDraft }];
		interestDraft = '';
	}
	const cadenceLabel = (n: number) => (n >= 7 ? 'daily' : n >= 3 ? 'a few times a week' : 'weekly');

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		errors = [];
		const candidate = {
			name,
			age: Number(age),
			sex,
			wake,
			sleep,
			amenities,
			interests,
			location: { label: locationLabel },
			cycle: cycleEnabled
				? {
						enabled: true,
						lastPeriodStart: lastPeriodStart || undefined,
						avgCycleLength: Number(avgCycleLength)
					}
				: undefined
		};
		const parsed = OnboardingProfile.safeParse(candidate);
		if (!parsed.success) {
			errors = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
			return;
		}
		busy = true;
		try {
			await onsubmit(parsed.data);
		} finally {
			busy = false;
		}
	}

	const selectClass =
		'border-input bg-card focus-visible:ring-ring h-9 w-full rounded-md border px-3 text-sm focus-visible:ring-2 focus-visible:outline-none';
</script>

<form class="space-y-6" onsubmit={submit}>
	<div class="grid gap-4 sm:grid-cols-2">
		<div class="space-y-1.5">
			<Label for="name">What should we call you?</Label>
			<Input id="name" bind:value={name} placeholder="Your name" />
		</div>
		<div class="space-y-1.5">
			<Label for="age">Age</Label>
			<Input id="age" type="number" min="13" max="120" bind:value={age} />
		</div>
		<div class="space-y-1.5">
			<Label for="sex">Sex</Label>
			<select id="sex" class={selectClass} bind:value={sex}>
				<option value="female">Female</option>
				<option value="male">Male</option>
				<option value="other">Other</option>
				<option value="prefer_not_to_say">Prefer not to say</option>
			</select>
		</div>
		<div class="space-y-1.5">
			<Label for="location">Where are you?</Label>
			<Input id="location" bind:value={locationLabel} placeholder="City or region" />
		</div>
		<div class="space-y-1.5">
			<Label for="wake">Usually wake at</Label>
			<Input id="wake" type="time" bind:value={wake} />
		</div>
		<div class="space-y-1.5">
			<Label for="sleep">Usually sleep at</Label>
			<Input id="sleep" type="time" bind:value={sleep} />
		</div>
	</div>

	<!-- Amenities -->
	<div class="space-y-2">
		<Label>What do you have access to?</Label>
		<p class="text-xs text-muted-foreground">
			Gym, kitchen, park, home office, a bike… so suggestions fit your day.
		</p>
		<div class="flex gap-2">
			<Input
				bind:value={amenityDraft}
				placeholder="Add an amenity"
				onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addAmenity())}
			/>
			<Button type="button" variant="outline" size="icon" onclick={addAmenity}>
				<Plus class="size-4" />
			</Button>
		</div>
		{#if amenities.length}
			<div class="flex flex-wrap gap-2">
				{#each amenities as a (a)}
					<span class="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
						{a}
						<button
							type="button"
							aria-label="Remove {a}"
							onclick={() => (amenities = amenities.filter((x) => x !== a))}
						>
							<X class="size-3" />
						</button>
					</span>
				{/each}
			</div>
		{/if}
	</div>

	<!-- Interests -->
	<div class="space-y-2">
		<Label>What do you love?</Label>
		<p class="text-xs text-muted-foreground">
			Music, art, games, anime, reading… and how often you'd like to make time for them.
		</p>
		<div class="flex gap-2">
			<Input
				bind:value={interestDraft}
				placeholder="Add an interest"
				onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addInterest())}
			/>
			<select class="{selectClass} w-44" bind:value={cadenceDraft}>
				<option value={7}>daily</option>
				<option value={3}>a few times a week</option>
				<option value={1}>weekly</option>
			</select>
			<Button type="button" variant="outline" size="icon" onclick={addInterest}>
				<Plus class="size-4" />
			</Button>
		</div>
		{#if interests.length}
			<div class="flex flex-wrap gap-2">
				{#each interests as i (i.label)}
					<span class="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
						{i.label} · {cadenceLabel(i.cadencePerWeek)}
						<button
							type="button"
							aria-label="Remove {i.label}"
							onclick={() => (interests = interests.filter((x) => x.label !== i.label))}
						>
							<X class="size-3" />
						</button>
					</span>
				{/each}
			</div>
		{/if}
	</div>

	<!-- Cycle (opt-in) -->
	<div class="space-y-2 rounded-xl border p-4">
		<label class="flex items-center gap-2 text-sm font-medium">
			<input type="checkbox" bind:checked={cycleEnabled} class="size-4" />
			Tune my days to my cycle (optional)
		</label>
		<p class="text-xs text-muted-foreground">
			If you menstruate, Pendi can gently lighten the load on lower-energy days. Entirely optional,
			private, and always overridable.
		</p>
		{#if cycleEnabled}
			<div class="grid gap-4 pt-1 sm:grid-cols-2">
				<div class="space-y-1.5">
					<Label for="lps">First day of your last period</Label>
					<Input id="lps" type="date" bind:value={lastPeriodStart} />
				</div>
				<div class="space-y-1.5">
					<Label for="acl">Average cycle length (days)</Label>
					<Input id="acl" type="number" min="20" max="40" bind:value={avgCycleLength} />
				</div>
			</div>
		{/if}
	</div>

	{#if errors.length}
		<ul class="space-y-1 text-sm text-destructive">
			{#each errors as err (err)}<li>{err}</li>{/each}
		</ul>
	{/if}

	<Button type="submit" disabled={busy} class="w-full sm:w-auto">
		{busy ? 'Saving…' : submitLabel}
	</Button>
</form>
