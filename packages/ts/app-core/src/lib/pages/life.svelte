<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { OnboardingProfile, type Pursuit, type TrackedMedia } from '@pendi/types';
	import { superForm, defaults } from 'sveltekit-superforms';
	import { zod4, zod4Client } from 'sveltekit-superforms/adapters';
	import * as Tabs from '@pendi/ui/tabs';
	import { Button } from '@pendi/ui/button';
	import { Check, Info, Sparkles, Sprout, User, Focus, UtensilsCrossed } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { api } from '$lib/api.js';
	import { auth, isLoggedInOrLocal } from '$lib/auth.svelte.js';
	import { loadProfile, saveProfile } from '$lib/profile.js';
	import { errorMessage } from '$lib/error-message.js';
	import { createProfileAutosave } from '$lib/profile-form-guard.js';
	import { useSyncedTab } from '$lib/use-synced-tab.svelte.js';
	import { consumeLifeIntent, lifeIntent } from '$lib/life-intent.svelte.js';
	import { lifeSignal } from '$lib/life-signal.svelte.js';
	import { celebrate } from '$lib/confetti.js';
	import BalanceSection from '$lib/components/goals/balance-section.svelte';
	import PursuitsSection from '$lib/components/goals/pursuits-section.svelte';
	import RhythmsSection from '$lib/components/goals/rhythms-section.svelte';
	import HobbiesSection from '$lib/components/goals/hobbies-section.svelte';
	import ProjectsSection from '$lib/components/goals/projects-section.svelte';
	import CommittedTimeSection from '$lib/components/goals/committed-time-section.svelte';
	import ContinueRail from '$lib/components/goals/continue-rail.svelte';
	import MediaListsSection from '$lib/components/goals/media-lists-section.svelte';
	import TrackersSection from '$lib/components/goals/trackers-section.svelte';
	import WorldSection from '$lib/components/goals/world-section.svelte';
	import LifeSection from '$lib/components/life-section.svelte';
	import AboutYouFields from '$lib/components/settings/about-you-fields.svelte';
	import FocusStyleFields from '$lib/components/settings/focus-style-fields.svelte';
	import BreaksFields from '$lib/components/settings/breaks-fields.svelte';
	import SystemBioSection from '$lib/components/goals/system-bio-section.svelte';
	import PendiChat from '$lib/components/chat/pendi-chat.svelte';

	// The Life hub. Pendi is the AI chat over every anchor below; the forms stay
	// the manual door.
	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let profile = $state<OnboardingProfile | null>(null);
	// Gates only the system-bio auto-generation affordance; the manual forms
	// render for everyone.
	let aiAvailable = $state(false);

	const tab = useSyncedTab(['pendi', 'you', 'reflect'] as const, 'pendi');

	// Deep links in the wild still name the sub-tabs that merged into 'you'.
	$effect(() => {
		const raw = page.url.searchParams.get('tab');
		if (raw === 'mylife' || raw === 'tending' || raw === 'me') tab.value = 'you';
	});

	// ONE form shared by every You-tab section that edits the profile, so saving
	// from any of them cannot clobber another's edits.
	const form = superForm(defaults(zod4(OnboardingProfile)), {
		SPA: true,
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile)
	});
	const { form: formData } = form;

	// The tab autosaves (`createProfileAutosave` owns the timeline). The profile
	// saves as ONE row, so a single invalid value anywhere holds the whole tab —
	// which is why it can never be swallowed, and why saving a trimmed-down "valid
	// part" would be the same data loss with a reassuring label on it.
	let autoState = $state<'idle' | 'saving' | 'saved'>('idle');
	/** Non-null while the profile will not validate — the whole tab is unsaved,
	 *  and this says so and says where. Outranks the Saving…/Saved flash. */
	let blockedNotice = $state<string | null>(null);
	let savedFlashTimer: ReturnType<typeof setTimeout> | undefined;

	const autosave = createProfileAutosave<OnboardingProfile>({
		read: () => {
			const data = $state.snapshot($formData) as OnboardingProfile;
			return { data, snapshot: JSON.stringify(data) };
		},
		// `update: false` on the deciding pass: on the happy path superforms writes
		// the parsed result back into $formData, and that write reads as a fresh
		// edit. The painting pass runs only once it is known to be invalid, and
		// with `focusOnError` off, because it happens mid-typing, not on a submit.
		validate: (paint) =>
			paint
				? form.validateForm({ update: true, focusOnError: false })
				: form.validateForm({ update: false }),
		save: saveProfile,
		onSaved: (data) => (profile = { ...data }),
		onStatus: (s) => {
			// One timer, cleared on every transition, so a "Saved" from the last save
			// can never land on top of the next one.
			clearTimeout(savedFlashTimer);
			autoState = s;
			if (s === 'saved') savedFlashTimer = setTimeout(() => (autoState = 'idle'), 2000);
		},
		onBlocked: (notice) => (blockedNotice = notice),
		onError: (e) => toast.error(errorMessage(e, "Couldn't save just now. We'll keep trying."))
	});

	$effect(() => {
		autosave.notify(JSON.stringify($state.snapshot($formData)));
	});
	onDestroy(() => {
		autosave.dispose();
		clearTimeout(savedFlashTimer);
	});

	// Only the sub-tab flip happens here; the section itself consumes the intent
	// once mounted. Todos and reminders have no Life section at all.
	const INTENT_TAB: Partial<Record<string, 'you' | 'reflect'>> = {
		commitment: 'you',
		amenity: 'you',
		rhythm: 'you',
		media: 'you',
		practice: 'you',
		pursuit: 'you',
		exam: 'you',
		profile: 'you',
		quotas: 'reflect'
	};
	$effect(() => {
		const req = lifeIntent.current;
		if (!req) return;
		const target = INTENT_TAB[req.anchor];
		if (target) {
			if (tab.value !== target) tab.value = target;
			return;
		}
		if (consumeLifeIntent(['todo', 'reminder'])) void goto(resolve('/todos'));
	});

	// The chat bumps the life-signal once per turn, naming the anchors it touched,
	// so an AI mutation reaches the manual surfaces without a reload.
	let seenSignal = lifeSignal.version;
	$effect(() => {
		const v = lifeSignal.version;
		if (v === seenSignal) return;
		seenSignal = v;
		const kinds = lifeSignal.kinds;
		if (kinds.some((k) => k === 'pursuit' || k === 'exam')) void refreshPursuits();
		if (
			kinds.some(
				(k) =>
					k === 'commitment' ||
					k === 'amenity' ||
					k === 'practice' ||
					k === 'quotas' ||
					k === 'profile'
			)
		)
			void reseedProfile();
	});

	async function refreshPursuits() {
		try {
			pursuits = await api.getPursuits();
		} catch {
			/* the list keeps its last state; the next signal or reload converges */
		}
	}

	// Never over unsaved manual edits (snapshot ≠ the last-saved shape) and never
	// mid-save; re-seeding after the reset settles keeps the autosave from
	// treating the reseed as a user edit.
	async function reseedProfile() {
		try {
			const fresh = await loadProfile();
			if (!fresh || autosave.saving) return;
			const current = JSON.stringify($state.snapshot($formData));
			if (autosave.lastSaved !== null && current !== autosave.lastSaved) return;
			form.reset({ data: fresh });
			await tick();
			autosave.seed(JSON.stringify($state.snapshot($formData)));
			profile = fresh;
		} catch {
			/* stale form until the next signal — never worth a toast */
		}
	}

	// Held here, not in PursuitsSection, so Lists can promote into it.
	let pursuits = $state<Pursuit[]>([]);
	let pursuitsLoaded = $state(false);
	let playlistOpen = $state(false);
	let playlistEl = $state<HTMLDivElement | null>(null);
	const pursuitMediaIds = $derived(
		new Set(pursuits.map((p) => p.mediaId).filter((v): v is string => v != null))
	);

	async function promoteFromList(t: TrackedMedia) {
		try {
			const p = await api.promoteMediaToPursuit({ mediaId: t.id });
			pursuits = pursuits.some((x) => x.id === p.id)
				? pursuits.map((x) => (x.id === p.id ? p : x))
				: [...pursuits, p];
			tab.value = 'you';
			const pct =
				p.progress.total != null ? Math.round((p.progress.current / p.progress.total) * 100) : null;
			toast.success(
				pct
					? `"${p.title}" is a pursuit — already ${pct}% there.`
					: `"${p.title}" is a pursuit now. Give it a finish line when you know it.`
			);
		} catch {
			toast.error("Couldn't make that a pursuit.");
		}
	}

	onMount(async () => {
		await auth.restore();
		// On-device has no session, but this tab is fully local and the server-bound
		// sub-sections degrade on their own, so a local profile is "in".
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		view = 'ready';
		// A one-shot flag the checkout return page sets.
		try {
			if (
				typeof sessionStorage !== 'undefined' &&
				sessionStorage.getItem('pendi_celebrate_ai') === '1'
			) {
				sessionStorage.removeItem('pendi_celebrate_ai');
				tab.value = 'pendi';
				celebrate();
				toast.success('Pendi AI is on. Welcome in.');
			}
		} catch {
			/* storage blocked — skip the celebration, never trap the tab */
		}
		// Degrade to the explainer on any failure; never trap the tab.
		try {
			aiAvailable = (await api.getChatCapabilities()).available;
		} catch {
			aiAvailable = false;
		}
		try {
			const loaded = await loadProfile();
			profile = loaded;
			// Snapshot only after the reset settles, so autosave takes the seed as
			// the baseline rather than as a change.
			if (loaded) {
				form.reset({ data: loaded });
				await tick();
				autosave.seed(JSON.stringify($state.snapshot($formData)));
			}
		} catch {
			/* the sections handle a missing profile below */
		}
	});
</script>

<!-- Chat sub-tab active → fixed-height flex pane, page header collapsed to a
     compact row, so the conversation keeps the height. -->
{#snippet tabTriggers()}
	<Tabs.Trigger value="pendi" class="gap-1.5">
		<Sparkles class="size-3.5" /> Pendi
	</Tabs.Trigger>
	<Tabs.Trigger value="you">You</Tabs.Trigger>
	<Tabs.Trigger value="reflect">Reflect</Tabs.Trigger>
{/snippet}

{#snippet blockedChip(notice: string)}
	<span
		class="flex items-center gap-1.5 rounded-full bg-background px-2.5 py-1 text-xs text-foreground shadow-sm ring-1 ring-border"
	>
		<Info class="size-3.5 shrink-0 text-muted-foreground" />
		{notice}
	</span>
{/snippet}

<main
	class={tab.value === 'pendi' && view === 'ready'
		? 'mx-auto flex h-[calc(100dvh-1rem-var(--app-chrome-top,0px)-env(safe-area-inset-top))] max-w-2xl flex-col overflow-hidden px-5 pt-[max(0.75rem,env(safe-area-inset-top))]'
		: 'mx-auto max-w-2xl px-5 py-10 pb-28'}
>
	{#if view === 'guest'}
		<div class="flex min-h-[60vh] flex-col items-center justify-center text-center">
			<Sprout class="size-8 text-muted-foreground" />
			<h1 class="mt-3 font-display text-2xl font-semibold tracking-tight">Your life</h1>
			<p class="mt-2 max-w-sm text-sm text-muted-foreground">
				The shape of your world — what you have, what you keep coming back to — and the pursuits and
				practices you're tending within it.
			</p>
			<Button class="mt-6" href="/login">Log in</Button>
		</div>
	{:else if view === 'ready'}
		{#if tab.value !== 'pendi'}
			<header class="mb-6 space-y-1">
				<h1 class="font-display text-3xl font-semibold tracking-tight">Life</h1>
				<p class="text-sm text-muted-foreground">Your world, and what you're tending within it.</p>
			</header>
		{/if}

		<Tabs.Root bind:value={tab.value} class="flex min-h-0 w-full flex-1 flex-col">
			{#if tab.value === 'pendi'}
				<!-- Chat needs the vertical room: the title shrinks into the tab row. -->
				<div class="flex shrink-0 items-center gap-3">
					<h1 class="shrink-0 font-display text-lg font-semibold tracking-tight">Life</h1>
					<Tabs.List class="grid min-w-0 flex-1 grid-cols-3">
						{@render tabTriggers()}
					</Tabs.List>
				</div>
			{:else}
				<Tabs.List class="grid w-full grid-cols-3">
					{@render tabTriggers()}
				</Tabs.List>
			{/if}

			<!-- The flash belongs to You, where the editing happens; the blocked
			     notice does NOT, because the profile saves as ONE row and an invalid
			     value leaves nothing on the tab saved whichever sub-tab the person is
			     standing on. It turns sticky, because the section it names may be
			     scrolled far away. -->
			{#if tab.value !== 'pendi'}
				<div
					class="mt-2 flex min-h-4 items-center justify-end {blockedNotice
						? 'sticky top-[calc(env(safe-area-inset-top)+var(--app-chrome-top,0px))] z-10'
						: ''}"
					aria-live="polite"
				>
					{#if blockedNotice}
						{@render blockedChip(blockedNotice)}
					{:else if tab.value === 'you' && autoState !== 'idle'}
						<span class="flex items-center gap-1 text-xs text-muted-foreground">
							{#if autoState === 'saving'}
								Saving…
							{:else}
								<Check class="size-3" /> Saved
							{/if}
						</span>
					{/if}
				</div>
			{:else}
				<!-- Always present so it can announce — a live region inserted WITH its
				     text is a live region nothing hears — and zero-height until it has
				     something to say. -->
				<div
					class="flex shrink-0 items-center justify-end {blockedNotice ? 'mt-2' : ''}"
					aria-live="polite"
				>
					{#if blockedNotice}
						{@render blockedChip(blockedNotice)}
					{/if}
				</div>
			{/if}

			<!-- Never gated on the profile load — the chat has its own states. -->
			<Tabs.Content value="pendi" class="flex min-h-0 flex-1 flex-col pt-4">
				<PendiChat active={tab.value === 'pendi'} />
			</Tabs.Content>

			<Tabs.Content value="you" class="pt-4">
				{#if profile}
					<div class="space-y-2">
						<!-- Above the accordion, so nothing already underway hides in a
						     collapsed section. -->
						<ContinueRail
							onMoreMedia={() => {
								playlistOpen = true;
								// The Playlist header sits below two collapsed sections; bring
								// the expansion to the tap so the doorway visibly opens.
								requestAnimationFrame(() =>
									playlistEl?.scrollIntoView({ behavior: 'smooth', block: 'start' })
								);
							}}
						/>

						<p class="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground/60">
							Your world
						</p>
						<WorldSection {form} />
						<CommittedTimeSection {profile} />
						<RhythmsSection {profile} />
						<div bind:this={playlistEl}>
							<MediaListsSection
								{form}
								{pursuitMediaIds}
								onPromote={promoteFromList}
								bind:sectionOpen={playlistOpen}
							/>
						</div>
						<TrackersSection />

						<p
							class="mt-6 px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground/60"
						>
							Cultivate
						</p>
						<PursuitsSection {profile} bind:pursuits bind:loaded={pursuitsLoaded} />
						<ProjectsSection />
						<HobbiesSection {form} />

						<p
							class="mt-6 px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground/60"
						>
							Your profile
						</p>
						<LifeSection
							icon={User}
							title="About you"
							subtitle="The basics Pendi shapes your days around."
						>
							<AboutYouFields {form} />
						</LifeSection>
						<LifeSection
							icon={Focus}
							title="How you focus"
							subtitle="Starting, stopping, recharging, and the shape of a day."
						>
							<FocusStyleFields {form} />
						</LifeSection>
						<LifeSection
							icon={UtensilsCrossed}
							title="Breaks"
							subtitle="Meals, coffees, stepping outside. Leave a time blank to auto-place it."
						>
							<BreaksFields {form} />
						</LifeSection>
						<SystemBioSection {form} {aiAvailable} onOpenChat={() => (tab.value = 'pendi')} />
					</div>
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>

			<!-- How the cycles landed — observation, never a verdict. -->
			<Tabs.Content value="reflect" class="pt-4">
				{#if profile}
					<BalanceSection {profile} onProfileSaved={(p) => (profile = p)} />
				{:else}
					<div class="h-40 animate-pulse rounded-xl bg-muted"></div>
				{/if}
			</Tabs.Content>
		</Tabs.Root>
	{/if}
</main>
