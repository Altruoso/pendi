/**
 * A realistic {@link WidgetContext} for the dev gallery (`src/routes/+page.svelte`).
 *
 * DEV-ONLY. It lives under `lib/` so `svelte-check` type-checks it against the
 * real context (a fixture that drifts from the type is worse than no fixture),
 * but `package.json`'s `files` excludes `dist/dev/**` so it never ships, and
 * nothing in `lib/index.ts` re-exports it.
 *
 * The data is deliberately SHAPED, not minimal: a day with a full spread of
 * blocks, weather with notable stretches and sunrise/sunset, a balance + quota
 * the donut can actually draw, six to-dos across every priority and with
 * subtasks/deadlines/scaffolds, a project with a dependency chain, reminders,
 * releases, feed items, and a journal entry. A layout only overflows when it has
 * something to overflow with — an empty fixture proves nothing.
 *
 * The Showcase and the Tree get BOTH states. Their unconfigured layout is a
 * first-class one — it is what a brand-new user sees — but a fixture that only
 * ever answers `null` gives those two tracks a harness that never renders the
 * layout they are being asked to fix, and 18 cells that scan clean no matter
 * what the real thing does. So the resolvers answer for the fixture's OWN ids
 * and `null` for anything else, and the gallery's "Showcase / tree configured"
 * toggle chooses which config it threads in ({@link mockWidgetConfig}).
 *
 * Everything is built through the zod schemas rather than typed literals, so a
 * fixture that stops matching `@pendi/types` throws at gallery load instead of
 * silently drifting past `.optional()`s.
 */
import {
	FeedItem,
	GeneratedDayPlan,
	MediaRelease,
	OnboardingProfile,
	Project,
	ProjectStep,
	Reminder,
	Todo,
	Tracker,
	WeatherSummary
} from '@pendi/types';
import { cycleDonutModel } from '@pendi/engine';
import { encodeBakedTree, type BakedTree } from '@pendi/florasynth';
import type {
	JournalSummary,
	ResolvedMedia,
	ResolvedTree,
	TreeWidgetState,
	WidgetContext
} from '../types.js';

/** `YYYY-MM-DD` for a date offset from today. */
const iso = (offsetDays = 0): string => {
	const d = new Date();
	d.setDate(d.getDate() + offsetDays);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * A wall-clock time on a day offset from today, in the repo's plan-block form:
 * the LITERAL characters are the local clock and the `Z` is decorative. Renderers
 * read the hour with `iso.slice(11, 13)` (see `clockOf` in the your-day widget
 * and `spanOfBlock` in rough.ts), so `new Date(...).toISOString()` would shift
 * every block by the machine's UTC offset and the fixture would show a 19:00
 * dinner at 13:30.
 */
const at = (hhmm: string, offsetDays = 0): string => `${iso(offsetDays)}T${hhmm}:00.000Z`;

const TODAY = iso();

/** A plausible energy curve: groggy at wake, a late-morning peak, the post-lunch
 *  dip, a smaller evening rise, then the slide into the night. */
const energyCurve = Array.from({ length: 48 }, (_, i) => {
	const minutes = i * 30;
	const hour = minutes / 60;
	let value: number;
	if (hour < 7) value = 0.08;
	else if (hour < 8) value = 0.35;
	else if (hour < 11.5) value = 0.55 + (hour - 8) * 0.09;
	else if (hour < 13) value = 0.82 - (hour - 11.5) * 0.12;
	else if (hour < 15) value = 0.64 - (hour - 13) * 0.11;
	else if (hour < 19) value = 0.42 + (hour - 15) * 0.05;
	else if (hour < 22) value = 0.62 - (hour - 19) * 0.13;
	else value = 0.18;
	return { minutes, value: Math.max(0.05, Math.min(0.95, Number(value.toFixed(2)))) };
});

const plan = GeneratedDayPlan.parse({
	date: TODAY,
	intro: "Good morning, Ash. There's studio time before lunch and the evening is yours.",
	targetEvents: 8,
	energyCurve,
	weather: {
		tempC: 19,
		code: 3,
		label: 'Partly cloudy',
		isDaylight: true,
		// The label a picked place actually carries, region and all — the tile trims
		// it to the locality, and a fixture holding a bare "Lisbon" would never show
		// that it does.
		place: 'Lisbon, Portugal',
		sunrise: '06:12',
		sunset: '19:44',
		events: [
			// THREE non-wind stretches spread across the day, on purpose: with only
			// one, the tile shows it whatever the clock says, and the relevance
			// ranking (lead with what is happening now, else what is next) is
			// unreachable in the gallery — a fixture that cannot reach the branch
			// silently sets the bar at whatever the degenerate case looks like.
			{ startLocal: '06:30', endLocal: '08:00', kind: 'fog', label: 'Fog first thing' },
			{ startLocal: '14:00', endLocal: '16:00', kind: 'rain', label: 'Rain through the afternoon' },
			{ startLocal: '19:00', endLocal: '20:30', kind: 'showers', label: 'A shower after dinner' },
			{ startLocal: '18:00', endLocal: '20:00', kind: 'breezy', label: 'Breezy toward evening' }
		]
	},
	blocks: [
		{
			id: 'b1',
			uid: 'u-walk',
			title: 'Morning walk',
			start: at('07:00'),
			end: at('07:30'),
			kind: 'movement',
			energy: 'medium',
			activityType: 'movement',
			recommendation: 'Loop the park before the streets fill up.',
			natures: ['personal'],
			energyRequirement: 0.2,
			expectedEnergyDelta: 0.15,
			value: 0.6
		},
		{
			id: 'b2',
			uid: 'u-breakfast',
			title: 'Breakfast',
			start: at('07:30'),
			end: at('08:00'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			caffeineMg: 95,
			natures: ['personal']
		},
		{
			id: 'b3',
			uid: 'u-studio',
			title: 'Studio — client build',
			start: at('09:00'),
			end: at('12:30'),
			kind: 'work',
			energy: 'high',
			activityType: 'focus',
			recurring: true,
			recommendation: 'The messy middle of the build; leave the polish for tomorrow.',
			natures: ['obligation'],
			energyRequirement: 0.7,
			expectedEnergyDelta: -0.25,
			value: 0.7,
			precision: 'slot'
		},
		{
			id: 'b4',
			uid: 'u-lunch',
			title: 'Lunch',
			start: at('12:30'),
			end: at('13:15'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			natures: ['personal']
		},
		{
			id: 'b5',
			// A project session's uid is `project-<projectId>-<stepId>` — the shape the
			// engine emits and the ONLY one `projectRefOfUid` resolves (it returns null
			// for anything not so prefixed). A placeholder here silently costs the
			// project widget its whole primary branch: no placed session, so no blocker
			// and no logged-time facts, and every size renders "No time set yet".
			uid: 'project-p1-p1s1',
			title: 'Portfolio — write the case study',
			start: at('13:30'),
			end: at('15:00'),
			kind: 'work',
			energy: 'medium',
			activityType: 'focus',
			recommendation: 'Open last week’s notes and write the first section straight through.',
			// The engine writes what a step waits on onto the block; the widget reads it
			// back as its "Waiting on …" fact. Present here so that fact is exercised.
			blockedBy: 'Shoot the process photos',
			natures: ['obligation'],
			activationCost: 0.7,
			activation: {
				firstStep: 'Open the doc and write one true sentence about the brief.',
				ifThen: 'When lunch is cleared away, I open the case-study doc.'
			},
			phases: {
				warmUpMin: 10,
				wrapUpMin: 5,
				wrapUp: 'Note where you stopped and the next section.'
			},
			energyRequirement: 0.6,
			value: 0.85
		},
		{
			id: 'b6',
			uid: 'u-coffee',
			title: 'Coffee, outside',
			start: at('15:00'),
			end: at('15:20'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			caffeineMg: 80,
			natures: ['personal']
		},
		{
			id: 'b7',
			uid: 'u-piano',
			title: 'Piano — scales, then the new piece',
			start: at('16:00'),
			end: at('17:00'),
			kind: 'personal',
			energy: 'medium',
			activityType: 'leisure',
			interest: 'Piano',
			category: 'create',
			natures: ['personal', 'leisure'],
			precision: 'window',
			value: 0.9
		},
		{
			id: 'b8',
			uid: 'u-retro',
			title: 'Team retro (imported)',
			start: at('19:00'),
			end: at('20:00'),
			kind: 'work',
			energy: 'medium',
			activityType: 'other',
			natures: ['obligation', 'social'],
			origin: { sources: [{ id: 'cal-work', name: 'Work' }] }
		},
		{
			id: 'b9',
			uid: 'u-mira',
			title: 'Dinner with Mira',
			start: at('19:30'),
			end: at('21:00'),
			kind: 'connection',
			energy: 'medium',
			activityType: 'leisure',
			natures: ['social', 'leisure'],
			value: 0.9
		},
		{
			id: 'b10',
			uid: 'u-winddown',
			title: 'Wind-down',
			start: at('22:30'),
			end: at('23:15'),
			kind: 'rest',
			energy: 'low',
			activityType: 'rest',
			natures: ['personal']
		}
	],
	balance: {
		sleepMin: 450,
		obligatedMin: 300,
		personalMin: 285,
		freeMin: 405,
		connectionMin: 90,
		leisureMin: 150,
		movementMin: 30,
		projectMin: 90,
		focusMin: 300,
		practice: [{ label: 'Piano', minutes: 60 }]
	},
	quota: {
		sleep: { plannedMin: 450, targetMin: 480, state: 'under' },
		youTime: { plannedMin: 195, targetMin: 210, state: 'ok' },
		social: { plannedMin: 90, targetMin: 60, state: 'ok' },
		leisure: { plannedMin: 150, floorMin: 90, ceilMin: 300, state: 'ok' },
		movement: { plannedMin: 30, floorMin: 21, ceilMin: 43, state: 'ok' },
		obligated: { plannedMin: 300, maxMin: 480, state: 'ok', loaded: true }
	},
	conflictNotes: ['Wind-down moved 15 min later to keep dinner whole.'],
	// One real clash, deliberately un-repaired: two things Pendi does not own sit
	// on the same minutes, so the user decides. Exercises the timeline's markers.
	conflicts: [
		{
			id: 'double_booked:u-mira|u-retro',
			kind: 'double_booked',
			blockUids: ['u-mira', 'u-retro'],
			overlapStartMin: 1170,
			overlapEndMin: 1200
		}
	],
	cutoffs: [
		{
			kind: 'caffeine',
			at: '15:30',
			label: 'Last coffee',
			note: 'Caffeine after this is still around at bedtime.'
		},
		{
			kind: 'heavy-meal',
			at: '20:30',
			label: 'Last big meal',
			note: 'A heavy plate this late tends to cost you the first hour of sleep.'
		}
	]
});

const profile = OnboardingProfile.parse({
	name: 'Ash',
	age: 27,
	sex: 'other',
	wake: '07:00',
	sleep: '23:30',
	location: { label: 'Lisbon, Portugal', lat: 38.72, lon: -9.14, timezone: 'Europe/Lisbon' },
	bio: 'Freelance designer, two days a week in a shared studio.',
	amenities: ['Piano', 'Bike', 'Shared studio'],
	commitments: [
		{
			id: 'c-studio',
			type: 'work',
			label: 'Studio',
			days: ['MO', 'TU', 'WE', 'TH'],
			start: '09:00',
			end: '12:30',
			commuteMin: 15,
			natures: ['obligation']
		}
	],
	goals: [
		{ label: 'Piano', category: 'create', cadencePerWeek: 4, durationMin: 60 },
		{ label: 'Run', category: 'exercise', cadencePerWeek: 3, durationMin: 40 }
	],
	essentials: {
		breaks: [
			{ id: 'breakfast', label: 'Breakfast', kind: 'meal', anchor: 'morning', at: '07:30' },
			{ id: 'lunch', label: 'Lunch', kind: 'meal', anchor: 'midday', at: '12:30' },
			{ id: 'dinner', label: 'Dinner', kind: 'meal', anchor: 'evening', at: '19:30' }
		]
	},
	quotas: {
		sleepMin: 480,
		youTimeMin: 210,
		socialMin: 60,
		obligatedMaxMin: 480,
		weekAnchor: 'MO'
	},
	onboardingComplete: true
});

const todos = [
	Todo.parse({
		id: 't1',
		title: 'Send the studio invoice',
		priority: 0,
		deadline: TODAY,
		status: 'open',
		estimatedMin: 15,
		subtasks: [
			{ id: 's1', title: 'Pull the hours', done: true },
			{ id: 's2', title: 'Send it', done: false }
		],
		createdAt: at('08:00', -2)
	}),
	Todo.parse({
		id: 't2',
		title: 'Book the dentist',
		priority: 1,
		deadline: iso(3),
		remindAt: at('16:00'),
		status: 'open',
		appeal: 'dread',
		createdAt: at('09:10', -5)
	}),
	Todo.parse({
		id: 't3',
		title: 'Draft the case-study intro',
		priority: 1,
		status: 'open',
		firstStep: 'Write one sentence about what the brief actually asked for.',
		ifThen: 'When I sit down after lunch, I open the doc first.',
		subtasks: [
			{ id: 's3', title: 'Skim the old notes', done: true },
			{ id: 's4', title: 'Outline three beats', done: false },
			{ id: 's5', title: 'Write the opener', done: false }
		],
		estimatedMin: 45,
		createdAt: at('11:00', -1)
	}),
	Todo.parse({
		id: 't4',
		title: 'Reply to Sam about the trip',
		priority: 2,
		status: 'open',
		createdAt: at('19:30', -1)
	}),
	Todo.parse({
		id: 't5',
		title: 'Order watercolour paper',
		priority: 3,
		status: 'open',
		createdAt: at('20:00', -4)
	}),
	Todo.parse({
		id: 't6',
		title: 'Renew the library books',
		priority: 2,
		deadline: iso(1),
		status: 'done',
		createdAt: at('12:00', -6),
		completedAt: at('18:20', -1)
	})
];

const projects = [
	Project.parse({
		id: 'p1',
		title: 'Portfolio rebuild',
		description: 'Rewrite the case studies and rebuild the grid before the autumn applications.',
		targetDate: iso(18),
		status: 'active',
		nature: ['obligation'],
		dailyBudgetMin: 90,
		linkedGoalLabel: 'Piano',
		log: [
			{ at: at('14:00', -2), stepId: 'p1s1', deltaMin: 75 },
			{ at: at('13:40', -1), stepId: 'p1s1', deltaMin: 90 },
			// TODAY — without an entry dated today the "45m logged today" fact never
			// renders, and the widget is audited one fact row short of its real state.
			{ at: at('11:20'), stepId: 'p1s1', deltaMin: 45 }
		],
		createdAt: at('09:00', -21)
	})
];

const steps: Record<string, ProjectStep[]> = {
	p1: [
		ProjectStep.parse({
			id: 'p1s1',
			projectId: 'p1',
			title: 'Write the case study',
			order: 0,
			note: 'The long one — the rebrand.',
			targetDate: iso(4),
			status: 'in-progress',
			loggedMin: 165,
			createdAt: at('09:00', -21)
		}),
		ProjectStep.parse({
			id: 'p1s2',
			projectId: 'p1',
			title: 'Shoot the process photos',
			order: 1,
			dependsOn: ['p1s1'],
			targetDate: iso(9),
			createdAt: at('09:00', -21)
		}),
		ProjectStep.parse({
			id: 'p1s3',
			projectId: 'p1',
			title: 'Rebuild the grid',
			order: 2,
			dependsOn: ['p1s1'],
			targetDate: iso(13),
			createdAt: at('09:00', -21)
		}),
		ProjectStep.parse({
			id: 'p1s4',
			projectId: 'p1',
			title: 'Ship it',
			order: 3,
			dependsOn: ['p1s2', 'p1s3'],
			targetDate: iso(18),
			createdAt: at('09:00', -21)
		})
	]
};

const reminders = [
	Reminder.parse({
		id: 'r1',
		message: 'Call the dentist before they close',
		dueAt: at('16:00'),
		priority: 1,
		entityRef: { kind: 'todo', id: 't2' },
		createdAt: at('09:00', -5)
	}),
	Reminder.parse({
		id: 'r2',
		message: 'Invoice is due today',
		dueAt: at('11:00'),
		priority: 0,
		entityRef: { kind: 'todo', id: 't1' },
		createdAt: at('08:00', -2)
	}),
	Reminder.parse({
		id: 'r3',
		message: 'Water the plants',
		dueAt: at('20:00'),
		createdAt: at('20:00', -7)
	})
];

const releases = [
	MediaRelease.parse({
		provider: 'catalog',
		externalId: 'a1',
		kind: 'anime',
		title: 'Frieren: Beyond Journey’s End',
		label: 'Ep 12',
		releaseAt: at('17:30')
	}),
	MediaRelease.parse({
		provider: 'catalog',
		externalId: 'm1',
		kind: 'manga',
		title: 'Blue Period',
		label: 'Ch 68',
		releaseAt: at('21:00')
	})
];

const feedItems = [
	FeedItem.parse({
		feedId: 'f1',
		feedTitle: 'Robin Rendle',
		guid: 'g1',
		title: 'Notes on making a website slowly',
		summary: 'On building a thing over years instead of a weekend, and why that changes it.',
		link: 'https://example.com/slowly',
		publishedAt: at('06:40')
	}),
	FeedItem.parse({
		feedId: 'f2',
		feedTitle: 'Increment',
		guid: 'g2',
		title: 'The quiet work of maintenance',
		summary: 'Nobody ships a changelog entry for the bug that never happened.',
		link: 'https://example.com/maintenance',
		publishedAt: at('08:15')
	}),
	FeedItem.parse({
		feedId: 'f1',
		feedTitle: 'Robin Rendle',
		guid: 'g3',
		title: 'Type at small sizes',
		summary: 'A short one about the 11px problem.',
		link: 'https://example.com/type',
		publishedAt: at('12:05')
	}),
	FeedItem.parse({
		feedId: 'f3',
		feedTitle: 'Studio letters',
		guid: 'g4',
		title: 'What we learned rebuilding the shop',
		summary: 'Six months, one rewrite, and a list of things we would not do again.',
		link: 'https://example.com/shop',
		publishedAt: at('15:50')
	})
];

const journal: JournalSummary = {
	preview: 'Slow start, good middle. The case study finally has a shape I like.',
	hasMedia: true,
	updatedAt: at('21:40')
};

/** ~14 weeks of episode counts, so the heatmap/histogram/line views all have a
 *  series with real texture (gaps included — an un-logged day is data too). */
const trackerCounts = (): Record<string, number> => {
	const out: Record<string, number> = {};
	for (let i = 0; i < 98; i++) {
		const day = iso(-i);
		// A deterministic pseudo-series: weekend-heavy, with genuine blank days.
		const seed = (i * 7919) % 11;
		if (seed < 3) continue;
		out[day] = seed > 8 ? 4 : seed > 6 ? 3 : seed > 4 ? 2 : 1;
	}
	return out;
};

const tracker = Tracker.parse({
	id: 'tr1',
	name: 'Episodes',
	unit: 'episodes',
	emoji: '📺',
	color: 'connection',
	source: 'manual',
	target: 2,
	createdAt: at('09:00', -120),
	data: { counts: trackerCounts() }
});

// ─────────────────────────────────────────────────────────────────────────────
// Showcase + Tree fixtures — the CONFIGURED half of those two widgets
// ─────────────────────────────────────────────────────────────────────────────

/** An inline SVG "photo": a warm gradient with a horizon and a sun, at a given
 *  aspect. Data URIs keep the harness offline and deterministic — a network
 *  image would make "does the tile letterbox correctly?" depend on the wifi. */
const svgMedia = (w: number, h: number, a: string, b: string, sun: string): string => {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
<rect width="${w}" height="${h}" fill="url(#g)"/>
<circle cx="${Math.round(w * 0.72)}" cy="${Math.round(h * 0.3)}" r="${Math.round(Math.min(w, h) * 0.13)}" fill="${sun}"/>
<path d="M0 ${Math.round(h * 0.72)} L${Math.round(w * 0.28)} ${Math.round(h * 0.5)} L${Math.round(w * 0.5)} ${Math.round(h * 0.68)} L${Math.round(w * 0.74)} ${Math.round(h * 0.44)} L${w} ${Math.round(h * 0.7)} L${w} ${h} L0 ${h} Z" fill="rgba(0,0,0,0.22)"/>
</svg>`;
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

/** The Showcase's two slides. Different aspects on purpose: `object-cover` and
 *  `object-contain` fail in opposite directions, and a slideshow that only ever
 *  holds one shape proves neither. */
const MEDIA: Record<string, ResolvedMedia> = {
	'lib-sunset': {
		url: svgMedia(1200, 800, '#f7b267', '#c1666b', '#fff3d6'),
		mimeType: 'image/svg+xml',
		isVideo: false,
		width: 1200,
		height: 800
	},
	'lib-dusk': {
		url: svgMedia(800, 1200, '#5b6c8f', '#2b3350', '#e8d9b5'),
		mimeType: 'image/svg+xml',
		isVideo: false,
		width: 800,
		height: 1200
	}
};

/** The ids the Showcase fixture is configured with, in slideshow order. */
export const MOCK_MEDIA_IDS = Object.keys(MEDIA);

/** The id the Tree fixture is configured with. */
export const MOCK_TREE_ID = 'lib-tree';

const treeSpec = {
	presetId: 'RedMaple',
	seed: 7,
	lightAngleDeg: 35,
	foliageDensity: 0.6,
	foliageSize: 1,
	growthPerTapYears: 0.25,
	growthCapYears: 6,
	startYears: 1.5
};

/**
 * A minimal baked blob, generated rather than checked in.
 *
 * The real one comes out of the Tree Studio's wasm and is hundreds of KB; the
 * widget only needs a blob that DECODES, because everything this harness is
 * about — the tally strip, the age badge, the settings/fullscreen/log controls,
 * the micro branch that drops them all — is gated on `baked`, not on how many
 * triangles it has. Three stages so growth has somewhere to go.
 *
 * So the "tree" on screen is a tapering sliver, not a maple. That is the fixture
 * being honest about its scope, not a rendering bug: this harness reviews the
 * tile's LAYOUT, and a real baked tree would only make the review slower.
 */
const bakedTreeBlob = (): BakedTree => {
	const stage = (years: number, scale: number) => {
		// One upright quad — a trunk-ish sliver. 8 floats per vertex: pos, normal, uv.
		const v = (x: number, y: number, u: number, t: number) => [x, y, 0, 0, 0, 1, u, t];
		const vertexData = new Float32Array([
			...v(-0.1 * scale, 0, 0, 0),
			...v(0.1 * scale, 0, 1, 0),
			...v(0.1 * scale, scale, 1, 1),
			...v(-0.1 * scale, scale, 0, 1)
		]);
		const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
		return {
			years,
			branches: { vertexData, indices, vertexCount: 4, indexCount: 6 }
		};
	};
	return { spec: treeSpec, stages: [stage(1.5, 1), stage(3, 1.6), stage(6, 2.4)] };
};

/** Memoized: a blob URL per page load, not per widget render (the gallery mounts
 *  nine trees and each would otherwise leak an object URL on every keystroke). */
let treeUrl: string | null = null;
const treeBlobUrl = (): string => {
	if (treeUrl) return treeUrl;
	const buf = encodeBakedTree(bakedTreeBlob());
	treeUrl = URL.createObjectURL(new Blob([buf], { type: 'application/octet-stream' }));
	return treeUrl;
};

const TREES: Record<string, () => ResolvedTree> = {
	[MOCK_TREE_ID]: () => ({ url: treeBlobUrl(), treeSpec, name: 'The kitchen maple' })
};

/** Shared tree state — watered a few times, with a week of tally behind it, so
 *  the tally strip and the age badge have something real to draw. */
const treeStates: Record<string, TreeWidgetState> = {
	[MOCK_TREE_ID]: {
		waters: 6,
		tally: Object.fromEntries(
			Array.from({ length: 9 }, (_, i) => [iso(-i), [3, 2, 4, 1, 0, 2, 3, 2, 1][i]])
		)
	}
};

export interface MockCtxOptions {
	/** 12-hour clock. Defaults to `true` — the longer time strings ("11:30 PM")
	 *  are the ones that break a one-line header, so that is the honest default
	 *  for a harness whose whole job is to find truncation bugs. */
	hour12?: boolean;
	/** Render the viewed day as a past/future day instead of today. */
	isToday?: boolean;
	/** Show plan-consuming widgets in their loading state. */
	planLoading?: boolean;
	/** Drop the plan entirely — the empty-day state every widget must also fit. */
	empty?: boolean;
}

/**
 * Build a mock context. Fresh per call (widgets mutate nothing, but the gallery
 * renders ~100 of them and a shared mutable object would couple them).
 *
 * Actions are no-ops that log, so a reviewer can confirm a control is wired
 * without a backend; the gallery is about layout, not behaviour.
 */
export function mockWidgetCtx(opts: MockCtxOptions = {}): WidgetContext {
	const { hour12 = true, isToday = true, planLoading = false, empty = false } = opts;
	const log =
		(name: string) =>
		(...args: unknown[]) =>
			console.info(`[gallery] ${name}`, ...args);

	const livePlan = empty ? null : plan;
	const liveTodos = empty ? [] : todos;

	return {
		plan: livePlan,
		profile,
		date: TODAY,
		isToday,
		planLoading,
		hour12,
		measuredSleepMin: empty ? null : 428,
		measuredMovementMin: empty ? null : 34,
		todos: {
			items: liveTodos,
			focusCount: empty ? 0 : 2,
			add: log('todos.add'),
			update: log('todos.update'),
			toggle: log('todos.toggle'),
			remove: log('todos.remove'),
			startFocus: log('todos.startFocus')
		},
		projects: empty ? { list: [], steps: {} } : { list: projects, steps },
		config: {},
		// Answer for the fixture's own ids, `null` for anything else — so the gallery
		// reaches the CONFIGURED layout by threading a config in (mockWidgetConfig)
		// and the unconfigured one by threading none, and a stale id still exercises
		// the "that item is gone" branch.
		resolveMedia: (id) => MEDIA[id] ?? null,
		resolveTree: (id) => TREES[id]?.() ?? null,
		resolveTreeState: (id) => treeStates[id] ?? null,
		updateTreeState: (id, patch) => {
			// Actually apply it: a tree that never grows makes the growth chrome (the
			// age badge, "full grown") unreachable in the harness.
			treeStates[id] = { ...(treeStates[id] ?? {}), ...patch };
			log('updateTreeState')(id, patch);
		},
		resolveTracker: (id) => (id === tracker.id ? tracker : null),
		listTrackers: () => [tracker],
		createTracker: async () => tracker,
		updateTracker: async () => log('updateTracker')(),
		deleteTracker: async () => log('deleteTracker')(),
		logTracker: log('logTracker'),
		setTrackerCount: log('setTrackerCount'),
		setTrackerData: log('setTrackerData'),
		getTrackerSeries: () => tracker.data.counts,
		listTrackerSignals: async () => [],
		listSignalRefs: async () => [],
		listTrackerGroups: () => [],
		createTrackerGroup: async () => null,
		updateTrackerGroup: async () => log('updateTrackerGroup')(),
		deleteTrackerGroup: async () => log('deleteTrackerGroup')(),
		getBalanceHistory: async () => [],
		// A DIFFERENT sky from the fixture's home reading, and a slow one: a second
		// place that answered instantly with the same weather would leave both the
		// loading state and the reason for paging at all unreachable in the gallery.
		weatherAt: async (place) => {
			await new Promise((r) => setTimeout(r, 400));
			return WeatherSummary.parse({
				tempC: 31,
				code: 0,
				label: 'Clear',
				isDaylight: true,
				sunrise: '05:58',
				sunset: '18:41',
				place: place.label ?? 'Nearby',
				events: [{ startLocal: '13:00', endLocal: '15:00', kind: 'gusty', label: 'Gusty midday' }]
			});
		},
		searchPlaces: async (q) => [
			{ id: 'mock-1', label: `${q}, Portugal` },
			{ id: 'mock-2', label: `${q} City, Spain` }
		],
		// A fix that always lands, so the gallery reaches the "Current location"
		// page. The DENIED path (this returning null) is the one branch a fixture
		// cannot usefully hold both sides of — flip this to `null` to review it.
		currentPosition: async () => ({ lat: 38.72, lon: -9.14, at: Date.now() }),
		library: {
			list: async () => [],
			uploadMedia: async () => {
				throw new Error('The gallery has no server; uploads are not wired.');
			},
			deleteItem: async () => log('library.deleteItem')(),
			openTreeStudio: log('library.openTreeStudio')
		},
		rhythmNudge: true,
		getRhythms: async () => [],
		focusBlock: log('focusBlock'),
		openProject: log('openProject'),
		requestPlanEvent: log('requestPlanEvent'),
		planActivity: log('planActivity'),
		dismissBlock: log('dismissBlock'),
		refreshPlan: async () => log('refreshPlan')(),
		dayView: livePlan
			? {
					model: (() => {
						try {
							return cycleDonutModel({
								balance: livePlan.balance!,
								quota: livePlan.quota,
								profile,
								measuredSleepMin: 428,
								measuredMovementMin: 34
							});
						} catch {
							return null;
						}
					})(),
					relLabel: isToday ? 'Today' : 'Thursday',
					isToday,
					date: TODAY,
					blocks: livePlan.blocks,
					energyCurve: livePlan.energyCurve,
					wake: '07:00',
					sleep: '23:30',
					sunrise: livePlan.weather?.sunrise,
					sunset: livePlan.weather?.sunset,
					weatherEvents: livePlan.weather?.events ?? [],
					melatonin: { start: '21:30', end: '23:30' },
					groggy: [{ start: '07:00', end: '07:45' }],
					recBedtime: '23:15',
					cutoffs: livePlan.cutoffs,
					recWake: '07:00',
					hour12,
					upNext: {
						uid: 'u-piano',
						title: 'Piano — scales, then the new piece',
						startLabel: hour12 ? '4:00 PM' : '16:00',
						inLabel: 'in 40 min'
					},
					planDraftHref: '/life?tab=pendi',
					standingWake: '07:00',
					conflicts: livePlan.conflicts,
					resolveConflict: log('resolveConflict'),
					offerFreeTime: log('offerFreeTime'),
					addEvent: log('addEvent'),
					editBlock: log('editBlock'),
					moveBlock: log('moveBlock'),
					resizeBlock: log('resizeBlock'),
					removeBlock: log('removeBlock'),
					setWake: async () => log('setWake')(),
					clearWake: async () => log('clearWake')()
				}
			: undefined,
		getReminders: async () => (empty ? [] : reminders),
		getReleases: async () => (empty ? [] : releases),
		getFeedItems: async () => (empty ? [] : feedItems),
		resolveJournal: () => (empty ? null : journal),
		openJournal: log('openJournal'),
		// Null on purpose: no key configured is the path that MUST look right, and
		// it is the one every widget has to render its own warm vocabulary for.
		generateMotivation: async () => null,
		openFeedItem: log('openFeedItem')
	};
}

/**
 * Per-widget placement config the gallery threads in, so a widget that needs one
 * renders its CONTENT layout rather than its picker.
 *
 * `configured` covers the two widgets that have a real unconfigured state worth
 * reviewing — the Showcase and the Tree. Both layouts have to fit the same nine
 * boxes, so the gallery gives them a toggle rather than picking a winner: with
 * it off you are looking at "plant a tree" / "pick some media", with it on at
 * the layout the density work is actually about. The heatmap has no meaningful
 * empty state on the board (its picker IS its unconfigured tile), so it stays
 * configured either way.
 */
export const mockWidgetConfig = (configured = true): Record<string, Record<string, unknown>> => ({
	heatmap: { trackerId: tracker.id, span: 'quarter', view: 'heatmap' },
	...(configured
		? {
				// Two places, so the gallery renders the pager rather than the
				// one-page tile every board has always shown.
				weather: {
					places: [{ source: 'home' }, { source: 'custom', location: { label: 'Porto, Portugal' } }]
				},
				media: {
					libraryItemIds: MOCK_MEDIA_IDS,
					order: 'sequential',
					transition: 'fade',
					intervalMs: 4000,
					fit: 'cover'
				},
				tree: { treeItemId: MOCK_TREE_ID }
			}
		: {})
});

/** The tracker the gallery's heatmap config points at — exported so a harness can
 *  reference it without re-deriving the id. */
export const MOCK_TRACKER_ID = tracker.id;
