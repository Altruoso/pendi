<script lang="ts">
	import { OnboardingProfile, type Sex } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import PersonalFields from './settings/personal-fields.svelte';
	import AmenitiesEditor from './settings/amenities-editor.svelte';
	import CommitmentsEditor from './settings/commitments-editor.svelte';
	import GoalsEditor from './settings/goals-editor.svelte';

	let {
		initial,
		submitLabel = 'Save',
		onsubmit
	}: {
		initial?: Partial<OnboardingProfile> | null;
		submitLabel?: string;
		onsubmit: (profile: OnboardingProfile) => Promise<void> | void;
	} = $props();

	const initialData = {
		name: '',
		age: 30,
		sex: 'prefer_not_to_say' as Sex,
		wake: '07:00',
		sleep: '23:00',
		amenities: [] as string[],
		commitments: [],
		goals: [],
		location: { label: '' },
		cycle: { enabled: false, avgCycleLength: 28, lastPeriodStart: undefined },
		...initial
	};

	const form = superForm(defaults(initialData, zod4(OnboardingProfile)), {
		SPA: true,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (f.valid) await onsubmit(f.data);
		}
	});
	const { enhance, submitting } = form;
</script>

<form method="POST" use:enhance class="space-y-8">
	<section class="space-y-4">
		<h2 class="text-lg font-medium">About you</h2>
		<PersonalFields {form} />
	</section>

	<section class="space-y-4 border-t pt-6">
		<h2 class="text-lg font-medium">Amenities</h2>
		<AmenitiesEditor {form} />
	</section>

	<section class="space-y-4 border-t pt-6">
		<h2 class="text-lg font-medium">Commitments</h2>
		<CommitmentsEditor {form} />
	</section>

	<section class="space-y-4 border-t pt-6">
		<h2 class="text-lg font-medium">Goals &amp; hobbies</h2>
		<GoalsEditor {form} />
	</section>

	<Form.Button disabled={$submitting} class="w-full sm:w-auto">
		{$submitting ? 'Saving…' : submitLabel}
	</Form.Button>
</form>
