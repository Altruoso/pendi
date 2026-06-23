<script lang="ts">
	// The profile wizard — web's onboarding steps 2–5 (the account step lives
	// in /welcome). Saves through the active backend: POST /profile on remote
	// modes, the embedded database on local.
	import { OnboardingProfile, type Amenity, type Sex } from '@pendi/types';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { cn } from '@pendi/ui';
	import * as Form from '@pendi/ui/form';
	import { Button } from '@pendi/ui/button';
	import { Checkbox } from '@pendi/ui/checkbox';
	import { Label } from '@pendi/ui/label';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import PersonalFields from '@pendi/app-core/components/settings/personal-fields';
	import CommitmentsEditor from '@pendi/app-core/components/settings/commitments-editor';
	import AmenitiesEditor from '@pendi/app-core/components/settings/amenities-editor';
	import GoalsEditor from '@pendi/app-core/components/settings/goals-editor';
	import {
		api,
		auth,
		consentNow,
		hasPendingConsent,
		setPendingConsent,
		takePendingConsent
	} from '@pendi/app-core';
	import { conn } from '$lib/conn.svelte';

	const steps = ['About you', 'Commitments', 'Amenities', 'Hobbies'];
	const TOTAL = steps.length;
	let step = $state(1);
	let saveError = $state('');

	// On remote modes the account step (in /welcome) normally captures consent. A
	// social login from there sets none, so ask here before finishing. Local mode
	// has no account, so it never needs consent. Keyed to `step` so it re-reads
	// after we stash the acceptance and advance.
	let over13 = $state(false);
	let acceptedLegal = $state(false);
	let consentError = $state('');
	const needsInlineConsent = $derived(
		conn.mode !== 'local' && auth.isLoggedIn && step >= 1 && !hasPendingConsent()
	);

	const COPY: Record<number, [string, string]> = {
		1: [
			'A little about you',
			'Just the basics so Pendi can read your energy. Change anything later.'
		],
		2: [
			'Your commitments',
			'Work, school, classes — the fixed anchors Pendi builds around. Add any, or skip for now.'
		],
		3: ['What you have access to', 'Gym, kitchen, park… so suggestions fit your day. Optional.'],
		4: [
			'What you want in your days',
			'Add goals and hobbies — Pendi fits them around your energy. There’s no cap.'
		]
	};

	const initialData = {
		name: '',
		// No age/dob default — the user picks a date of birth, which derives age.
		sex: 'prefer_not_to_say' as Sex,
		wake: '07:00',
		sleep: '23:00',
		amenities: [] as Amenity[],
		commitments: [],
		goals: [],
		location: { label: '' },
		cycle: { enabled: false, avgCycleLength: 28, lastPeriodStart: undefined },
		essentials: {}
	};

	const form = superForm(defaults(initialData, zod4(OnboardingProfile)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (!f.valid) return;
			saveError = '';
			try {
				// Attach the consent accepted at the account step (or inline below).
				const consent = takePendingConsent();
				await api.saveProfile(consent ? { ...f.data, consent } : f.data);
				await goto('/');
			} catch {
				saveError =
					conn.mode === 'local'
						? "Couldn't save your profile to the local database."
						: "Couldn't save your profile — check your connection.";
			}
		}
	});
	const { form: formData, errors, enhance, submitting, validate } = form;

	onMount(async () => {
		// Quick-start name from /welcome/local; an existing profile pre-fills.
		const seeded = page.url.searchParams.get('name');
		if (seeded) $formData.name = seeded;
		try {
			const existing = await api.getProfile();
			if (existing) $formData = { ...$formData, ...existing };
		} catch {
			// New profile — nothing to prefill.
		}
	});

	// The only step with required, non-defaulted fields is "About you".
	const STEP1_FIELDS = ['name', 'dob', 'sex', 'wake', 'sleep', 'location.label'] as const;
	async function next() {
		if (step === 1) {
			// `dob` is optional in the schema (legacy profiles lack it); require it
			// explicitly here so an empty picker can't slip through.
			if (!$formData.dob) {
				$errors.dob = ['Please enter your date of birth.'];
				return;
			}
			if (needsInlineConsent) {
				if (!(over13 && acceptedLegal)) {
					consentError = 'Please confirm your age and accept the Privacy Policy and Terms.';
					return;
				}
				setPendingConsent(consentNow());
			}
			const results = await Promise.all(STEP1_FIELDS.map((f) => validate(f)));
			if (results.some((errs) => errs && errs.length)) return;
		}
		step = Math.min(step + 1, TOTAL);
	}
	function back() {
		step = Math.max(step - 1, 1);
	}
</script>

<main class="mx-auto max-w-2xl px-5 py-12 pb-28">
	<header class="mb-8 space-y-4">
		<div class="space-y-1.5">
			<div class="flex gap-1.5">
				{#each steps as label, i (label)}
					<div class={cn('h-1.5 flex-1 rounded-full', i < step ? 'bg-primary' : 'bg-muted')}></div>
				{/each}
			</div>
			<p class="text-xs text-muted-foreground">
				Step {step} of {TOTAL} · {steps[step - 1]}
				{#if conn.mode === 'local'}<span class="ml-1">· local, on this device</span>{/if}
			</p>
		</div>

		<div class="space-y-2">
			<h1 class="font-display text-3xl font-semibold tracking-tight">{COPY[step][0]}</h1>
			<p class="text-muted-foreground">{COPY[step][1]}</p>
		</div>
	</header>

	<form method="POST" use:enhance class="space-y-8">
		{#if step === 1}
			<PersonalFields {form} />
			{#if needsInlineConsent}
				<div class="space-y-3 rounded-xl border p-4">
					<p class="text-sm font-medium">One quick thing</p>
					<div class="flex items-start gap-2.5">
						<Checkbox bind:checked={over13} id="ob-over13" class="mt-0.5" />
						<Label for="ob-over13" class="font-normal">I am 13 or older.</Label>
					</div>
					<div class="flex items-start gap-2.5">
						<Checkbox bind:checked={acceptedLegal} id="ob-legal" class="mt-0.5" />
						<Label for="ob-legal" class="font-normal">
							I agree to the
							<a
								href="/privacy"
								target="_blank"
								rel="noreferrer"
								class="text-primary underline underline-offset-4">Privacy Policy</a
							>
							and
							<a
								href="/terms"
								target="_blank"
								rel="noreferrer"
								class="text-primary underline underline-offset-4">Terms of Service</a
							>.
						</Label>
					</div>
					{#if consentError}<p class="text-sm text-destructive">{consentError}</p>{/if}
				</div>
			{/if}
		{:else if step === 2}
			<CommitmentsEditor {form} />
		{:else if step === 3}
			<AmenitiesEditor {form} />
		{:else if step === 4}
			<GoalsEditor {form} />
		{/if}

		{#if saveError}
			<p class="text-sm text-destructive">{saveError}</p>
		{/if}

		<div class="flex items-center justify-between border-t pt-5">
			<Button type="button" variant="ghost" onclick={back} disabled={step === 1}>
				<ChevronLeft class="mr-1 size-4" /> Back
			</Button>
			{#if step < TOTAL}
				<Button type="button" onclick={next}>
					Continue <ChevronRight class="ml-1 size-4" />
				</Button>
			{:else}
				<Form.Button disabled={$submitting}>
					{$submitting ? 'Saving…' : 'Finish setup'}
				</Form.Button>
			{/if}
		</div>
	</form>
</main>
