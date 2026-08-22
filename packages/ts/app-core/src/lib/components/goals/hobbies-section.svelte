<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { Guitar } from '@lucide/svelte';
	import GoalsEditor from '$lib/components/settings/goals-editor.svelte';

	// Recurring practices. The editor owns its own section header and writes into the
	// shared profile form, which the Life page autosaves — there is no "Save" step.
	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
</script>

<section>
	<GoalsEditor
		{form}
		icon={Guitar}
		title="Recurring practices"
		subtitle="The things you want to keep showing up for."
	/>
</section>
