<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import SectionHeader from '@pendi/ui/section-header';
	import { CalendarClock, Home } from '@lucide/svelte';
	import CommitmentsEditor from '$lib/components/settings/commitments-editor.svelte';
	import AmenitiesEditor from '$lib/components/settings/amenities-editor.svelte';

	let {
		form,
		saving,
		onsave
	}: {
		form: SuperForm<OnboardingProfile>;
		saving: boolean;
		onsave: () => void;
	} = $props();
	const { form: formData } = form;
</script>

<div class="space-y-10">
	<p class="text-sm text-muted-foreground">
		The fixed shape of your week and what you've got to work with — Pendi plans around these.
	</p>

	<section class="space-y-3">
		<SectionHeader
			icon={CalendarClock}
			title="Commitments"
			subtitle="Work, school, classes, appointments — the anchors your day is built around."
		/>
		<CommitmentsEditor {form} />
	</section>

	<section class="space-y-3">
		<SectionHeader
			icon={Home}
			title="Amenities"
			subtitle="Gym, kitchen, park, your setup — what you can reach for when Pendi plans."
		/>
		<AmenitiesEditor {form} goals={$formData.goals} />
	</section>

	<div class="sm:flex sm:justify-end">
		<Button onclick={onsave} disabled={saving} class="w-full sm:w-auto">
			{saving ? 'Saving…' : 'Save changes'}
		</Button>
	</div>
</div>
