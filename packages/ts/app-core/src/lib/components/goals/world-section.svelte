<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { CalendarClock, CalendarSync, Home } from '@lucide/svelte';
	import CommitmentsEditor from '$lib/components/settings/commitments-editor.svelte';
	import CalendarSourcesEditor from '$lib/components/settings/calendar-sources-editor.svelte';
	import AmenitiesEditor from '$lib/components/settings/amenities-editor.svelte';

	// The standing shape of your world: the fixed anchors and what you have to work
	// with. Each editor owns its own section header (icon + title + `+ Add`) and
	// writes straight into the shared profile form, which the Life page autosaves —
	// so there is no "Save" step here; an edit just sticks. Calendars are the one
	// exception to the shared-form part: imported events are their own records
	// (they can't live on the profile, which is rebuilt from scratch on every
	// save), so that editor persists through the api as you go — same no-Save feel.
	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;
</script>

<div class="space-y-2">
	<CommitmentsEditor
		{form}
		icon={CalendarClock}
		title="Commitments"
		subtitle="The fixed anchors your day is built around."
	/>
	<CalendarSourcesEditor
		icon={CalendarSync}
		title="Calendars"
		subtitle="What's already booked elsewhere. Pendi plans around it, never over it."
	/>
	<AmenitiesEditor
		{form}
		goals={$formData.goals}
		icon={Home}
		title="Amenities"
		subtitle="Spaces and gear Pendi can plan around."
	/>
</div>
