<script lang="ts">
	import DemoVideo from '$lib/DemoVideo.svelte';
	import HeroCard from '$lib/HeroCard.svelte';
	import Spotlight from '$lib/Spotlight.svelte';
	import FaqList from '$lib/FaqList.svelte';
	import Seo from '$lib/seo/Seo.svelte';
	import { reveal } from '$lib/reveal';
	import { APP_URL, DISCORD_URL, TESTFLIGHT_URL } from '$lib/site';
	// Hashed by Vite so they inherit the immutable cache rule. See DemoVideo.
	import bannerAvif from '$lib/assets/mobile-testing-banner.avif?url';
	import bannerAvif750 from '$lib/assets/mobile-testing-banner-750w.avif?url';
	import bannerAvif500 from '$lib/assets/mobile-testing-banner-500w.avif?url';
	import bannerWebp from '$lib/assets/mobile-testing-banner.webp?url';
	import bannerWebp750 from '$lib/assets/mobile-testing-banner-750w.webp?url';
	import bannerWebp500 from '$lib/assets/mobile-testing-banner-500w.webp?url';
	import bannerPng from '$lib/assets/mobile-testing-banner.png?url';
	import { FAQ, HOME_FAQ } from '$lib/content/faq';
	import { RIVALS } from '$lib/content/compare';
	import {
		organization,
		website,
		softwareApplication,
		videoObject,
		webPage,
		faqPage
	} from '$lib/seo/schema';

	// Product Hunt launch. The page has no in-page theme toggle, it follows
	// prefers-color-scheme, so the badge is swapped by media query rather than
	// by state (see the <picture> in the hero). Same post, two art files.
	const PH_URL =
		'https://www.producthunt.com/products/pendi-a-day-actually-worth-living?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-pendi-a-day-actually-worth-living';
	const PH_BADGE_LIGHT =
		'https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1207569&theme=light&t=1785213119539';
	const PH_BADGE_DARK =
		'https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1207569&theme=dark&t=1785213158957';

	// Who this is for. The thread joining them is the absence of imposed
	// structure: no one else decides these people's hours, which is exactly why a
	// planner built for an office day fails them. Named plainly so a visitor can
	// find themselves in the list rather than inferring it from features.
	// Each row links to its own page. The roster copy stays here rather than
	// being pulled from $lib/content/audiences: this is the one-line recognition
	// hook, and the page behind it is the argument. Different jobs, different
	// words. The slug is the only thing the two must agree on.
	const audiences = [
		{
			slug: 'remote-workers',
			who: 'Remote workers',
			body: 'No commute to bookend the day, so work quietly leaks into all of it.'
		},
		{
			slug: 'freelancers',
			who: 'Freelancers',
			body: 'Every hour is either billable or yours. Both deserve a place on the day.'
		},
		{
			slug: 'students',
			who: 'Students',
			body: 'Lectures and exams on someone else’s calendar, and a life that doesn’t pause for either.'
		},
		{
			slug: 'founders',
			who: 'Builders & solo founders',
			body: 'The thing you actually care about keeps losing to the thing that pays.'
		},
		{
			slug: 'small-business-owners',
			who: 'Small-business owners',
			body: 'You’re the founder, the ops, and the person who forgot to eat lunch again.'
		}
	];

	// The distinction, stated as a mechanism rather than a boast. Every left-hand
	// cell is what a calendar or a visual planner genuinely does; every right-hand
	// cell is a computation that exists in the engine. No competitor is named:
	// the named comparisons live on /compare, where each claim can be checked
	// against that product's own published pages.
	const distinctions = [
		{
			them: 'A grid records the times you chose.',
			us: 'Predicted alertness is computed every 30 minutes from circadian wake drive minus homeostatic sleep pressure, with the phase set by your own mid-sleep point. The day is placed against that curve.'
		},
		{
			them: 'A task list holds intentions with no duration.',
			us: 'Every step carries three-point effort. Given only a most-likely figure, the engine builds a spread around it and reports a finish as P50 and P85 from 5,000 seeded Monte Carlo runs.'
		},
		{
			them: 'A planner shows you the day you built.',
			us: 'The day re-resolves when reality breaks it: wind-down moves after a late class rather than dying, meals shift within 90 minutes, and anything that will not fit is reported instead of dropped.'
		},
		{
			them: 'Rest is whatever is left after the work.',
			us: 'Sleep, the first 30 minutes after waking, each break you keep and wind-down are laid as anchors before a single goal is considered.'
		},
		{
			them: 'Consistency is enforced with streaks.',
			us: 'There are none. A skipped block becomes a quiet note and the rest of the day is re-predicted from what actually happened.'
		},
		{
			them: 'The scheduling logic is a black box.',
			us: 'Every placement rule traces to one of the twenty-one papers listed below, and the AI never invents the science: it rewrites copy over an already-computed curve.'
		}
	];

	const features = [
		{
			icon: '〜',
			title: 'Planned around your energy',
			body: 'A two-process circadian model, grounded in a dozen research papers, places deep work where your mind peaks and rest where it dips. It follows your rhythm, not a 9-to-5 template.',
			cite: [1, 2]
		},
		{
			icon: '💬',
			title: 'Say it like you’d tell a friend',
			body: '“My class runs till 11 tonight.” Pendi reads the day, moves what must move, keeps your wind-down, and shows its work: every change is a real action you can see.'
		},
		{
			icon: '🌦',
			title: 'Weather on the timeline',
			body: 'Drizzle bands, gusty mornings, a thunderstorm at 19:00, all drawn right on your day and cross-checked against several forecast models. Rainy run? Pendi quietly suggests indoor cardio instead.',
			cite: [3]
		},
		{
			icon: '📺',
			title: 'Your shows, scheduled',
			body: 'Track anime, TV, manga, games. Episodes land on your timeline the day they drop and your backlog is sized in real minutes. And yes, you can watch while you eat.'
		},
		{
			icon: '🗞',
			title: 'A calm reader, built in',
			body: 'RSS with folders and previews. Your feeds stay on your device; the server just fetches. News without five other apps or anyone else’s algorithm.'
		},
		{
			icon: '🫶',
			title: 'Gentle by design',
			body: 'No streaks. No guilt. Skipped cardio becomes a quiet note. High-contrast theme, OpenDyslexic, bionic reading: a good day should be readable by everyone.',
			cite: [4]
		},
		{
			icon: '🧗',
			title: 'Projects that actually land',
			body: 'Break a thesis, an app, or the garden into steps with honest sizes. Pendi schedules the work day by day, pools the safety into one visible buffer, and tells you early when a deadline needs more room, never at the deadline.',
			cite: [16, 17, 18]
		},
		{
			icon: '🌿',
			title: 'Made for how you focus',
			body: 'Hard to start? Blocks arrive with a tiny first step and a when-then plan. Hard to stop? Absorbing time gets landing room, and meals and sleep stay guarded. Six opt-in dials describe how you work; no labels, ever.',
			cite: [19, 20, 21]
		}
	];

	// The rest of the app, compact. Everything ships today.
	const more = [
		{
			icon: '🗒',
			title: 'Todos & reminders',
			body: 'Deadlines, a quiet bell, optional email nudges. Set them yourself or let a flow set them for you.'
		},
		{
			icon: '🍅',
			title: 'Focus sessions',
			body: 'A gentle Pomodoro that starts from any block or todo and logs the day’s sessions.',
			cite: [5, 6, 15]
		},
		{
			icon: '🎓',
			title: 'Exam mode',
			body: 'Practice lands at the exam’s real slot time; a reminder asks you to confirm the slot, then re-pins your training to match.',
			cite: [7]
		},
		{
			icon: '🍳',
			title: 'Meals, your way',
			body: 'Set breakfast, lunch and dinner times, or mark the ones you skip. The whole day re-shapes around it.'
		},
		{
			icon: '📆',
			title: 'Live calendar feed',
			body: 'Your standing schedule as a subscribable .ics, so Pendi plays nice with every other calendar.'
		},
		{
			icon: '⏱',
			title: 'Backlog, in minutes',
			body: 'Six unwatched episodes ≈ 2h 24m. Catch-up blocks are sized from reality, never guessed.'
		},
		{
			icon: '✅',
			title: 'Reality check-ins',
			body: 'Mark blocks done or skipped. The timeline stays honest and the day’s energy curve re-predicts from what actually happened.'
		},
		{
			icon: '🎨',
			title: 'Five themes, seven accents',
			body: 'Dawn, dusk, light, dark and high-contrast. Warm by default, yours by choice.'
		},
		{
			icon: '📱',
			title: 'Android & iOS',
			body: 'The same day in your pocket. Testing is open now: iOS through TestFlight, Android through the Discord.'
		}
	];

	// The receipts: every placement rule traces to one of these.
	const refs = [
		{
			t: 'Two-process model of sleep regulation (reappraisal)',
			w: 'Borbély et al., J Sleep Res',
			u: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9540767/'
		},
		{
			t: 'Sleep propensity & the post-lunch dip, modelled',
			w: 'PMC2647793',
			u: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2647793/'
		},
		{
			t: 'The effects of weather on daily mood',
			w: 'Denissen et al. 2008, Emotion',
			u: 'https://www.researchgate.net/publication/23302100_The_Effects_of_Weather_on_Daily_Mood_A_Multilevel_Approach'
		},
		{
			t: 'The motivational pull of video games (self-determination theory)',
			w: 'Ryan, Rigby & Przybylski 2006, Motivation & Emotion',
			u: 'https://doi.org/10.1007/s11031-006-9051-8'
		},
		{
			t: 'Mental recovery after a fatiguing task',
			w: 'Frontiers (PMC7785754)',
			u: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7785754/'
		},
		{
			t: 'The cost of interrupted work (~23 min to refocus)',
			w: 'Mark, Gudith & Klocke 2008, CHI',
			u: 'https://dl.acm.org/doi/10.1145/1357054.1357072'
		},
		{
			t: 'Skill acquisition & consolidation by time of day',
			w: 'Scientific Reports, 2022',
			u: 'https://doi.org/10.1038/s41598-022-09749-x'
		},
		{
			t: 'Sleep inertia',
			w: 'Tassi & Muzet 2000, Sleep Med Rev',
			u: 'https://doi.org/10.1053/smrv.2000.0098'
		},
		{
			t: 'Meal timing & frequency (AHA statement)',
			w: 'St-Onge et al. 2017, Circulation',
			u: 'https://doi.org/10.1161/CIR.0000000000000476'
		},
		{
			t: 'Late dinners & metabolism',
			w: 'Gu et al. 2020, JCEM',
			u: 'https://doi.org/10.1210/clinem/dgaa354'
		},
		{
			t: 'Insight peaks off-peak (synchrony effect)',
			w: 'Wieth & Zacks 2011, Thinking & Reasoning',
			u: 'https://doi.org/10.1080/13546783.2011.625663'
		},
		{
			t: 'Walking boosts creative ideation',
			w: 'Oppezzo & Schwartz 2014, JEP:LMC',
			u: 'https://doi.org/10.1037/a0036577'
		},
		{
			t: 'Sleep hygiene: the evidence',
			w: 'Irish et al. 2015, Sleep Med Rev',
			u: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4400203/'
		},
		{
			t: 'Evening exercise & sleep (meta-analysis)',
			w: 'Stutz et al. 2019, Sports Medicine',
			u: 'https://doi.org/10.1007/s40279-018-1015-0'
		},
		{
			t: 'Deliberate practice & its daily limits',
			w: 'Ericsson, Krampe & Tesch-Römer 1993, Psych Review',
			u: 'https://doi.org/10.1037/0033-295X.100.3.363'
		},
		{
			t: 'Critical-path planning and scheduling',
			w: 'Kelley & Walker 1959, Eastern Joint Computer Conf.',
			u: 'https://mosaicprojects.com.au/PDF/PM-History_Critical_Path_Planning_&_Scheduling_Kelley_and_Walker_1959.pdf'
		},
		{
			t: 'Buffer sizing for critical chain project management',
			w: 'Geekie & Steyn 2008, SAJIE',
			u: 'https://sajie.journals.ac.za/pub/article/view/107'
		},
		{
			t: 'Exploring the planning fallacy',
			w: 'Buehler, Griffin & Ross 1994, JPSP',
			u: 'https://doi.org/10.1037/0022-3514.67.3.366'
		},
		{
			t: 'If-then plans help start and stick with hard tasks (ADHD samples)',
			w: 'Gawrilow, Gollwitzer & Oettingen 2011, Cog Ther Res',
			u: 'https://doi.org/10.1007/s10608-010-9309-z'
		},
		{
			t: 'Hyperfocus: the forgotten frontier of attention',
			w: 'Ashinoff & Abu-Akel 2021, Psychological Research',
			u: 'https://doi.org/10.1007/s00426-019-01245-8'
		},
		{
			t: 'Reaction-time variability in ADHD (319-study meta-analysis)',
			w: 'Kofler et al. 2013, Clin Psych Review',
			u: 'https://doi.org/10.1016/j.cpr.2013.06.001'
		}
	];

	const steps = [
		{
			n: '01',
			title: 'Tell it about you',
			body: 'Wake and sleep, commitments, goals, the gear you own, the meals you actually eat, and the ones you skip.'
		},
		{
			n: '02',
			title: 'Get a day that fits',
			body: 'A full timeline, placed by energy and evidence: breakfast after waking, demanding work clear of the post-lunch dip, creativity in loose evenings.'
		},
		{
			n: '03',
			title: 'Life happens. It adjusts.',
			body: 'Drag a block, ask in chat, mark how it really went. Today reconciles with reality instead of pretending the plan survived.'
		}
	];

	const FAQ_COUNT = FAQ.length;

	const phrases = [
		'My class runs till 11 tonight…',
		'It’s pouring. What about my run?',
		'I’ll watch the episode while eating dinner',
		'Cover my whole Dr. STONE backlog today',
		'Break my thesis into steps I can actually start'
	];

	// Which phrase the chat strip is showing. An index modulo the array length
	// cannot fall out of step with the number of phrases; the five staggered CSS
	// delays it replaces could, and did (see the .phrase comment in app.css).
	// 3.4s is the dwell plus the 0.58s handoff, so each phrase is legible for
	// roughly the same time the old keyframes gave it.
	let phraseIndex = $state(0);

	$effect(() => {
		// Reduced motion gets the static list the stylesheet renders instead.
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const id = setInterval(() => {
			phraseIndex = (phraseIndex + 1) % phrases.length;
		}, 3400);
		return () => clearInterval(id);
	});
</script>

<!--
	The title leads with the category nouns and keeps the brand line as the tail.
	It reads slightly less like poetry than "Pendi, a day actually worth living"
	did, and that trade is deliberate: two unrelated products already rank above
	this page for the brand name, and a title with no category noun in it gives a
	search engine nothing to tell them apart with. og:title keeps the original
	line, because a shared link is read by a human who already knows what they
	clicked.
-->
<Seo
	title="Pendi: AI day planner &amp; productivity app"
	socialTitle="Pendi: a day actually worth living"
	description="AI day planner that plans your whole day, not just work hours. Predicts your energy from a circadian model; sleep, meals and rest stay real blocks. Free to start."
	path="/"
	nodes={[
		organization(),
		website(),
		softwareApplication(),
		videoObject(),
		webPage({
			path: '/',
			title: 'Pendi: AI day planner & productivity app',
			description:
				'An AI day planner that places your whole day against a circadian energy model, for people whose hours nobody else decides.'
		}),
		faqPage('/', HOME_FAQ)
	]}
/>

<main>
	<!-- ── Hero ──────────────────────────────────────────────────────────── -->
	<section class="relative overflow-hidden">
		<!-- Stage lighting. The component anchors its pool at the box's
		     bottom-center, so each beam is placed by where its pool should
		     LAND: left under the CTA caption, right just under the day card
		     (calc(50%±…) anchors to the centered max-w-6xl container). -->
		<Spotlight
			class="pointer-events-none absolute top-0 left-[30%] max-w-[88vw] -translate-x-1/2 lg:-top-6 lg:left-[calc(50%-280px)]"
			width={400}
			height={600}
			tilt={-14}
			particles={14}
			intensity={0.48}
			hardness={0.15}
		/>
		<Spotlight
			class="pointer-events-none absolute hidden -translate-x-1/2 lg:top-5 lg:left-[calc(50%+320px)] lg:block"
			width={560}
			height={660}
			tilt={12}
			particles={9}
			color="oklch(0.76 0.11 310)"
			intensity={0.5}
			hardness={0.25}
		/>

		<div
			class="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pt-14 pb-20 sm:px-8 sm:pt-20 lg:grid-cols-2 lg:gap-8"
		>
			<div>
				<!-- The ICP, stated before the promise. Sentence case, not another
				     tracked-caps kicker: the chat strip already owns that treatment,
				     and repeating it turns a voice into scaffolding. -->
				<!-- Carries the category noun as well as the ICP. A visitor who arrived
				     from a search for "ai day planner" needs the first line on the page
				     to confirm they are in the right place, and the promise below it
				     does not do that on its own. -->
				<p use:reveal={20} class="mb-4 text-sm font-medium text-primary-strong">
					AI day planner · for everyone whose hours nobody else decides
				</p>
				<h1
					use:reveal={60}
					class="font-display text-[2.6rem] leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl"
				>
					A day actually <span class="text-primary">worth living</span>.
				</h1>
				<p use:reveal={140} class="mt-5 max-w-md text-lg leading-relaxed text-muted-foreground">
					Remote work, freelancing, studying, building your own thing: nobody hands you the shape of
					the day. Pendi learns your energy and your rhythms, then shapes one that fits how you
					actually feel. A companion, not another to-do list.
				</p>
				<div use:reveal={220} class="mt-8 flex flex-wrap items-center gap-3">
					<a
						href={APP_URL}
						class="rounded-full bg-primary px-6 py-3 font-medium text-primary-foreground shadow-[0_12px_32px_-12px_var(--primary)] transition-transform hover:scale-[1.03] active:scale-[0.98]"
					>
						Start your day
					</a>
					<a
						href="#how"
						class="rounded-full border border-border bg-card px-6 py-3 font-medium transition-colors hover:bg-muted"
					>
						See how it thinks
					</a>
				</div>
				<p use:reveal={300} class="mt-6 text-xs text-muted-foreground">
					Free to start · rest counts as much as work · no streaks, ever
				</p>

				<!-- Two art files, one post. The page follows prefers-color-scheme with
				     no toggle, so a <picture> media source is the whole mechanism:
				     no JS, no flash of the wrong badge. -->
				<a
					use:reveal={360}
					href={PH_URL}
					target="_blank"
					rel="noopener noreferrer"
					class="mt-5 inline-block rounded-md transition-transform hover:scale-[1.03] active:scale-[0.98]"
				>
					<picture>
						<source media="(prefers-color-scheme: dark)" srcset={PH_BADGE_DARK} />
						<img
							src={PH_BADGE_LIGHT}
							alt="Pendi: a day actually worth living. Featured on Product Hunt"
							width="250"
							height="54"
						/>
					</picture>
				</a>
			</div>

			<div use:reveal={200} class="flex justify-center lg:justify-end">
				<HeroCard />
			</div>
		</div>
	</section>

	<!-- ── Testing banner ────────────────────────────────────────────────── -->
	<section class="mx-auto max-w-6xl px-5 pb-4 sm:px-8">
		<a
			use:reveal
			href={DISCORD_URL}
			target="_blank"
			rel="noreferrer"
			aria-label="Android and iOS testing access is now available. Join the Discord to become a tester"
			class="block overflow-hidden rounded-2xl border border-border shadow-[0_18px_48px_-24px_oklch(0.3_0.05_55/0.4)] transition-transform hover:scale-[1.01] active:scale-[0.997]"
		>
			<!-- Source order IS the negotiation order: the browser takes the first
			     type it understands. AVIF first: this banner's grainy dark background
			     is exactly what WebP compresses badly, so AVIF lands ~50% smaller
			     (29 KB vs 57 KB at 1000w) with no visible loss. WebP for the
			     remainder, PNG as the universal <img> fallback. -->
			<picture>
				<source
					type="image/avif"
					srcset="{bannerAvif500} 500w, {bannerAvif750} 750w, {bannerAvif} 1000w"
					sizes="(min-width: 1152px) 1088px, calc(100vw - 2.5rem)"
				/>
				<source
					type="image/webp"
					srcset="{bannerWebp500} 500w, {bannerWebp750} 750w, {bannerWebp} 1000w"
					sizes="(min-width: 1152px) 1088px, calc(100vw - 2.5rem)"
				/>
				<img
					src={bannerPng}
					alt="Android and iOS testing access now available. Click to become one of the testers on Discord"
					width="1000"
					height="250"
					loading="lazy"
					decoding="async"
					class="block h-auto w-full"
				/>
			</picture>
		</a>

		<!-- The banner's art says "join us on Discord", and for Android that is still
		     the whole route. iOS is not: TestFlight hands out access from the link
		     itself, so an iPhone reader who follows the banner takes a detour they
		     never needed. Rather than repoint art that names Discord, the shorter
		     door sits directly beneath it. -->
		<p use:reveal={80} class="mt-3 text-center text-sm text-muted-foreground">
			On an iPhone?
			<a
				href={TESTFLIGHT_URL}
				target="_blank"
				rel="noreferrer"
				class="font-medium text-primary underline-offset-4 hover:underline"
				>Join the iOS beta on TestFlight →</a
			>
		</p>
	</section>

	<!-- ── Who it's for ──────────────────────────────────────────────────── -->
	<!-- Sits on the plain surface, between two bordered bands, so the page keeps
	     alternating rather than stacking three card-tinted strips in a row. A
	     definition list, not the feature grid's cards: this is a roster of people,
	     and repeating the card treatment would flatten it into more of the same. -->
	<section id="audiences" class="mx-auto max-w-6xl scroll-mt-16 px-5 py-16 sm:px-8">
		<h2 use:reveal class="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
			Built for the days nobody else schedules.
		</h2>
		<p use:reveal={80} class="mt-3 max-w-xl leading-relaxed text-muted-foreground">
			Most planners assume an office already decided your morning. When that structure isn’t there,
			work expands to fill everything and the rest of your life quietly loses. Pendi is built for
			the people living exactly that.
		</p>
		<dl use:reveal={140} class="mt-10 grid gap-x-12 sm:grid-cols-2">
			{#each audiences as a (a.who)}
				<div class="group border-t border-border py-4">
					<dt class="font-medium">
						<a href="/for/{a.slug}" class="transition-colors hover:text-primary-strong">
							{a.who}
							<span
								class="ml-1 inline-block text-primary opacity-0 transition-opacity group-hover:opacity-100"
								aria-hidden="true">→</span
							>
						</a>
					</dt>
					<dd class="mt-1 text-sm leading-relaxed text-muted-foreground">{a.body}</dd>
				</div>
			{/each}
		</dl>
	</section>

	<!-- ── Chat strip ────────────────────────────────────────────────────── -->
	<section class="border-y border-border bg-card/60">
		<div class="mx-auto flex max-w-6xl flex-col items-center gap-3 px-5 py-10 text-center sm:px-8">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				Life happened? Say it.
			</p>
			<div class="phrase-stack grid w-full max-w-xl" aria-hidden="true">
				{#each phrases as p, i (p)}
					<p
						class="phrase font-display text-xl font-medium text-balance sm:text-2xl"
						class:is-showing={i === phraseIndex}
					>
						“{p}”
					</p>
				{/each}
			</div>
			<p class="max-w-md text-sm text-muted-foreground">
				The chat reads your real day, makes the actual edits, and shows every action it took, never
				just words.
			</p>
		</div>
	</section>

	<!-- ── Demo video ────────────────────────────────────────────────────── -->
	<!-- Placed before the feature list on purpose: the sections below spend a
	     lot of words describing the product, and showing it once first makes all
	     of them cheaper to read. -->
	<section id="demo" class="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-8">
		<!-- The video tours a day that already exists; it does not show one being
		     assembled. Copy here describes looking, not building. -->
		<h2 use:reveal class="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
			A real day, up close.
		</h2>
		<p use:reveal={80} class="mt-3 max-w-xl leading-relaxed text-muted-foreground">
			We walk through Pendi as it stands today: a real timeline, the Life tab, and the chat making
			real edits. No slides, no mockups.
		</p>
		<div use:reveal={140} class="mt-8">
			<DemoVideo id="ACtSlBZwyA4" title="Pendi EA Demo" />
		</div>
	</section>

	<!-- ── Features ──────────────────────────────────────────────────────── -->
	<section id="features" class="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-8">
		<h2 use:reveal class="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
			The whole day, not just the work hours.
		</h2>
		<p use:reveal={80} class="mt-3 max-w-lg text-muted-foreground">
			Eight hours for sleep, eight for commitments, eight for you, and a planner that treats all
			three as equally legitimate.
		</p>
		<!-- The social layer leads: it's the reason most people arrive. -->
		<div
			use:reveal={120}
			class="mt-10 flex flex-col gap-5 rounded-2xl border border-primary/30 bg-card p-6 sm:flex-row sm:items-center sm:p-8"
		>
			<div class="min-w-0 flex-1">
				<h3 class="flex items-center gap-3 font-display text-xl font-semibold">
					<span
						class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-xl"
						aria-hidden="true">🤝</span
					>
					Plan with your people
				</h3>
				<p class="mt-1.5 text-sm leading-relaxed text-muted-foreground">
					Add friends by email. Sharing is opt-in per friend, free/busy only, for whatever window
					you choose: an evening, a month, forever. Pendi spots when <em>all</em> of you are free, two
					people or the whole squad, and proposes a plan that lands on calendars only when everyone says
					yes. Group projects go further: split the steps across friends by each person's time and skills,
					and watch the shared finish date stay honest. Friends never see what you're doing, or why.
				</p>
			</div>
			<span
				class="shrink-0 self-start rounded-full bg-primary-soft px-3 py-1.5 text-xs font-medium text-primary-strong sm:self-center"
			>
				🎮 All three free: Fri 21:00
			</span>
		</div>

		<div class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
			{#each features as f, i (f.title)}
				<article
					use:reveal={(i % 3) * 90}
					class="group rounded-2xl border border-border bg-card p-6 transition-all hover:-translate-y-1 hover:shadow-[0_18px_48px_-24px_oklch(0.3_0.05_55/0.4)]"
				>
					<h3 class="flex items-center gap-2.5 font-display text-lg font-semibold">
						<span
							class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-base"
							aria-hidden="true">{f.icon}</span
						>
						{f.title}
					</h3>
					<p class="mt-2 text-sm leading-relaxed text-muted-foreground">
						{f.body}{#if 'cite' in f && f.cite}{#each f.cite as n (n)}<a
									href="#ref-{n}"
									class="text-primary no-underline"
									aria-label="Reference {n}"><sup>[{n}]</sup></a
								>{/each}{/if}
					</p>
				</article>
			{/each}
		</div>

		<!-- The long tail, compact. Nothing on the timeline got left out. -->
		<h3 use:reveal class="mt-14 font-display text-xl font-semibold tracking-tight sm:text-2xl">
			…and the rest of a full day
		</h3>
		<div class="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
			{#each more as m, i (m.title)}
				<div
					use:reveal={(i % 3) * 70}
					class="rounded-xl border border-border bg-card/70 p-4 transition-colors hover:bg-card"
				>
					<p class="text-sm font-medium">
						<span aria-hidden="true" class="mr-1.5">{m.icon}</span>{m.title}
					</p>
					<p class="mt-1 text-xs leading-relaxed text-muted-foreground">
						{m.body}{#if 'cite' in m && m.cite}{#each m.cite as n (n)}<a
									href="#ref-{n}"
									class="text-primary no-underline"
									aria-label="Reference {n}"><sup>[{n}]</sup></a
								>{/each}{/if}
					</p>
				</div>
			{/each}
		</div>

		<!-- AI, named plainly, and on the user's terms. -->
		<div
			use:reveal
			class="mt-14 flex flex-col gap-5 rounded-2xl border border-primary/30 bg-card p-6 sm:flex-row sm:items-start sm:p-8"
		>
			<div class="min-w-0 flex-1">
				<h3 class="flex items-center gap-3 font-display text-xl font-semibold">
					<span
						class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-xl"
						aria-hidden="true">✨</span
					>
					AI on your terms
				</h3>
				<p class="mt-1.5 text-sm leading-relaxed text-muted-foreground">
					The everyday engine is pure algorithm, running on what you've shared and nothing else.
					When you want more, Pendi brings a model in: <span class="text-foreground"
						>chat that makes real, visible edits</span
					>
					(“my class ran late” and the blocks actually move, every action shown),
					<span class="text-foreground">one-tap idea sparks</span>
					for goals, gear and feeds, and a
					<span class="text-foreground">quiet post-edit review</span>
					that offers a re-tune instead of forcing one. Every AI touch is opt-in, and every change is
					shown to you before it lands. Bring-your-own-key and a fully on-device mode are in the works.
				</p>
			</div>
		</div>
	</section>

	<!-- ── How it works ──────────────────────────────────────────────────── -->
	<section id="how" class="border-t border-border bg-card/60">
		<div class="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-8">
			<h2 use:reveal class="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
				Three steps, then it’s yours.
			</h2>
			<div class="mt-10 grid gap-8 md:grid-cols-3">
				{#each steps as s, i (s.n)}
					<div use:reveal={i * 110} class="relative">
						<span class="font-display text-5xl font-semibold text-primary/25">{s.n}</span>
						<h3 class="mt-2 font-display text-xl font-semibold">{s.title}</h3>
						<p class="mt-2 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
					</div>
				{/each}
			</div>
			<p
				use:reveal={200}
				class="mt-12 rounded-2xl border border-border bg-background p-5 text-sm text-muted-foreground"
			>
				<span class="font-medium text-foreground">Grounded in evidence:</span> placement rules cite
				sleep-inertia<a href="#ref-8" class="text-primary no-underline" aria-label="Reference 8"
					><sup>[8]</sup></a
				>, meal-timing<a href="#ref-9" class="text-primary no-underline" aria-label="Reference 9"
					><sup>[9]</sup></a
				><a href="#ref-10" class="text-primary no-underline" aria-label="Reference 10"
					><sup>[10]</sup></a
				>, post-lunch-dip<a href="#ref-2" class="text-primary no-underline" aria-label="Reference 2"
					><sup>[2]</sup></a
				>
				and creativity research<a
					href="#ref-11"
					class="text-primary no-underline"
					aria-label="Reference 11"><sup>[11]</sup></a
				><a href="#ref-12" class="text-primary no-underline" aria-label="Reference 12"
					><sup>[12]</sup></a
				>: wind-down survives a late class<a
					href="#ref-13"
					class="text-primary no-underline"
					aria-label="Reference 13"><sup>[13]</sup></a
				>, vigorous exercise ends ≥90 minutes before sleep<a
					href="#ref-14"
					class="text-primary no-underline"
					aria-label="Reference 14"><sup>[14]</sup></a
				>, demanding work avoids the afternoon trough<a
					href="#ref-2"
					class="text-primary no-underline"
					aria-label="Reference 2"><sup>[2]</sup></a
				>. Projects run on the same honesty: critical-path math<a
					href="#ref-16"
					class="text-primary no-underline"
					aria-label="Reference 16"><sup>[16]</sup></a
				>
				with one pooled buffer<a
					href="#ref-17"
					class="text-primary no-underline"
					aria-label="Reference 17"><sup>[17]</sup></a
				>
				because everyone underestimates<a
					href="#ref-18"
					class="text-primary no-underline"
					aria-label="Reference 18"><sup>[18]</sup></a
				>; hard-to-start blocks carry if-then plans<a
					href="#ref-19"
					class="text-primary no-underline"
					aria-label="Reference 19"><sup>[19]</sup></a
				>, absorbing ones get landing room<a
					href="#ref-20"
					class="text-primary no-underline"
					aria-label="Reference 20"><sup>[20]</sup></a
				>, and short varied blocks cap the cost of a wandering minute<a
					href="#ref-21"
					class="text-primary no-underline"
					aria-label="Reference 21"><sup>[21]</sup></a
				>. And every recommendation or substitution draws only on what you've chosen to share with
				Pendi: your goals, your gear, your shows. Nothing else.
			</p>

			<!-- The actual papers, numbered. Every [n] above lands here. -->
			<div use:reveal={120} class="mt-4 rounded-2xl border border-border bg-background p-5">
				<h3 class="text-sm font-medium">References</h3>
				<ol class="mt-3 grid grid-cols-1 gap-x-8 gap-y-2.5 sm:grid-cols-2">
					{#each refs as r, i (r.t)}
						<li
							id="ref-{i + 1}"
							class="flex scroll-mt-24 gap-2 text-xs leading-relaxed text-muted-foreground"
						>
							<span class="shrink-0 font-medium text-primary">[{i + 1}]</span>
							<span>
								<a
									href={r.u}
									rel="noopener"
									target="_blank"
									class="underline decoration-border underline-offset-2 transition-colors hover:text-foreground hover:decoration-primary"
								>
									{r.t} ↗
								</a>
								<span class="block opacity-80">{r.w}</span>
							</span>
						</li>
					{/each}
				</ol>
			</div>
		</div>
	</section>

	<!-- ── What makes it different ───────────────────────────────────────── -->
	<!-- Placed after the references on purpose: the claim "we compute this" is
	     worth more once the reader has just seen the papers each rule cites. -->
	<section id="different" class="mx-auto max-w-6xl scroll-mt-16 px-5 py-20 sm:px-8">
		<h2 use:reveal class="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
			Most planners store a day. This one derives one.
		</h2>
		<p use:reveal={80} class="mt-3 max-w-2xl leading-relaxed text-muted-foreground">
			The difference is not the feature list, it is where the decision happens. A calendar or a
			visual planner asks you what time something should be and then remembers your answer. Pendi
			computes the answer, shows its working, and lets you overrule it.
		</p>

		<ul
			use:reveal={140}
			class="mt-10 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2"
		>
			{#each distinctions as d (d.them)}
				<li class="bg-card p-6">
					<p class="text-sm text-muted-foreground line-through decoration-border">{d.them}</p>
					<p class="mt-2 text-sm leading-relaxed">{d.us}</p>
				</li>
			{/each}
		</ul>

		<div use:reveal={200} class="mt-10">
			<h3 class="font-display text-xl font-semibold tracking-tight">
				Side by side with what you use now
			</h3>
			<p class="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
				Each of these lays out the capability table, the arithmetic behind one placement decision,
				and the rows the other product genuinely wins.
			</p>
			<ul class="mt-5 flex flex-wrap gap-2">
				{#each RIVALS as r (r.slug)}
					<li>
						<a
							href="/compare/{r.slug}"
							class="inline-block rounded-full border border-border bg-card px-4 py-2 text-sm transition-colors hover:border-primary/40 hover:bg-muted"
						>
							Pendi vs {r.short}
						</a>
					</li>
				{/each}
			</ul>
		</div>
	</section>

	<!-- ── FAQ ───────────────────────────────────────────────────────────── -->
	<section id="faq" class="border-y border-border bg-card/60">
		<div class="mx-auto max-w-3xl scroll-mt-16 px-5 py-20 sm:px-8">
			<h2 use:reveal class="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
				Questions people actually ask.
			</h2>
			<div use:reveal={80} class="mt-8">
				<FaqList items={HOME_FAQ} />
			</div>
			<p use:reveal={140} class="mt-6 text-sm text-muted-foreground">
				<a href="/faq" class="font-medium text-foreground underline-offset-4 hover:underline"
					>All {FAQ_COUNT} questions</a
				>, including data handling, health permissions and what happens without an AI key.
			</p>
		</div>
	</section>

	<!-- ── Closing CTA ───────────────────────────────────────────────────── -->
	<section class="relative overflow-hidden">
		<!-- One beam: box bottom-center under the button, head above the headline. -->
		<Spotlight
			class="pointer-events-none absolute top-2 left-1/2 max-w-[88vw] -translate-x-1/2"
			width={360}
			height={400}
			tilt={4}
			particles={10}
			intensity={0.45}
			hardness={0.18}
		/>
		<div class="relative mx-auto max-w-6xl px-5 py-24 text-center sm:px-8">
			<h2
				use:reveal
				class="mx-auto max-w-2xl font-display text-3xl font-semibold tracking-tight text-balance sm:text-5xl"
			>
				Tomorrow morning could feel different.
			</h2>
			<p use:reveal={100} class="mx-auto mt-4 max-w-md text-muted-foreground">
				Set your rhythm once. Let the days start fitting.
			</p>
			<div use:reveal={180} class="mt-8">
				<a
					href={APP_URL}
					class="inline-block rounded-full bg-primary px-8 py-4 font-medium text-primary-foreground shadow-[0_16px_40px_-12px_var(--primary)] transition-transform hover:scale-[1.04] active:scale-[0.98]"
				>
					Open Pendi
				</a>
			</div>
		</div>
	</section>
</main>
