<script lang="ts">
	/**
	 * Settings › How you focus — the attention-style dials
	 * (docs/ATTENTION_STYLE.md). Dials are taps, not typing, so the page
	 * autosaves quietly like the Life tab; there is no Save button to hunt for.
	 * Everything is optional and reversible, and unset means Pendi plans
	 * exactly the usual way.
	 */
	import { OnboardingProfile } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import { toast } from 'svelte-sonner';
	import FocusStyleFields from '$lib/components/settings/focus-style-fields.svelte';
	import { getSettingsCtx } from '$lib/components/settings/context.js';

	const ctx = getSettingsCtx();
	const form = superForm(defaults(ctx.profile, zod4(OnboardingProfile)), {
		SPA: true,
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile)
	});
	const { form: formData } = form;

	// Quiet autosave, same shape as the Life tab: debounce a burst of taps into
	// one save, never save the seed or an unchanged form.
	let autoState = $state<'idle' | 'saving' | 'saved'>('idle');
	let seededSnap: string | null = JSON.stringify($state.snapshot($formData));
	let inflight = false;
	let savedFlashTimer: ReturnType<typeof setTimeout> | undefined;

	async function autosave() {
		if (inflight) return;
		const r = await form.validateForm({ update: false });
		if (!r.valid) return;
		const data = $state.snapshot($formData) as OnboardingProfile;
		const snap = JSON.stringify(data);
		if (snap === seededSnap) return;
		inflight = true;
		autoState = 'saving';
		try {
			await ctx.save(data);
			seededSnap = snap;
			autoState = 'saved';
			clearTimeout(savedFlashTimer);
			savedFlashTimer = setTimeout(() => (autoState = 'idle'), 2000);
		} catch {
			autoState = 'idle';
			toast.error("Couldn't save just now. We'll keep trying.");
		} finally {
			inflight = false;
		}
	}

	$effect(() => {
		const snap = JSON.stringify($state.snapshot($formData));
		if (seededSnap === null || snap === seededSnap) return;
		const t = setTimeout(() => void autosave(), 800);
		return () => clearTimeout(t);
	});
</script>

<header class="mb-8 space-y-1">
	<div class="flex items-baseline justify-between gap-3">
		<h1 class="font-display text-2xl font-semibold tracking-tight">How you focus</h1>
		{#if autoState !== 'idle'}
			<span class="text-xs text-muted-foreground" aria-live="polite">
				{autoState === 'saving' ? 'Saving…' : 'Saved'}
			</span>
		{/if}
	</div>
	<p class="text-sm text-muted-foreground">
		How you work is yours. Pick whatever sounds like you; anything you skip, Pendi plans the usual
		way. Changes save on their own.
	</p>
</header>

<form method="POST" onsubmit={(e) => e.preventDefault()}>
	<FocusStyleFields {form} />
</form>
