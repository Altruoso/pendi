<script lang="ts">
	import type { SuperForm } from 'sveltekit-superforms';
	import type { OnboardingProfile } from '@pendi/types';
	import * as Form from '@pendi/ui/form';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { X, Plus } from '@lucide/svelte';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	let draft = $state('');
	function add() {
		const v = draft.trim();
		if (v && !$formData.amenities.includes(v)) $formData.amenities = [...$formData.amenities, v];
		draft = '';
	}
</script>

<Form.Field {form} name="amenities">
	<Label>What do you have access to?</Label>
	<Form.Description>
		Gym, kitchen, park, home office, a bike… so suggestions fit your day.
	</Form.Description>
	<div class="flex gap-2">
		<Input
			bind:value={draft}
			placeholder="Add an amenity"
			onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
		/>
		<Button type="button" variant="outline" size="icon" onclick={add}>
			<Plus class="size-4" />
		</Button>
	</div>
	{#if $formData.amenities.length}
		<div class="flex flex-wrap gap-2">
			{#each $formData.amenities as a (a)}
				<span class="flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs">
					{a}
					<button
						type="button"
						aria-label="Remove {a}"
						onclick={() => ($formData.amenities = $formData.amenities.filter((x) => x !== a))}
					>
						<X class="size-3" />
					</button>
				</span>
			{/each}
		</div>
	{/if}
	<Form.FieldErrors />
</Form.Field>
