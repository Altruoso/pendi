<script lang="ts">
	// About & credits: what Pendi is, how it plans, the research it stands on, and
	// the data sources it owes attribution to. The TMDB notice and logo follow
	// their API terms (logo subordinate to our own branding, plus the required
	// non-endorsement statement); that block is an obligation, not decoration.
	import { resolve } from '$app/paths';
	import {
		MessageCircle,
		Cloud,
		Server,
		KeyRound,
		Cpu,
		Copy,
		Check,
		ChevronDown
	} from '@lucide/svelte';
	import * as Collapsible from '@pendi/ui/collapsible';
	import ListRow from '@pendi/ui/list-row';
	import type { ConnectivityMode } from '@pendi/types';
	import { api } from '$lib/api.js';
	import { runtime } from '$lib/runtime.js';
	import { BRAND_LOGOS } from '$lib/brand-logos.js';

	// How this client is connected. Shown plainly so anyone, especially in dev, can
	// confirm the exact endpoint the app talks to. hosted/self-hosted are "API"
	// modes and carry a URL; byok/on-device are standalone (no server).
	const mode = runtime.mode();
	const isApi = mode === 'hosted' || mode === 'self-hosted';
	const apiUrl = isApi ? runtime.apiUrl() : '';
	const CONNECTION: Record<ConnectivityMode, { icon: typeof Cloud; label: string; blurb: string }> =
		{
			hosted: {
				icon: Cloud,
				label: 'Hosted API',
				blurb: "Planning runs on Pendi's hosted service."
			},
			'self-hosted': {
				icon: Server,
				label: 'Self-hosted API',
				blurb: 'Connected to an API you or your circle host.'
			},
			byok: {
				icon: KeyRound,
				label: 'Your own key',
				blurb: 'Standalone, using your own model key. Nothing runs on a Pendi server.'
			},
			'on-device': {
				icon: Cpu,
				label: 'On device',
				blurb: 'Everything stays on this device. No account, no server.'
			}
		};
	const conn = CONNECTION[mode];
	const ConnIcon = conn.icon;

	let copied = $state(false);
	async function copyApiUrl() {
		try {
			await navigator.clipboard.writeText(apiUrl);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			/* clipboard unavailable; the URL is visible to copy by hand */
		}
	}

	// A community/support link (e.g. Discord) set in the admin console, shown only
	// when one is configured and enabled. Optional, so a failure folds to undefined
	// (the section just stays hidden) and the promise never rejects. Asked in every
	// mode, on-device included: its adapter answers with an empty config, which is
	// the truth — there is no admin console behind a single-device profile, so
	// nothing is set, which is the same answer a hosted server gives before anyone
	// sets one.
	//
	// Started INSIDE the chain rather than called straight, and that is what makes
	// "never rejects" true rather than hopeful. `api` is a proxy that builds its
	// implementation on first property access, so `api.getSupportConfig` can throw
	// before there is any promise to attach a `.catch` to — the native shell's
	// factory does exactly that when a local profile's embedded database failed to
	// open, a state the shell deliberately renders through (it sets `ready` either
	// way) so a page can tell the person what went wrong. Deferring the access into
	// the chain turns that synchronous throw into a rejection the `.catch` below
	// actually sees. This page least of all may die there: it is the one whose job
	// is to say which mode and which server you are on.
	const supportDiscord: Promise<string | undefined> = Promise.resolve()
		.then(() => api.getSupportConfig())
		.then((c) => c.discordUrl)
		.catch(() => undefined);

	const science: { group: string; items: { cite: string; grounds: string; url: string }[] }[] = [
		{
			group: "The day's shape",
			items: [
				{
					cite: 'Borbély et al. (2016): the two-process model of sleep regulation',
					grounds: 'the energy curve: circadian drive minus sleep pressure',
					url: 'https://doi.org/10.1111/jsr.12371'
				},
				{
					cite: 'Hirshkowitz et al. (2015): NSF sleep duration recommendations',
					grounds: 'age-banded sleep targets',
					url: 'https://doi.org/10.1016/j.sleh.2014.12.010'
				},
				{
					cite: 'Tassi & Muzet (2000): sleep inertia',
					grounds: 'the gentle start; nothing lands right after waking',
					url: 'https://doi.org/10.1053/smrv.2000.0098'
				},
				{
					cite: 'St-Onge et al. (2017): meal timing and frequency (AHA)',
					grounds: 'breakfast/dinner anchors around the circadian day',
					url: 'https://doi.org/10.1161/CIR.0000000000000476'
				},
				{
					cite: 'Stutz, Eiholzer & Spengler (2019): evening exercise and sleep',
					grounds: 'why workouts end well before bed',
					url: 'https://doi.org/10.1007/s40279-018-1015-0'
				},
				{
					cite: 'Wieth & Zacks (2011): insight at non-optimal times of day',
					grounds: 'creative work in loose evenings',
					url: 'https://doi.org/10.1080/13546783.2011.625663'
				},
				{
					cite: 'Oppezzo & Schwartz (2014): walking boosts creative ideation',
					grounds: 'movement placed before creative blocks',
					url: 'https://doi.org/10.1037/a0036577'
				}
			]
		},
		{
			group: 'Goals & leisure',
			items: [
				{
					cite: 'Kivetz, Urminsky & Zheng (2006): the goal-gradient hypothesis',
					grounds: 'finish pushes arm on the home stretch; wins get to breathe',
					url: 'https://doi.org/10.1509/jmkr.43.1.39'
				},
				{
					cite: 'Harkin et al. (2016): does monitoring goal progress help?',
					grounds: 'explicit one-tap progress logging',
					url: 'https://doi.org/10.1037/bul0000025'
				},
				{
					cite: 'Locke & Latham (2002): goal-setting theory',
					grounds: 'specific finish lines with pace feedback',
					url: 'https://doi.org/10.1037/0003-066X.57.9.705'
				},
				{
					cite: 'Gollwitzer & Sheeran (2006): implementation intentions',
					grounds: 'goals get concrete scheduled slots, and those slots are protected',
					url: 'https://doi.org/10.1016/S0065-2601(06)38002-1'
				},
				{
					cite: 'Sharif, Mogilner & Hershfield (2021): discretionary time and well-being',
					grounds: 'the 2 to 5 hour "you time" band',
					url: 'https://doi.org/10.1037/pspp0000391'
				},
				{
					cite: 'Przybylski, Rigby & Ryan (2010): a motivational model of video game engagement',
					grounds: 'why open-ended games are amenities, never backlog',
					url: 'https://doi.org/10.1037/a0019440'
				},
				{
					cite: 'Sonnentag & Fritz (2007): the recovery experience questionnaire',
					grounds: 'leisure that actually restores after demanding days',
					url: 'https://doi.org/10.1037/1076-8998.12.3.204'
				},
				{
					cite: 'Stebbins: the serious leisure perspective',
					grounds: 'the hobby / amenity / pursuit distinction itself',
					url: 'https://www.seriousleisure.net/concepts.html'
				}
			]
		},
		{
			group: 'Projects & honest estimates',
			items: [
				{
					cite: 'Kelley & Walker (1959): critical-path planning and scheduling',
					grounds: 'which steps can slip and which cannot (float and the critical path)',
					url: 'https://mosaicprojects.com.au/PDF/PM-History_Critical_Path_Planning_&_Scheduling_Kelley_and_Walker_1959.pdf'
				},
				{
					cite: 'MacCrimmon & Ryavec (1962): an analytical study of the PERT assumptions',
					grounds: 'three-point effort estimates, and why computed finish dates lean optimistic',
					url: 'https://www.rand.org/pubs/research_memoranda/RM3408.html'
				},
				{
					cite: 'Geekie & Steyn (2008): buffer sizing for critical chain project management',
					grounds: 'one pooled, visible buffer instead of padding every step',
					url: 'https://sajie.journals.ac.za/pub/article/view/107'
				},
				{
					cite: 'Buehler, Griffin & Ross (1994): exploring the planning fallacy',
					grounds: 'why your estimate is treated as the hopeful case, kindly',
					url: 'https://doi.org/10.1037/0022-3514.67.3.366'
				},
				{
					cite: 'Smith (1956): various optimizers for single-stage production',
					grounds: "which project gets today's session (weighted shortest job first)",
					url: 'https://doi.org/10.1002/nav.3800030106'
				},
				{
					cite: 'Mark, Gonzalez & Harris (2005): no task left behind?',
					grounds: 'the 25-minute cost of switching projects mid-day',
					url: 'https://doi.org/10.1145/1054972.1055017'
				},
				{
					cite: 'GAO (2015): schedule assessment guide',
					grounds: 'merge bias, and promising the safe date rather than the perfect one',
					url: 'https://www.gao.gov/products/gao-16-89g'
				}
			]
		},
		{
			group: 'How you focus',
			items: [
				{
					cite: 'Gawrilow, Gollwitzer & Oettingen (2011): if-then plans and delay of gratification in ADHD',
					grounds: 'the when-then scaffold on hard-to-start blocks',
					url: 'https://doi.org/10.1007/s10608-010-9309-z'
				},
				{
					cite: 'Volkow et al. (2011): motivation and the dopamine reward pathway in ADHD',
					grounds: 'pairing dull work with something engaging, right after it',
					url: 'https://doi.org/10.1038/mp.2010.97'
				},
				{
					cite: 'Milkman, Minson & Volpp (2014): temptation bundling',
					grounds: 'why the engaging anchor sits directly before the hard block',
					url: 'https://doi.org/10.1287/mnsc.2013.1784'
				},
				{
					cite: 'Ashinoff & Abu-Akel (2021): hyperfocus, the forgotten frontier of attention',
					grounds: 'landing room after absorbing blocks, and cues that actually land',
					url: 'https://doi.org/10.1007/s00426-019-01245-8'
				},
				{
					cite: 'Groen et al. (2020): hyperfocus experiences in adults',
					grounds: 'buffer sizes from real episode lengths (most adults know the feeling)',
					url: 'https://doi.org/10.1016/j.ridd.2020.103789'
				},
				{
					cite: 'Kofler et al. (2013): reaction-time variability in ADHD, a 319-study meta-analysis',
					grounds: 'shorter varied blocks that cap the cost of a wandering minute',
					url: 'https://doi.org/10.1016/j.cpr.2013.06.001'
				},
				{
					cite: 'Söderlund, Sikström & Smart (2007): noise improves cognition in ADHD',
					grounds: 'why "engaged" recharge is a dial, not a default',
					url: 'https://doi.org/10.1111/j.1469-7610.2007.01749.x'
				},
				{
					cite: 'Zheng, Wang, Chiu & Shum (2022): time perception deficits, a meta-analysis',
					grounds: 'the optimistic time-sense dial widening buffers over shifting estimates',
					url: 'https://doi.org/10.1177/1087054720978557'
				},
				{
					cite: 'Safren et al. (2010): CBT for adult ADHD, a randomized controlled trial',
					grounds: 'breaking work into steps sized to your own attention span',
					url: 'https://doi.org/10.1001/jama.2010.1192'
				},
				{
					cite: 'Albulescu et al. (2022): micro-breaks, a meta-analysis',
					grounds: 'breaks that restore energy honestly (and what they cannot do)',
					url: 'https://doi.org/10.1371/journal.pone.0272460'
				}
			]
		}
	];

	// `logo` is a simple-icons slug in BRAND_LOGOS where a clean mark exists.
	const sources: { name: string; url: string; provides: string; logo?: string }[] = [
		{
			name: 'IGDB',
			url: 'https://www.igdb.com',
			provides: 'Game search, release dates, and cover art.',
			logo: 'igdb'
		},
		{
			name: 'AniList',
			url: 'https://anilist.co',
			provides: 'Anime and manga data, episodes, and airing schedules.',
			logo: 'anilist'
		},
		{
			name: 'Open Library',
			url: 'https://openlibrary.org',
			provides: 'Book search and metadata, from the Internet Archive.',
			logo: 'openlibrary'
		},
		{
			name: 'HowLongToBeat',
			url: 'https://howlongtobeat.com',
			provides: 'Playtime estimates that size game pursuits honestly.',
			logo: 'howlongtobeat'
		},
		{
			name: 'Open-Meteo',
			url: 'https://open-meteo.com',
			provides: 'Weather data (CC BY 4.0), the forecasts your days plan around.',
			logo: 'openmeteo'
		}
	];

	const stack: { name: string; url: string; logo?: string }[] = [
		{ name: 'Svelte & SvelteKit', url: 'https://svelte.dev', logo: 'svelte' },
		{ name: 'Tauri', url: 'https://tauri.app', logo: 'tauri' },
		{ name: 'NestJS', url: 'https://nestjs.com', logo: 'nestjs' },
		{ name: 'SurrealDB', url: 'https://surrealdb.com', logo: 'surrealdb' },
		{ name: 'shadcn-svelte', url: 'https://shadcn-svelte.com', logo: 'shadcnui' },
		{ name: 'Bits UI', url: 'https://bits-ui.com', logo: 'bitsui' },
		{ name: 'Lucide', url: 'https://lucide.dev', logo: 'lucide' },
		{ name: 'LayerCake', url: 'https://layercake.graphics', logo: 'layercake' },
		{ name: 'D3', url: 'https://d3js.org', logo: 'd3dotjs' },
		{ name: 'Tailwind CSS', url: 'https://tailwindcss.com', logo: 'tailwindcss' },
		{ name: 'Better Auth', url: 'https://better-auth.com', logo: 'betterauth' },
		{ name: "Anthropic's Claude", url: 'https://anthropic.com', logo: 'anthropic' }
	];

	// Independent open state per accordion group (starts collapsed). Seed every
	// group key to false up front: Collapsible's `open` has a fallback value, so
	// binding an undefined member (an unseeded key) throws props_invalid_value.
	let openGroup = $state<Record<string, boolean>>(
		Object.fromEntries(science.map((g) => [g.group, false]))
	);
</script>

{#snippet brandMark(slug: string)}
	<!-- Each BRAND_LOGOS value is a complete monochrome <svg> (varied viewBoxes,
	     some multi-path), sized to fill this square slot in currentColor. -->
	<span class="inline-flex size-4 shrink-0 opacity-70" aria-hidden="true">
		<!-- eslint-disable-next-line svelte/no-at-html-tags — trusted static BRAND_LOGOS constant, no user input -->
		{@html BRAND_LOGOS[slug]}
	</span>
{/snippet}

<header class="mb-8 space-y-1">
	<h1 class="font-display text-2xl font-semibold tracking-tight">About Pendi</h1>
	<p class="text-sm text-muted-foreground">
		How Pendi plans, the science it stands on, and its credits.
	</p>
</header>

<div class="space-y-6">
	<!-- ── How this client is connected ──────────────────────────────────── -->
	<section class="space-y-3">
		<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Connection</h2>
		<div class="rounded-xl border p-4">
			<div class="flex items-start gap-3">
				<span class="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
					<ConnIcon class="size-5" />
				</span>
				<div class="min-w-0 flex-1 space-y-0.5">
					<p class="text-sm font-medium">{conn.label}</p>
					<p class="text-xs leading-relaxed text-muted-foreground">{conn.blurb}</p>
				</div>
			</div>
			{#if isApi}
				<div class="mt-3 flex items-center gap-2 border-t pt-3">
					<span class="shrink-0 text-xs text-muted-foreground">Endpoint</span>
					<code
						class="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1 font-mono text-xs text-foreground/80"
						title={apiUrl}>{apiUrl}</code
					>
					<button
						type="button"
						onclick={copyApiUrl}
						aria-label="Copy the API URL"
						class="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
					>
						{#if copied}<Check class="size-4 text-primary" />{:else}<Copy class="size-4" />{/if}
					</button>
				</div>
			{/if}
		</div>
	</section>

	<!-- ── Community & support ───────────────────────────────────────────── -->
	{#await supportDiscord then discordUrl}
		{#if discordUrl}
			<section class="space-y-3">
				<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
					Community &amp; support
				</h2>
				<ListRow
					href={discordUrl}
					target="_blank"
					rel="external noreferrer"
					title="Join us on Discord"
					subtitle="Questions, feedback, and a friendly community. Come say hi."
					wrap
				>
					{#snippet leading()}
						<MessageCircle class="size-5 text-primary" />
					{/snippet}
				</ListRow>
			</section>
		{/if}
	{/await}

	<!-- ── How it plans ──────────────────────────────────────────────────── -->
	<section class="space-y-3">
		<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">How it plans</h2>
		<div class="space-y-3 rounded-xl border p-4 text-sm leading-relaxed">
			<p>
				The schedule comes from a <span class="font-medium">deterministic engine</span>: a circadian
				energy model (sleep pressure against your internal clock) that places commitments, hobbies,
				and meals where your energy actually is. Same inputs, same day, every time. Nothing about
				its shape is decided by an AI.
			</p>
			<p>
				With an AI key configured, Claude does two jobs: it rewords the day in a warmer voice, and
				it powers the chat that adjusts plans when life happens. It never rewrites the science
				underneath. Pendi also thinks in wake-to-sleep cycles rather than calendar days, so
				night-shift rhythms are first-class, and health data is reduced to a compact on-device
				summary that never leaves this device.
			</p>
		</div>
	</section>

	<!-- ── The science (accordion) ───────────────────────────────────────── -->
	<section class="space-y-3">
		<div class="space-y-1">
			<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
				The science it stands on
			</h2>
			<p class="text-sm text-muted-foreground">
				The engine's constants trace to published research. The load-bearing papers, by area:
			</p>
		</div>
		{#each science as group (group.group)}
			<Collapsible.Root bind:open={openGroup[group.group]} class="rounded-xl border">
				<Collapsible.Trigger
					class="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium"
				>
					<ChevronDown
						class="size-4 shrink-0 text-muted-foreground transition-transform duration-200 {openGroup[
							group.group
						]
							? ''
							: '-rotate-90'}"
					/>
					<span class="min-w-0 flex-1">{group.group}</span>
					<span class="shrink-0 text-xs tabular-nums text-muted-foreground">
						{group.items.length} papers
					</span>
				</Collapsible.Trigger>
				<Collapsible.Content>
					<ul class="space-y-2.5 border-t px-4 pt-3 pb-4">
						{#each group.items as item (item.url)}
							<li class="text-sm">
								<a
									href={item.url}
									target="_blank"
									rel="external noreferrer"
									class="font-medium underline-offset-2 hover:underline">{item.cite}</a
								>
								<span class="block text-xs text-muted-foreground">{item.grounds}</span>
							</li>
						{/each}
					</ul>
				</Collapsible.Content>
			</Collapsible.Root>
		{/each}
	</section>

	<!-- ── Data sources & attribution ────────────────────────────────────── -->
	<section class="space-y-3">
		<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Data sources</h2>

		<!-- TMDB first: their API terms require the logo + this exact notice. -->
		<div class="space-y-2.5 rounded-xl border p-4">
			<a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" aria-label="TMDB">
				<svg
					viewBox="0 0 273.42 35.52"
					role="img"
					aria-label="TMDB logo"
					class="h-3.5 w-auto"
					xmlns="http://www.w3.org/2000/svg"
				>
					<defs>
						<linearGradient
							id="tmdb-grad"
							y1="17.76"
							x2="273.42"
							y2="17.76"
							gradientUnits="userSpaceOnUse"
						>
							<stop offset="0" stop-color="#90cea1" />
							<stop offset="0.56" stop-color="#3cbec9" />
							<stop offset="1" stop-color="#00b3e5" />
						</linearGradient>
					</defs>
					<path
						fill="url(#tmdb-grad)"
						d="M191.85,35.37h63.9A17.67,17.67,0,0,0,273.42,17.7h0A17.67,17.67,0,0,0,255.75,0h-63.9A17.67,17.67,0,0,0,174.18,17.7h0A17.67,17.67,0,0,0,191.85,35.37ZM10.1,35.42h7.8V6.92H28V0H0v6.9H10.1Zm28.1,0H46V8.25h.1L55.05,35.4h6L70.3,8.25h.1V35.4h7.8V0H66.45l-8.2,23.1h-.1L50,0H38.2ZM89.14.12h11.7a33.56,33.56,0,0,1,8.08,1,18.52,18.52,0,0,1,6.67,3.08,15.09,15.09,0,0,1,4.53,5.52,18.5,18.5,0,0,1,1.67,8.25,16.91,16.91,0,0,1-1.62,7.58,16.3,16.3,0,0,1-4.38,5.5,19.24,19.24,0,0,1-6.35,3.37,24.53,24.53,0,0,1-7.55,1.15H89.14Zm7.8,28.2h4a21.66,21.66,0,0,0,5-.55A10.58,10.58,0,0,0,110,26a8.73,8.73,0,0,0,2.68-3.35,11.9,11.9,0,0,0,1-5.08,9.87,9.87,0,0,0-1-4.52,9.17,9.17,0,0,0-2.63-3.18A11.61,11.61,0,0,0,106.22,8a17.06,17.06,0,0,0-4.68-.63h-4.6ZM133.09.12h13.2a32.87,32.87,0,0,1,4.63.33,12.66,12.66,0,0,1,4.17,1.3,7.94,7.94,0,0,1,3,2.72,8.34,8.34,0,0,1,1.15,4.65,7.48,7.48,0,0,1-1.67,5,9.13,9.13,0,0,1-4.43,2.82V17a10.28,10.28,0,0,1,3.18,1,8.51,8.51,0,0,1,2.45,1.85,7.79,7.79,0,0,1,1.57,2.62,9.16,9.16,0,0,1,.55,3.2,8.52,8.52,0,0,1-1.2,4.68,9.32,9.32,0,0,1-3.1,3A13.38,13.38,0,0,1,152.32,35a22.5,22.5,0,0,1-4.73.5h-14.5Zm7.8,14.15h5.65a7.65,7.65,0,0,0,1.78-.2,4.78,4.78,0,0,0,1.57-.65,3.43,3.43,0,0,0,1.13-1.2,3.63,3.63,0,0,0,.42-1.8A3.3,3.3,0,0,0,151,8.6a3.42,3.42,0,0,0-1.23-1.13A6.07,6.07,0,0,0,148,6.9a9.9,9.9,0,0,0-1.85-.18h-5.3Zm0,14.65h7a8.27,8.27,0,0,0,1.83-.2,4.67,4.67,0,0,0,1.67-.7,3.93,3.93,0,0,0,1.23-1.3,3.8,3.8,0,0,0,.47-1.95,3.16,3.16,0,0,0-.62-2,4,4,0,0,0-1.58-1.18,8.23,8.23,0,0,0-2-.55,15.12,15.12,0,0,0-2.05-.15h-5.9Z"
					/>
				</svg>
			</a>
			<p class="text-sm leading-relaxed">
				This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise
				approved by TMDB.
			</p>
			<p class="text-xs text-muted-foreground">
				Movie and TV search, release dates, and poster art in your watch lists come from
				<a
					href="https://www.themoviedb.org"
					target="_blank"
					rel="noreferrer"
					class="underline-offset-2 hover:underline">themoviedb.org</a
				>.
			</p>
		</div>

		<ul class="space-y-1.5">
			{#each sources as s (s.name)}
				<li class="flex items-start gap-3 rounded-lg border px-3 py-2 text-sm">
					<span class="mt-0.5 flex size-4 shrink-0 items-center justify-center">
						{#if s.logo}{@render brandMark(s.logo)}{/if}
					</span>
					<span class="min-w-0">
						<a
							href={s.url}
							target="_blank"
							rel="external noreferrer"
							class="font-medium underline-offset-2 hover:underline">{s.name}</a
						>
						<span class="block text-xs text-muted-foreground">{s.provides}</span>
					</span>
				</li>
			{/each}
		</ul>
	</section>

	<!-- ── Built with ────────────────────────────────────────────────────── -->
	<section class="space-y-3">
		<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Built with</h2>
		<ul class="flex flex-wrap gap-1.5">
			{#each stack as tool (tool.name)}
				<li>
					<a
						href={tool.url}
						target="_blank"
						rel="external noreferrer"
						class="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
					>
						{#if tool.logo}{@render brandMark(tool.logo)}{/if}
						{tool.name}
					</a>
				</li>
			{/each}
		</ul>
		<p class="text-xs text-muted-foreground">
			Thank you to everyone who builds and maintains these. Pendi stands on a lot of generous work.
		</p>
	</section>

	<!-- ── Legal ─────────────────────────────────────────────────────────── -->
	<section class="space-y-3">
		<h2 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Legal</h2>
		<ul class="space-y-1.5">
			<li class="rounded-lg border px-3 py-2 text-sm">
				<a href={resolve('/privacy')} class="font-medium underline-offset-2 hover:underline"
					>Privacy Policy</a
				>
				<span class="block text-xs text-muted-foreground">
					What Pendi collects, how it's used and shared, and your controls.
				</span>
			</li>
			<li class="rounded-lg border px-3 py-2 text-sm">
				<a href={resolve('/terms')} class="font-medium underline-offset-2 hover:underline"
					>Terms of Service</a
				>
				<span class="block text-xs text-muted-foreground"
					>The terms that govern your use of Pendi.</span
				>
			</li>
		</ul>
	</section>
</div>
