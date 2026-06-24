<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import { Button } from '@pendi/ui/button';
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
	<h2 class="flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
		<Guitar class="size-5 text-primary" /> Recurring practices
	</h2>
	<p class="text-sm text-muted-foreground">
		The practices you want to keep showing up for — Pendi threads them through your week by energy
		and cadence. (Pursuits above are the ones with a finish line.)
	</p>
	<GoalsEditor {form} />
	<div class="sm:flex sm:justify-end">
		<Button onclick={onsave} disabled={saving} class="w-full sm:w-auto">
			{saving ? 'Saving…' : 'Save changes'}
		</Button>
	</div>
</section>
