<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { Guitar } from '@lucide/svelte';
	import GoalsEditor from '$lib/components/settings/goals-editor.svelte';

	// Recurring practices, nested under "what I'm tending". The editor owns its
	// section header (icon + title + `+ Add`) and writes into the shared profile
	// form, which the Life page autosaves — no separate "Save" step.
	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
</script>

<section class="border-t pt-8">
	<GoalsEditor
		{form}
		icon={Guitar}
		title="Recurring practices"
		subtitle="The things you want to keep showing up for."
	/>
</section>
