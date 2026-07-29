/**
 * Audience pages.
 *
 * These exist for two reasons. The obvious one is search: "day planner for
 * students" and "time management for freelancers" are different queries with
 * different intent, and a single home page competes badly for both. The less
 * obvious one is that the ICP list on the home page is a roster of names with
 * one line each, which is enough for a visitor to recognise themselves and not
 * nearly enough to convince them. Each page here takes one row of that roster
 * and says what the engine actually does about it.
 */

export type Audience = {
	slug: string;
	/** Nav and card label. */
	short: string;
	/** Used in prose: "built for {noun}". */
	noun: string;
	title: string;
	description: string;
	h1: string;
	lede: string;
	/** The shape of the problem, stated without flattery. */
	problems: { title: string; body: string }[];
	/** What the engine does about it. Mechanisms, not adjectives. */
	mechanics: { title: string; body: string }[];
	/** Pointers into the comparison set most relevant to this audience. */
	relatedCompare: string[];
	faq: { q: string; a: string }[];
};

export const AUDIENCES: Audience[] = [
	{
		slug: 'students',
		short: 'Students',
		noun: 'students',
		title: 'Pendi for students: plan around lectures and sleep',
		description:
			'A day planner for students. Lectures are fixed anchors; Pendi places study, practice and rest around them by energy, and protects wind-down when a class runs to 23:00.',
		h1: 'A planner that survives a 21:00 lecture.',
		lede: 'Your timetable is decided by someone else and everything that matters to you has to fit around it. Pendi treats lectures, labs and exams as fixed anchors, then places study, practice, movement and rest into what is left, using predicted alertness rather than whatever hour happens to be blank.',
		problems: [
			{
				title: 'The timetable is not the day',
				body: 'A university timetable states about fifteen hours a week. The other hundred and fifty are yours to organise, which is exactly the part no tool helps with.'
			},
			{
				title: 'Study time is placed by guilt, not by capacity',
				body: 'Work expands to fill the evening because the evening is the only time that feels available. Late study then costs the sleep that consolidates it.'
			},
			{
				title: 'Deadlines arrive in clusters',
				body: 'Three assessments in one fortnight is normal, and the moment you find out whether that fortnight is survivable is usually too late to change anything.'
			}
		],
		mechanics: [
			{
				title: 'Commitments are typed, not assumed',
				body: 'A commitment carries a type (work, school, class, appointment, other), its days, its hours and optionally a location. There is no Monday-to-Friday assumption anywhere in the engine, so a Tuesday and Thursday timetable with a Saturday lab is an ordinary case rather than a workaround.'
			},
			{
				title: 'Reading and revision default to the evening on purpose',
				body: 'Pre-sleep study aids overnight consolidation, so the read and learn categories bias to the evening, while motor and skill practice biases toward the afternoon where consolidation is better. These are category defaults with a research-backed window, and you can override any of them.'
			},
			{
				title: 'A late class moves wind-down instead of deleting it',
				body: 'When a class overlaps the hour before your usual sleep, wind-down relocates to after it, capped at plus three hours, and effective lights-out slides with a note. Consistency of the routine matters more than a rigid clock, so the routine is what survives.'
			},
			{
				title: 'Exam mode pins practice to the real slot time',
				body: 'Practice lands at the exam’s actual slot time, and a reminder asks you to confirm the slot and then re-pins your training to match, so the rehearsal happens at the hour the assessment does.'
			},
			{
				title: 'A dissertation gets a range, not a vibe',
				body: 'Break it into steps with honest sizes and the engine returns P50 and P85 finish dates from a 5,000-iteration Monte Carlo, with all the safety pooled into one visible buffer. The classic finding here is about students specifically: theses predicted at 33.9 days took 55.5.'
			}
		],
		relatedCompare: ['structured', 'notion', 'google-calendar'],
		faq: [
			{
				q: 'Does Pendi work with a timetable that changes every week?',
				a: 'Yes. An irregular stretch is a temporary schedule version with its own date range and a higher priority, which layers over your base schedule and expires by itself. You do not rebuild anything when it ends.'
			},
			{
				q: 'Can it plan around a part-time job as well as classes?',
				a: 'Yes. Both are commitments with their own days and hours, and both act as fixed anchors the rest of the day is placed around.'
			},
			{
				q: 'Is it free for students?',
				a: 'Pendi is free to start for everyone, and the entire scheduling engine is deterministic and runs with no AI configured. There is no separate student tier because the free tier is not crippled.'
			}
		]
	},

	{
		slug: 'freelancers',
		short: 'Freelancers',
		noun: 'freelancers',
		title: 'Pendi for freelancers: bill hours, keep the rest',
		description:
			'A day planner for freelancers. Pendi forecasts the minutes your week actually holds, places client work at your peaks, and says early when a deadline needs more room.',
		h1: 'Every hour is either billable or yours. Both get scheduled.',
		lede: 'Freelancing removes the two things that used to bound a day: someone else deciding when it starts, and someone else deciding when it ends. Pendi puts the bounds back by planning the whole day, then tells you early when the work you have accepted does not fit the time that exists.',
		problems: [
			{
				title: 'Capacity is invisible until it is exceeded',
				body: 'Accepting a project is a decision about minutes, made without knowing how many minutes are left. The answer usually arrives as a bad week rather than as a number.'
			},
			{
				title: 'Work has no closing time',
				body: 'Without a commute or an office, work spreads into the evening, and the hours that were supposed to be the reward for going freelance are the first thing spent.'
			},
			{
				title: 'Estimates are optimistic and clients hear them as promises',
				body: 'A best guess is roughly a 30th to 40th percentile outcome. Quoted as a single date, it is wrong more often than it is right, and the overrun is always yours to absorb.'
			}
		],
		mechanics: [
			{
				title: 'The week states its own capacity',
				body: 'Daily capacity is forecast from the weekly skeleton rather than from ambition: the median weekday’s unclaimed daytime minutes after sleep, commitments, breaks, wind-down and existing goals, floored at one real session and capped at 60 minutes by default. A budget you set yourself always wins outright.'
			},
			{
				title: 'Over-commitment is reported, never silently absorbed',
				body: 'When several projects want the same days, the engine computes the per-weekday shortfall against that forecast and returns it as data with three levers: more minutes per cycle, a later date, or less scope. It deliberately does not rescale, because quietly scaling your declaration would move every finish date without asking.'
			},
			{
				title: 'Quote a percentile, not a hope',
				body: 'Every project reports P50 as the likely finish and P85 as the safe promise, from 5,000 seeded Monte Carlo iterations over three-point estimates. P85 is the number to give a client.'
			},
			{
				title: 'Client work lands at your peak, admin lands in the trough',
				body: 'High-demand work is scored against predicted alertness and penalised when its midpoint falls in the post-lunch dip window. Low-demand work is biased into that dip, where it costs you least.'
			},
			{
				title: 'Switching between clients is charged, not free',
				body: 'When two projects share a day, a 25-minute context-switch buffer sits between them, and a soft cap warns above three projects in flight. Both warn rather than forbid.'
			}
		],
		relatedCompare: ['motion', 'sunsama', 'notion'],
		faq: [
			{
				q: 'Can Pendi track billable hours?',
				a: 'It logs focus sessions against a block or a todo and records what a day actually held, but it is not an invoicing or time-billing product.'
			},
			{
				q: 'What if my working hours change constantly?',
				a: 'That is the normal case, not the exception. Commitments carry their own days and hours, and an unusual stretch is a temporary, dated schedule version that expires by itself.'
			},
			{
				q: 'How does Pendi know how long my work takes?',
				a: 'You give a most-likely estimate. The engine keeps it and builds a spread around it (O = 0.85M, P = 1.5M, or 1.75M if you tell it your time sense runs optimistic), then pools all the resulting safety into one visible project buffer rather than padding each step.'
			}
		]
	},

	{
		slug: 'remote-workers',
		short: 'Remote workers',
		noun: 'remote workers',
		title: 'Pendi for remote workers: give the day edges again',
		description:
			'A day planner for remote workers. No commute means no boundary, so Pendi places meals, movement and wind-down as anchors before work rather than leftovers after it.',
		h1: 'No commute means no edges. Pendi draws them.',
		lede: 'The commute was doing more work than anyone gave it credit for. It started the day, ended it, and forced a gap in between. Remove it and work leaks into both ends. Pendi rebuilds those edges out of anchors the engine places first and defends afterwards.',
		problems: [
			{
				title: 'The day has no start ritual',
				body: 'Waking and working become the same event, which puts your hardest thinking inside the window where sleep inertia is still measurably degrading it.'
			},
			{
				title: 'The day has no end',
				body: 'Nothing physically separates work from the evening, so the boundary has to be a decision you make while tired, every day.'
			},
			{
				title: 'Movement and meals become negotiable',
				body: 'Both are the first things dropped when the calendar gets busy, and neither ever appears on it in the first place.'
			}
		],
		mechanics: [
			{
				title: 'The first 30 minutes are not work time',
				body: 'Sleep inertia is a real performance deficit, so nothing is scheduled into the window from waking to waking plus 30 minutes, and the energy curve mirrors it with a decaying dip. A gentle start fills the next half hour and the morning meal lands an hour after waking, which is inside the window that supports circadian alignment.'
			},
			{
				title: 'Wind-down is a block, not an intention',
				body: 'Forty-five minutes at sleep minus 60, placed as an anchor before goals are considered. When something fixed overlaps it, it moves after that block rather than being dropped.'
			},
			{
				title: 'Dinner has a computed window',
				body: 'The evening meal targets min(max(midday+165, sleep-180), sleep-105), which keeps two to three hours between dinner and bed. A 22:00 dinner against an 18:00 one measurably worsens overnight glucose and fat oxidation.'
			},
			{
				title: 'Exercise is placed where it helps and barred where it hurts',
				body: 'It defaults to a morning slot when one genuinely exists after breakfast, and it is barred from the 90 minutes before sleep. Evening exercise as such does not harm sleep; vigorous exercise ending near bedtime does.'
			},
			{
				title: 'Rest counts as legitimately scheduled time',
				body: 'Eight hours for sleep, eight for commitments, eight for you. The day’s balance is reported as a split of sleep, obligated, planned personal and free minutes, so a day that has quietly become all work is visible as a number.'
			}
		],
		relatedCompare: ['reclaim', 'motion', 'google-calendar'],
		faq: [
			{
				q: 'Does Pendi work with my company calendar?',
				a: 'Alongside it. Pendi publishes your standing schedule as a subscribable .ics feed that any calendar can display. It does not read your work calendar today, so meetings are entered as commitments.'
			},
			{
				q: 'Will it nag me to stop working?',
				a: 'No. There are no streaks, no guilt and no manufactured urgency anywhere in the product, by rule. Wind-down is a block on the timeline, and a skipped block becomes a quiet note.'
			},
			{
				q: 'What if I work across time zones?',
				a: 'The schedule is stored as recurring local-time blocks with per-day overrides, so a changed week is a temporary dated version rather than a rebuild.'
			}
		]
	},

	{
		slug: 'founders',
		short: 'Builders & founders',
		noun: 'builders and solo founders',
		title: 'Pendi for solo founders: protect the deep work',
		description:
			'A day planner for solo founders. Pendi places deep work at your peaks, caps demanding blocks at three a day, and reports finishes as a P50/P85 range, not a date you will miss.',
		h1: 'The thing you care about keeps losing to the thing that pays.',
		lede: 'Building alone means every hour is contested and nobody arbitrates. Pendi arbitrates with arithmetic: how many demanding blocks a day can actually hold, when they should sit, and what the deadline you accepted is really worth.',
		problems: [
			{
				title: 'Deep work loses to whatever is urgent',
				body: 'Urgent work is self-activating and important work is not, so without a placement rule the important work simply never gets a slot.'
			},
			{
				title: 'Four hours of focus is a ceiling, not a target',
				body: 'Planning six focused hours into a day guarantees the last two are theatre, and the fatigue is carried into tomorrow.'
			},
			{
				title: 'Every timeline is a single optimistic date',
				body: 'One date has no confidence attached, so a slip cannot be distinguished from a plan that was never achievable.'
			}
		],
		mechanics: [
			{
				title: 'Demanding blocks are capped at three',
				body: 'The day’s event budget is waking minutes divided by 140, clamped to between 5 and 9 events, with demanding focus blocks capped at 3 and a 30-minute floor on what counts as a block at all. Below that it is a context switch, not a block. The budget is advisory guidance, never a hard limit on what you are allowed to want.'
			},
			{
				title: 'Deep work is placed against the curve',
				body: 'High-demand work is scored on predicted alertness, with an explicit penalty for a midpoint falling in the post-lunch dip window and a chronotype phase derived from your own mid-sleep point rather than a template morning.'
			},
			{
				title: 'The finish date is a range with a named confidence',
				body: '5,000 seeded Monte Carlo iterations over triangular distributions per remaining step, returning P50 as likely and P85 as a safe promise. The seed is derived from the project id and step signature, so the number does not wobble between page loads.'
			},
			{
				title: 'All the safety sits in one visible buffer',
				body: 'PB = clamp(sqrt(sum of per-step safety squared) + 0.15 x chain, 0.25 x chain, 0.50 x chain). Per-step padding gets eaten by Student Syndrome and Parkinson’s Law, so no step ever carries hidden slack in its due date.'
			},
			{
				title: 'Work in progress is priced',
				body: 'A soft cap warns above three projects in flight, and a 25-minute context-switch buffer is charged whenever two projects share a day. Both warn; neither forbids.'
			}
		],
		relatedCompare: ['motion', 'sunsama', 'notion'],
		faq: [
			{
				q: 'Is this a project management tool?',
				a: 'For one person, yes: steps with dependencies, three-point effort, a pooled buffer, a fever chart and a forecast finish range. For a team, no. There is no permissions model, no admin console and no capacity planning across people.'
			},
			{
				q: 'Can I share a project with a co-founder?',
				a: 'Group projects split steps across friends by available time and skill, and the shared finish date recomputes as work lands. Friends never see what you are doing outside the shared project.'
			},
			{
				q: 'Does it need AI to be useful?',
				a: 'No. Placement, buffers, capacity, the energy curve and the forecast are all deterministic and run with zero AI keys configured. The AI layer converts plain language into the same forms you can fill by hand, and shows every edit before it lands.'
			}
		]
	},

	{
		slug: 'small-business-owners',
		short: 'Small-business owners',
		noun: 'small-business owners',
		title: 'Pendi for small-business owners: a day that includes lunch',
		description:
			'A day planner for small-business owners wearing every hat. Pendi places work against your energy, keeps meals real, and reports early when the week cannot hold your promises.',
		h1: 'You are the founder, the ops, and the person who forgot to eat lunch.',
		lede: 'When every role is yours, the day fills with whatever shouted loudest and the things with no voice, food, movement, an end to the day, quietly lose. Pendi places those first as anchors, then fits the work around them and tells you when the work does not fit.',
		problems: [
			{
				title: 'Every hat is urgent and none of them is scheduled',
				body: 'Reactive work has an obvious trigger and planned work does not, so the reactive work wins by default and the planned work is what slips.'
			},
			{
				title: 'The day has no floor',
				body: 'Meals, movement and finishing are the cheapest things to sacrifice in any single moment and the most expensive to sacrifice repeatedly.'
			},
			{
				title: 'Commitments are accepted without knowing capacity',
				body: 'Saying yes is a decision about minutes made without a count of them.'
			}
		],
		mechanics: [
			{
				title: 'Breaks are yours to define, and they are anchors',
				body: 'Each break is a meal, a drink or a pause. A pinned break is placed exactly where you pinned it; a blank one is placed from its anchor (morning, midday, evening) and nudged clear in 15-minute steps if a neighbour already holds the slot. They are laid before goals are considered.'
			},
			{
				title: 'The midday slot exists even when you skip lunch',
				body: 'The post-lunch dip is circadian rather than caused by eating, so the midday slot is computed regardless. It anchors the afternoon’s shape and the dip penalty on demanding work.'
			},
			{
				title: 'Overflow is honest',
				body: 'A goal that fits fewer days drops to a lower cadence, and one that fits no slot at all is left unplaced and surfaced as "your week is full". Nothing is ever silently overlapped.'
			},
			{
				title: 'The day reports its own balance',
				body: 'Every resolved day returns a split of sleep, obligated, planned personal and free minutes, plus notes on anything that moved. A week that has quietly become all work is a number rather than a feeling.'
			},
			{
				title: 'Reality check-ins re-predict the rest of the day',
				body: 'Marking a block done or skipped feeds back into the curve, so the afternoon is predicted from what actually happened rather than from what was planned this morning.'
			}
		],
		relatedCompare: ['reclaim', 'google-calendar', 'apple-calendar-and-notes'],
		faq: [
			{
				q: 'Can I plan around shop or business opening hours?',
				a: 'Yes. Opening hours are a commitment with its own days, hours and location, and it acts as a fixed anchor. There is no assumption anywhere that your week runs Monday to Friday.'
			},
			{
				q: 'Does it handle staff or team scheduling?',
				a: 'No. Pendi plans one person’s day. Sharing is limited to opt-in free/busy with friends and splitting steps on a shared project.'
			},
			{
				q: 'What happens on a day that completely falls apart?',
				a: 'The day re-resolves rather than staying wrong. Displaced blocks relocate within three hours where their pre-sleep bar allows, meals shift within 90 minutes and shorten if cramped, and whatever genuinely could not fit is reported with a note instead of vanishing.'
			}
		]
	}
];

export const AUDIENCE_BY_SLUG = new Map(AUDIENCES.map((a) => [a.slug, a]));
