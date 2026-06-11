<script lang="ts">
	// Native cut of the web amenities editor: curated presets + free text only.
	// Server-backed extras (AI ideas, game search w/ box art, tag enrichment)
	// stay web-side until the shared services context exists.
	import type { SuperForm } from 'sveltekit-superforms';
	import type { Amenity, OnboardingProfile } from '@pendi/types';
	import { filterAmenityPresets, type AmenityPreset } from '@pendi/presets';
	import * as Form from '@pendi/ui/form';
	import * as Tabs from '@pendi/ui/tabs';
	import { Input } from '@pendi/ui/input';
	import { Label } from '@pendi/ui/label';
	import { Button } from '@pendi/ui/button';
	import { X, Plus } from '@lucide/svelte';
	import { AMENITY_CATEGORIES, AMENITY_ICON } from './labels';
	import SuggestionChip from './suggestion-chip.svelte';

	let { form }: { form: SuperForm<OnboardingProfile> } = $props();
	const { form: formData } = form;

	let tab = $state('yours');

	const has = (label: string) =>
		$formData.amenities.some((a) => a.label.toLowerCase() === label.toLowerCase());

	function push(a: Amenity) {
		if (has(a.label)) return;
		$formData.amenities = [...$formData.amenities, a];
	}
	function remove(label: string) {
		$formData.amenities = $formData.amenities.filter((a) => a.label !== label);
	}

	let draft = $state('');
	function add() {
		const v = draft.trim();
		if (v && !has(v)) push({ label: v, category: 'other', tags: [] });
		draft = '';
	}

	const presetGroups = $derived.by(() => {
		const open = filterAmenityPresets($formData.amenities);
		return AMENITY_CATEGORIES.map((c) => ({
			...c,
			items: open.filter((p) => p.category === c.v)
		})).filter((g) => g.items.length > 0);
	});
	function addPreset(p: AmenityPreset) {
		push({ label: p.label, category: p.category, tags: p.tags, imageUrl: p.imageUrl });
	}
</script>

<Form.Field {form} name="amenities">
	<Label>What do you have access to?</Label>
	<Form.Description>
		Spaces, gear, and games — a VR headset means rainy-day cardio is still on the table.
	</Form.Description>

	<Tabs.Root bind:value={tab} class="w-full">
		<Tabs.List class="grid w-full grid-cols-2">
			<Tabs.Trigger value="yours">Yours</Tabs.Trigger>
			<Tabs.Trigger value="suggestions">Suggestions</Tabs.Trigger>
		</Tabs.List>

		<Tabs.Content value="yours" class="space-y-4 pt-3">
			<div class="flex gap-2">
				<Input
					bind:value={draft}
					placeholder="Add anything — gym, balcony, tablet…"
					onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
				/>
				<Button type="button" variant="outline" size="icon" onclick={add} aria-label="Add amenity">
					<Plus class="size-4" />
				</Button>
			</div>

			{#if $formData.amenities.length}
				<ul class="grid grid-cols-1 gap-2 sm:grid-cols-2">
					{#each $formData.amenities as a (a.label)}
						{@const Icon = AMENITY_ICON[a.category]}
						<li class="flex items-center gap-2.5 rounded-xl border p-2.5">
							{#if a.imageUrl}
								<img
									src={a.imageUrl}
									alt=""
									class="size-9 shrink-0 rounded-md object-cover"
									loading="lazy"
								/>
							{:else}
								<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
									<Icon class="size-4" />
								</span>
							{/if}
							<span class="min-w-0 flex-1">
								<span class="block truncate text-sm font-medium">{a.label}</span>
								{#if a.tags.length}
									<span class="block truncate text-xs text-muted-foreground"
										>{a.tags.slice(0, 4).join(' · ')}</span
									>
								{/if}
							</span>
							<button
								type="button"
								class="text-muted-foreground transition-colors hover:text-destructive"
								aria-label="Remove {a.label}"
								onclick={() => remove(a.label)}
							>
								<X class="size-4" />
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted-foreground">
					Nothing yet — add your spaces and gear, or browse the suggestions tab.
				</p>
			{/if}
		</Tabs.Content>

		<Tabs.Content value="suggestions" class="space-y-5 pt-3">
			{#each presetGroups as group (group.v)}
				<div class="space-y-2">
					<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
						{group.l}
					</p>
					<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{#each group.items as p (p.id)}
							<SuggestionChip
								label={p.label}
								blurb={p.blurb ?? p.tags.slice(0, 3).join(' · ')}
								icon={AMENITY_ICON[p.category]}
								onadd={() => addPreset(p)}
							/>
						{/each}
					</div>
				</div>
			{/each}
		</Tabs.Content>
	</Tabs.Root>
	<Form.FieldErrors />
</Form.Field>
