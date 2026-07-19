<script lang="ts">
	/**
	 * The light onboarding touch for attention style (docs/ATTENTION_STYLE.md
	 * §8): four soft, non-exclusive phrases inside act 1, fully skippable, all
	 * defaulted to unset. Each phrase flips one focusStyle dial; the full
	 * editor lives in Settings › How you focus and always wins later.
	 */
	import type { SuperForm } from 'sveltekit-superforms';
	import type { FocusStyle, OnboardingProfile } from '@pendi/types';

	// `framed` keeps the standalone card look; onboarding's collapsed "tell
	// Pendi a bit more" disclosure renders it bare (framed={false}).
	let { form, framed = true }: { form: SuperForm<OnboardingProfile>; framed?: boolean } = $props();
	const { form: formData } = form;

	type QuickKey = 'activation' | 'disengagement' | 'loadShape' | 'recharge';
	const PHRASES: { key: QuickKey; value: string; label: string }[] = [
		{ key: 'activation', value: 'hard', label: 'Getting started is the hard part' },
		{ key: 'disengagement', value: 'sticky', label: 'Once I am in, stopping is hard' },
		{ key: 'loadShape', value: 'shorter-varied', label: 'I need variety to stay engaged' },
		{ key: 'recharge', value: 'engaged', label: 'Doing things recharges me more than resting' }
	];

	function normalize(next: FocusStyle): FocusStyle | undefined {
		return Object.values(next).some((v) => v !== undefined) ? next : undefined;
	}
	function toggle(key: QuickKey, value: string) {
		const cur = $formData.focusStyle ?? {};
		const next = { ...cur, [key]: cur[key] === value ? undefined : value };
		$formData.focusStyle = normalize(next) as FocusStyle | undefined;
	}
</script>

<div class={framed ? 'mt-6 space-y-3 rounded-xl border p-4' : 'space-y-3'}>
	<p class="text-sm font-medium">
		How do you tend to work? <span class="font-normal text-muted-foreground">(optional)</span>
	</p>
	<div class="flex flex-wrap gap-1.5">
		{#each PHRASES as p (p.key)}
			{@const on = $formData.focusStyle?.[p.key] === p.value}
			<button
				type="button"
				class="rounded-2xl border px-3 py-1.5 text-left text-sm leading-snug transition-colors {on
					? 'border-primary/50 bg-primary/10 font-medium'
					: 'text-muted-foreground hover:bg-muted'}"
				aria-pressed={on}
				onclick={() => toggle(p.key, p.value)}
			>
				{p.label}
			</button>
		{/each}
	</div>
	<p class="text-xs text-muted-foreground">
		Pendi shapes days around whatever you pick, and you can tune this anytime in Settings. Skipping
		it is a fine answer.
	</p>
</div>
