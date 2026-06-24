<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
	import SectionHeader from '@pendi/ui/section-header';
	import { Guitar } from '@lucide/svelte';
	import GoalsEditor from '$lib/components/settings/goals-editor.svelte';

	let {
		form,
		saving,
		onsave
	}: {
		form: SuperForm<OnboardingProfile>;
		saving: boolean;
		onsave: () => void;
	} = $props();
</script>

<section class="space-y-3 border-t pt-8">
	<SectionHeader
		icon={Guitar}
		title="Recurring practices"
		subtitle="The practices you want to keep showing up for — Pendi threads them through your week by energy and cadence. (Pursuits above are the ones with a finish line.)"
	/>
	<GoalsEditor {form} />
	<div class="sm:flex sm:justify-end">
		<Button onclick={onsave} disabled={saving} class="w-full sm:w-auto">
			{saving ? 'Saving…' : 'Save changes'}
		</Button>
	</div>
</section>
