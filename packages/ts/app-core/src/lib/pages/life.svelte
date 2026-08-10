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

	// The Life hub — three tabs, kept few so a portrait phone never crowds. Second
	// person throughout ("You", "Your …"), matching the widgets (Your day, Your plate):
	//   • Pendi   — the AI chat, the primary control surface over every anchor
	//               below (the forms stay the manual door).
	//   • You     — everything about the user in one grouped accordion: your world
	//               (commitments/amenities/rhythms/library), what you're cultivating
	//               (pursuits/hobbies), and your profile (about-you, focus, essentials,
	//               and Pendi's read on you). My life + Cultivate + You merged here.
	//   • Reflect — how the cycles landed (quotas + balance), the sole metrics lens.
	let view = $state<'auth' | 'guest' | 'ready'>('auth');
	let profile = $state<OnboardingProfile | null>(null);
	// AI availability gates only the system-bio auto-generation affordance; the
	// manual forms render for everyone. Fetched once on mount (no capability store).
	let aiAvailable = $state(false);

	const tab = useSyncedTab(['pendi', 'you', 'reflect'] as const, 'pendi');

	// Back-compat: the old 'mylife'/'tending' sub-tabs (and the interim 'me') merged
	// into 'you', so an external deep link to any lands on You (then rewrites the query).
	$effect(() => {
		const raw = page.url.searchParams.get('tab');
		if (raw === 'mylife' || raw === 'tending' || raw === 'me') tab.value = 'you';
	});

	// One profile form shared by the You-tab sections that edit it (Your world:
	// commitments + amenities; Cultivate: recurring practices; Your profile:
	// about-you + essentials). A single source of truth so saving from any
	// section persists the whole profile without clobbering the
	// other's edits. Seeded once the profile loads.
	const form = superForm(defaults(zod4(OnboardingProfile)), {
		SPA: true,
		resetForm: false,
		dataType: 'json',
		validators: zod4Client(OnboardingProfile)
	});
	const { form: formData } = form;

	// The Life tab autosaves. Every profile editor (commitments, amenities,
	// practices) writes into this one shared form; a debounced quiet save then
	// persists the whole profile after each change, so an add/edit just sticks with
	// no "Save" button to hunt for.
	//
	// The profile saves as ONE row, so a single invalid value anywhere holds the
	// whole tab — and that is exactly why it can never be swallowed. An invalid
	// form paints its errors (so the offending field says so where it happened)
	// and raises `blockedNotice`, which names the section and stays up until the
	// value is fixed. Saving a trimmed-down "valid part" instead would be the
	// same data loss with a reassuring label on it.
	//
	// The timeline itself — debounce, the three-way decision, the one save on the
	// wire, and the pass that must follow it when the form moved while it was out —
	// lives in `createProfileAutosave`, where it can be driven tick by tick under
	// test. This page only supplies the form and paints what it is told.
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
		// edit. The painting pass runs only once we know it is invalid, with
		// `focusOnError` off — it happens mid-typing, not on a submit.
		validate: (paint) =>
			paint
				? form.validateForm({ update: true, focusOnError: false })
				: form.validateForm({ update: false }),
		save: saveProfile,
		onSaved: (data) => (profile = { ...data }),
		onStatus: (s) => {
			// One flash timer, cleared on every transition, so a "Saved" from the
			// last save can never land on top of the next one.
			clearTimeout(savedFlashTimer);
			autoState = s;
			if (s === 'saved') savedFlashTimer = setTimeout(() => (autoState = 'idle'), 2000);
		},
		onBlocked: (notice) => (blockedNotice = notice),
		onError: (e) => toast.error(errorMessage(e, "Couldn't save just now. We'll keep trying."))
	});

	// Hand every shape the shared form takes to the autosave. It decides whether
	// that shape is worth a pass and when; nothing here schedules anything.
	$effect(() => {
		autosave.notify(JSON.stringify($state.snapshot($formData)));
	});
	onDestroy(() => {
		autosave.dispose();
		clearTimeout(savedFlashTimer);
	});

	// A chat card's "Edit in form" files a life-intent: flip to the owning
	// sub-tab here; the owning section consumes the intent once it's mounted
	// and opens its editor prefilled. Todos/reminders have no Life section —
	// their edit lands on the Todos page.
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

	// AI mutations reach the manual surfaces without a reload: the chat bumps
	// the life-signal once per turn naming the anchors it touched.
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

	// Reseed the shared profile form from the server ONLY when it's safe: never
	// over unsaved manual edits (snapshot ≠ the last-saved shape) and never
	// mid-save. Re-seeding after the reset settles keeps the autosave from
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

	// Pursuits live here so Lists can show the "pursuit" tag and promote into it.
	let pursuits = $state<Pursuit[]>([]);
	let pursuitsLoaded = $state(false);
	// The Continue rail's "+N more" overflow card opens the Playlist below.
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
		// On-device has no session, but the Life tab (profile/world, pursuits,
		// rhythms) is fully local; server-bound sub-sections (watchlist, exam prep)
		// degrade on their own. So a local profile is "in", never a guest.
		if (!isLoggedInOrLocal()) {
			view = 'guest';
			return;
		}
		view = 'ready';
		// A re-subscription just unlocked Pendi AI and routed here → land on the
		// Pendi sub-tab and celebrate what they turned on. One-shot flag set by the
		// checkout return page.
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
		// System-bio auto-generation is AI-only; degrade to the explainer on any
		// failure, never trap the tab.
		try {
			aiAvailable = (await api.getChatCapabilities()).available;
		} catch {
			aiAvailable = false;
		}
		try {
			const loaded = await loadProfile();
			profile = loaded;
			// Seed the shared edit form with the real profile (the You-tab
			// editors are gated on `profile` so they never
			// render the empty schema defaults). Snapshot the seeded shape after the
			// reset settles so autosave treats it as the baseline, not a change.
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

<!-- Chat sub-tab active → fixed-height flex pane (the chat owns its scroll and
     its composer clears the bottom chrome), with the page header collapsed to a
     compact row so the conversation keeps the height; form sub-tabs keep the
     page flow and the full header. The height also subtracts --app-chrome-top,
     the height of whatever the shell renders in flow above the page (the verify
     banner), so the pane stays exactly one viewport tall and the composer keeps
     clearing the nav pill. It is 0 or unset when no chrome shows. -->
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

			<!-- Quiet autosave feedback — the calm replacement for a Save button.

			     The Saving…/Saved flash belongs to You, where the editing happens,
			     and its reserved row disappears on the chat tab (that height belongs
			     to the conversation).

			     The blocked notice does NOT: when a value won't validate the profile
			     saves as one row, so NOTHING on the tab is saved, and that is true on
			     whichever sub-tab the person happens to be standing on. The one who
			     most needs telling is exactly the one who typed it and wandered off
			     into the chat, so the chip follows them onto every sub-tab — it costs
			     the conversation a line only in the state that is already wrong. It
			     outranks the flash and turns sticky, because the section it names may
			     be scrolled far away and the tab must never look saved while it
			     isn't, sticking under whatever in-flow chrome the shell renders above
			     the page (the same offset every viewport-anchored surface
			     subtracts). -->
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
				<!-- Always present so it can announce (a live region inserted WITH its
				     text is a live region nothing hears), and zero-height until it has
				     something to say, so the conversation keeps every pixel it had. -->
				<div
					class="flex shrink-0 items-center justify-end {blockedNotice ? 'mt-2' : ''}"
					aria-live="polite"
				>
					{#if blockedNotice}
						{@render blockedChip(blockedNotice)}
					{/if}
				</div>
			{/if}

			<!-- Pendi: the conversational control surface over every anchor below.
			     Never gated on the profile load — the chat has its own states. -->
			<Tabs.Content value="pendi" class="flex min-h-0 flex-1 flex-col pt-4">
				<PendiChat active={tab.value === 'pendi'} />
			</Tabs.Content>

			<!-- You: everything about the user in one grouped accordion — your world,
			     what you're cultivating, and your profile (plus Pendi's read on you).
			     Light group labels chunk the sections; each stays collapsed. -->
			<Tabs.Content value="you" class="pt-4">
				{#if profile}
					<div class="space-y-2">
						<!-- Every open thread, one small card each: each due rhythm, every
						     pursuit underway (games and books included), the next episode
						     of each series, with an overflow card into the Playlist below.
						     Pinned above the accordion so nothing open hides in a collapsed
						     section; renders nothing when there's nothing to pick up. -->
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

			<!-- Reflect: how the cycles landed — observation, never a verdict. -->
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
