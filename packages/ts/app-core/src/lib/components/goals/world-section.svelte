<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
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
		<h2 class="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
			<CalendarClock class="size-5 text-primary" /> Commitments
		</h2>
		<p class="text-sm text-muted-foreground">
			Work, school, classes, appointments — the anchors your day is built around.
		</p>
		<CommitmentsEditor {form} />
	</section>

	<section class="space-y-3">
		<h2 class="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
			<Home class="size-5 text-primary" /> Amenities
		</h2>
		<p class="text-sm text-muted-foreground">
			Gym, kitchen, park, your setup — what you can reach for when Pendi plans.
		</p>
		<AmenitiesEditor {form} goals={$formData.goals} />
	</section>

	<div class="sm:flex sm:justify-end">
		<Button onclick={onsave} disabled={saving} class="w-full sm:w-auto">
			{saving ? 'Saving…' : 'Save changes'}
		</Button>
	</div>
</div>
