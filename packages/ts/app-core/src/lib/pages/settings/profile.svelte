<script lang="ts">
	import { OnboardingProfile } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Form from '@pendi/ui/form';
	import PersonalFields from '$lib/components/settings/personal-fields.svelte';
	import { getSettingsCtx } from '$lib/components/settings/context.js';

	const ctx = getSettingsCtx();
	const form = superForm(defaults(ctx.profile, zod4(OnboardingProfile)), {
		SPA: true,
		// Keep what the user typed — never snap back to the seed, even on a
		// failed save (superforms SPA resets to defaults otherwise).
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile),
		async onUpdate({ form: f }) {
			if (f.valid) await ctx.save(f.data);
		}
	});
	const { enhance, submitting } = form;
</script>

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">Personal details</h1>
	<p class="text-sm text-muted-foreground">The basics Pendi uses to shape days around you.</p>
</header>

<form method="POST" use:enhance class="space-y-6">
	<PersonalFields {form} />
	<Form.Button disabled={$submitting} class="w-full sm:w-auto">
		{$submitting ? 'Saving…' : 'Save changes'}
	</Form.Button>
</form>
