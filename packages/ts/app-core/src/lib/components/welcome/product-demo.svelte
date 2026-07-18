<script lang="ts">
	// The first thing a new visitor sees: Pendi itself, running inside a phone
	// frame — the product shown, never described (DESIGN.md "Show, don't tell").
	// Scenes cross-fade through the key features using the app's REAL
	// components on mock data: the day timeline the deterministic engine
	// actually generated, and the chat adding anime/games to the library.
	// Auto-advance and the fades are motion-safe; under prefers-reduced-motion
	// the demo sits still on its first scene with tappable dots.
	import { onMount } from 'svelte';
	import { OnboardingProfile, type ChatCard, type GeneratedDayPlan } from '@pendi/types';
	import { generateDayPlan } from '@pendi/engine';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import DayTimeline from '@pendi/ui/day-timeline';
	import MediaCard from '../pendi-cards/media-card.svelte';
	import { prefs } from '$lib/prefs.svelte.js';
	import './devices.min.css';

	// A believable, fully static profile. The engine is keyless and
	// deterministic, so the day scene IS the product running — only the person
	// is mocked. Amenities ride the legacy string form (the schema normalizes).
	const DEMO_PROFILE = {
		name: 'Sam',
		age: 27,
		sex: 'prefer_not_to_say',
		wake: '07:00',
		sleep: '23:00',
		// A real label: the schema requires one, and an empty string would fail
		// the parse and silently drop the flagship day scene (it did, once).
		location: { label: 'Lisbon' },
		essentials: {},
		amenities: ['Running shoes', 'A quiet desk', 'Guitar'],
		commitments: [
			{
				id: 'demo-work',
				type: 'work',
				label: 'Work',
				days: ['MO', 'TU', 'WE', 'TH', 'FR'],
				start: '09:00',
				end: '17:00',
				commuteMin: 0
			}
		],
		goals: [
			{ label: 'Evening run', durationMin: 30, preferredWindow: 'evening' },
			{ label: 'Guitar practice', durationMin: 25, preferredWindow: 'evening' }
		]
	};

	const plan: GeneratedDayPlan | null = (() => {
		const parsed = OnboardingProfile.safeParse(DEMO_PROFILE);
		if (!parsed.success) return null;
		try {
			const p = generateDayPlan(parsed.data, today(getLocalTimeZone()).toString());
			return p.blocks.length >= 3 ? p : null;
		} catch {
			return null;
		}
	})();

	const ANIME_CARD: Extract<ChatCard, { kind: 'media' }> = {
		kind: 'media',
		title: 'Frieren: Beyond Journey’s End',
		mediaKind: 'anime',
		subtitle: 'Anime · 28 episodes',
		entityId: 'demo-frieren'
	};
	const GAME_CARD: Extract<ChatCard, { kind: 'media' }> = {
		kind: 'media',
		title: 'Hollow Knight: Silksong',
		mediaKind: 'game',
		subtitle: 'Game · release alerts on',
		entityId: 'demo-silksong'
	};

	interface Scene {
		id: 'day' | 'chat';
		label: string;
	}
	// Labels name the scene, nothing more — the frames do the showing.
	const scenes: Scene[] = [
		...(plan ? [{ id: 'day', label: 'Your day' } as Scene] : []),
		{ id: 'chat', label: 'Your library' }
	];

	let active = $state(0);
	let paused = $state(false);
	let timer: ReturnType<typeof setInterval> | undefined;
	onMount(() => {
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (!reduced && scenes.length > 1) {
			timer = setInterval(() => {
				if (!paused) active = (active + 1) % scenes.length;
			}, 5000);
		}
		return () => clearInterval(timer);
	});
	function pick(i: number) {
		active = i;
		paused = true;
	}

	const hour12 = $derived(prefs.current.clock === '12h');
	const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date());
</script>

<div class="flex flex-col items-center gap-4">
	<!-- The frame renders at natural size (427x864) and scales down; the box
	     reserves the SCALED width and height — transforms shrink pixels, not
	     layout, so an unsized box would keep the full 427px footprint and pan
	     the whole page sideways on phones. -->
	<div class="h-[528px] w-[261px] overflow-hidden sm:h-[631px] sm:w-[312px]">
		<div class="origin-top-left scale-[.61] sm:scale-[.73]">
			<div class="marvel-device iphone-x">
				<div class="notch">
					<div class="camera"></div>
					<div class="speaker"></div>
				</div>
				<div class="top-bar"></div>
				<div class="sleep"></div>
				<div class="bottom-bar"></div>
				<div class="volume"></div>
				<div class="overflow">
					<div class="shadow shadow--tr"></div>
					<div class="shadow shadow--tl"></div>
					<div class="shadow shadow--br"></div>
					<div class="shadow shadow--bl"></div>
				</div>
				<div class="inner-shadow"></div>
				<!-- Inline background: devices.css hard-paints `.screen` white with
				     higher specificity than any utility class, which reads broken in
				     the dark themes — the style attribute outranks it. -->
				<div class="screen text-left text-foreground" style="background: var(--background)">
					<div class="relative h-full w-full overflow-hidden">
						{#each scenes as scene, i (scene.id)}
							<section
								class="absolute inset-0 overflow-hidden px-5 pt-14 pb-6 transition-opacity duration-200 ease-out motion-reduce:transition-none {active ===
								i
									? 'opacity-100'
									: 'pointer-events-none opacity-0'}"
								aria-hidden={active !== i}
							>
								{#if scene.id === 'day' && plan}
									<p class="font-display text-2xl font-semibold tracking-tight">
										{dayLabel}, yours
									</p>
									<div class="mt-4">
										<DayTimeline
											blocks={plan.blocks}
											energyCurve={plan.energyCurve}
											date={plan.date}
											wake={DEMO_PROFILE.wake}
											sleep={DEMO_PROFILE.sleep}
											{hour12}
										/>
									</div>
								{:else if scene.id === 'chat'}
									<p class="font-display text-2xl font-semibold tracking-tight">Pendi</p>
									<div class="mt-5 flex flex-col gap-3">
										<p
											class="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground"
										>
											add frieren to my watchlist
										</p>
										<p
											class="w-fit max-w-[85%] rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2 text-sm"
										>
											Found it. New episodes will land on your timeline.
										</p>
										<MediaCard card={ANIME_CARD} />
										<p
											class="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground"
										>
											and silksong, the day it drops
										</p>
										<MediaCard card={GAME_CARD} />
									</div>
								{/if}
							</section>
						{/each}
					</div>
				</div>
			</div>
		</div>
	</div>

	{#if scenes.length > 1}
		<p class="text-sm text-muted-foreground">{scenes[active].label}</p>
		<div class="flex items-center gap-2">
			{#each scenes as scene, i (scene.id)}
				<button
					type="button"
					class="flex size-6 items-center justify-center"
					aria-label={scene.label}
					aria-current={active === i}
					onclick={() => pick(i)}
				>
					<span
						class="size-2 rounded-full transition-colors {active === i
							? 'bg-primary'
							: 'bg-muted-foreground/30'}"
					></span>
				</button>
			{/each}
		</div>
	{/if}
</div>
