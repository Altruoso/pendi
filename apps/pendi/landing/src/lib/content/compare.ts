/**
 * Comparison content.
 *
 * Ground rules, because a comparison page that overstates is worth less than no
 * comparison page at all:
 *
 * 1. Every claim about another product describes something publicly documented
 *    on that product's own site, checked on COMPARISON_CHECKED. Where a product
 *    simply does not describe a capability, the cell says so in those words
 *    ("not described", "not published") rather than asserting absence.
 * 2. Prices move and vary by region and store, so cells carry list price only
 *    where the vendor publishes one plainly, and every page repeats the date.
 * 3. Each page states what the other product does better. This is not modesty:
 *    a page that claims to win every row reads as marketing and converts worse
 *    than one that concedes the rows it loses.
 * 4. Pendi cells cite the actual mechanism from docs/ENERGY_MODEL.md,
 *    docs/PROJECTS.md and docs/ATTENTION_STYLE.md. If a number appears here it
 *    appears in the engine.
 */

export type Row = {
	capability: string;
	/** What Pendi does. Keep it mechanical. */
	pendi: string;
	/** What the other product does, in its own published terms. */
	rival: string;
	/** Whether this row is a genuine Pendi advantage, a tie, or theirs. */
	edge: 'pendi' | 'even' | 'rival';
};

export type Rival = {
	slug: string;
	/** Product name as they write it. */
	name: string;
	/** Nav and index-card label. */
	short: string;
	/** One line on what the product is, neutral. */
	what: string;
	title: string;
	description: string;
	/** Opening paragraph. Fair, specific, no strawman. */
	fair: string;
	rows: Row[];
	/** The worked example: the inference Pendi runs that this product does not. */
	inference: {
		title: string;
		/** The situation, in one line. */
		given: string;
		/** Ordered steps, each with the actual computation. */
		steps: { label: string; detail: string }[];
		/** What lands on the timeline. */
		result: string;
		/** Why the other product cannot reach the same answer. */
		gap: string;
	};
	/** Rows they win. Written plainly. */
	betterThere: string[];
	faq: { q: string; a: string }[];
};

export const RIVALS: Rival[] = [
	{
		slug: 'tiimo',
		name: 'Tiimo',
		short: 'Tiimo',
		what: 'A visual day planner built for neurodivergent users, on iOS, Android, Mac and web.',
		title: 'Pendi vs Tiimo: visual planning or computed placement',
		description:
			'Tiimo renders the day you enter. Pendi computes where each block goes from a circadian energy curve and per-task activation cost. Table, math, and what Tiimo does better.',
		fair: 'Tiimo is a well-made visual planner with a clear point of view: neurodivergent users need to see time, not read it. The visual timeline, widgets, Live Activities and focus timer are polished, and the app is available on iOS, iPad, Apple Watch, Android, Mac and the web. Nothing below argues it is a bad product. The difference is what happens after you enter a task: Tiimo shows you the schedule you built, and Pendi computes the schedule from a model of your day.',
		rows: [
			{
				capability: 'Deciding what time a task goes at',
				pendi:
					'Computed. Each goal scans 15-minute-aligned starts and is scored by window match (weighted 3x), energy-bias fit, distance from the window centre, an adjacency bonus, and a penalty for high-demand work whose midpoint falls in [lunch+30, lunch+150].',
				rival: 'You set the time. The app renders it visually and reminds you.',
				edge: 'pendi'
			},
			{
				capability: 'Model of alertness across the day',
				pendi:
					'Two-process model. Homeostatic pressure S with tau_r 18.2h against circadian drive C with a 12-hour second harmonic, phase set from your mid-sleep point. Sampled every 30 minutes.',
				rival: 'No chronobiological model is published.',
				edge: 'pendi'
			},
			{
				capability: 'Support for hard-to-start tasks',
				pendi:
					'Activation cost (0.85 - 0.7 x engagement) x (1 - 0.6 x deadline urgency) decides which blocks get a tiny first step and an if-then plan, plus an ease-in phase inside the block.',
				rival: 'Step-by-step task breakdown, including an AI-assisted breakdown.',
				edge: 'pendi'
			},
			{
				capability: 'Streaks and consistency rewards',
				pendi:
					'None, by product rule. A missed block becomes a quiet note and the day re-resolves.',
				rival: 'Streaks with rewards are a named feature.',
				edge: 'pendi'
			},
			{
				capability: 'Sleep, meals and wind-down as first-class blocks',
				pendi:
					'Anchors laid before anything else: a 30-minute sleep-inertia buffer after waking, each break you keep, and wind-down at sleep minus 60 for 45 minutes.',
				rival: 'Enter them as activities like any other.',
				edge: 'pendi'
			},
			{
				capability: 'Multi-step projects with a deadline',
				pendi:
					'PERT three-point effort, one pooled CCPM buffer, and a P50/P85 finish range from a 5,000-iteration seeded Monte Carlo.',
				rival: 'Not described as a capability.',
				edge: 'pendi'
			},
			{
				capability: 'Visual-first design for time blindness',
				pendi: 'Timeline with energy shading, kind colours and a focus timer.',
				rival: 'The core of the product, with widgets, Live Activities and an Apple Watch app.',
				edge: 'rival'
			},
			{
				capability: 'Apple Watch app',
				pendi: 'Not shipped.',
				rival: 'Shipped.',
				edge: 'rival'
			},
			{
				capability: 'Mood tracking and reflection',
				pendi: 'Check-ins mark blocks done or skipped and re-predict the rest of the day.',
				rival: 'A named wellbeing feature with mood tracking and reflection.',
				edge: 'even'
			},
			{
				capability: 'Free tier',
				pendi: 'Free to start, and the scheduling engine runs with no AI keys configured.',
				rival: 'Free version on the iOS and Android apps; the web planner is paid.',
				edge: 'even'
			}
		],
		inference: {
			title: 'Why the piano block gets a first step and the gaming block does not',
			given:
				'Two blocks the same length on the same evening: 45 minutes of piano practice you have been avoiding for a week, and 45 minutes of a game you are mid-way through.',
			steps: [
				{
					label: 'Score engagement per task, not per category',
					detail:
						'Base 0.4. The game is a tracked release and a featured interest, so +0.35, and it carries a leisure character you gave it, so +0.3. Piano is a practice with no explicit appeal set and no tracked release, so it stays near the floor. Hyperfocus latches onto what interests this person, never onto a task type, so the category "hobby" is not what decides this.'
				},
				{
					label: 'Derive activation cost from engagement and urgency',
					detail:
						'activation = (0.85 - 0.7 x engagement) x (1 - 0.6 x deadlineUrgency). High engagement drives the first term down; a near deadline drives the second down. Piano scores high activation cost, the game scores low.'
				},
				{
					label: 'Spend the scaffolding where the cost is',
					detail:
						'Piano gets a tiny first step and an if-then plan attached to the block, plus an ease-in phase so starting is part of the plan rather than a thing you do before the plan begins. The game gets none, because a block you want to start does not need help starting.'
				},
				{
					label: 'Spend the landing room where the stickiness is',
					detail:
						'Engagement at or above 0.65 marks a block hyperfocus-prone, so the game gets a transition buffer after it and a wrap-up phase with a ready-to-resume note. Piano does not, because leaving it was never the problem.'
				}
			],
			result:
				'Two same-length blocks come out shaped differently: one with an entry ramp, one with an exit ramp. Neither required you to label yourself, and neither required a diagnosis.',
			gap: 'A planner that treats a task as a coloured rectangle has one lever for both blocks, usually a reminder. It cannot tell that starting is expensive for one and stopping is expensive for the other, because it never scored the task.'
		},
		betterThere: [
			'The visual language is stronger. Tiimo has spent years on making time legible at a glance, and the widgets and Live Activities put that in front of you without opening the app.',
			'It runs on Apple Watch. Pendi does not.',
			'Tiimo is shipping on every major platform today. Pendi web is live, iOS is in open testing on TestFlight, and Android testing is handed out through the Discord.',
			'If streaks genuinely motivate you, Pendi will never offer them. That is a deliberate product rule, not a gap we intend to close.'
		],
		faq: [
			{
				q: 'Is Pendi built for ADHD or autism like Tiimo is?',
				a: 'Pendi models attention without labelling you. Six opt-in dials describe how you work: activation, disengagement, recharge, load shape, time sense and focus window. They change the engine, not a diagnosis field, and the app never assigns you a category. The mechanisms they drive are drawn from published work on task initiation, hyperfocus and if-then planning, cited on the home page.'
			},
			{
				q: 'Does Pendi have a visual timeline like Tiimo?',
				a: 'Yes. The day renders as a timeline with energy shading behind it, colour by kind of time, and a focus timer that starts from any block. The difference is that the blocks arrive already placed rather than waiting for you to place them.'
			},
			{
				q: 'Can I move to Pendi and keep my schedule?',
				a: 'Pendi publishes your standing schedule as a subscribable .ics feed, and reads the commitments you enter. There is no direct Tiimo import today.'
			}
		]
	},

	{
		slug: 'motion',
		name: 'Motion',
		short: 'Motion',
		what: 'An AI work-management tool that auto-schedules tasks and projects onto a work calendar.',
		title: 'Pendi vs Motion: the whole day, and honest dates',
		description:
			'Motion auto-schedules work against deadlines. Pendi plans the whole day and reports finishes as a P50/P85 range from a Monte Carlo. Table, math, and what Motion does better.',
		fair: 'Motion is a serious piece of work software. It takes tasks with deadlines and durations and lays them onto a calendar automatically, it handles projects and team capacity, and it does that at a scale Pendi does not attempt. If your problem is that forty work tasks need to fit into a working week alongside meetings, Motion is aimed squarely at you. Two structural differences matter: Motion optimises the working day and Pendi plans all of it, and Motion commits to a date where Pendi reports a range.',
		rows: [
			{
				capability: 'Scope of the plan',
				pendi:
					'The whole 24 hours. Sleep, the sleep-inertia buffer, every break you keep, movement, wind-down and leisure are placed blocks with their own rules.',
				rival: 'The working day, and the tasks and meetings in it.',
				edge: 'pendi'
			},
			{
				capability: 'Why a task lands at 10:00 rather than 15:00',
				pendi:
					'Predicted alertness at that minute from the two-process curve, plus an explicit penalty for high-demand work in [lunch+30, lunch+150], plus your chronotype phase derived from mid-sleep point.',
				rival: 'Deadline, priority, duration and calendar availability.',
				edge: 'pendi'
			},
			{
				capability: 'Project finish date',
				pendi:
					'A range. 5,000-iteration seeded Monte Carlo sampling a triangular distribution per remaining step, reported as P50 (likely) and P85 (a safe promise).',
				rival: 'Auto-scheduled dates derived from task durations and deadlines.',
				edge: 'pendi'
			},
			{
				capability: 'Handling of estimation error',
				pendi:
					'Per-step safety is pooled into one visible CCPM buffer, PB = clamp(sqrt(sum of SM squared) + 0.15 x CC, 0.25 x CC, 0.50 x CC). Per-step due dates never carry embedded slack.',
				rival: 'Not published as a named mechanism.',
				edge: 'pendi'
			},
			{
				capability: 'Team capacity planning',
				pendi:
					'Group projects split steps across friends by time and skill, and the shared finish date recomputes. Not a team management product.',
				rival:
					'Team Capacity Planning, dashboards, timeline and Gantt charts, time tracking, permissions.',
				edge: 'rival'
			},
			{
				capability: 'Work tool integrations',
				pendi: 'Subscribable .ics out. No task-tool integrations today.',
				rival: 'A broad integration set, docs, wiki and notes in the same product.',
				edge: 'rival'
			},
			{
				capability: 'Cost to start',
				pendi: 'Free to start. The deterministic engine needs no AI keys and no subscription.',
				rival:
					'List price starts at 19 USD per seat per month on the Pro AI plan, or about 12.73 USD per seat per month billed annually.',
				edge: 'pendi'
			},
			{
				capability: 'Works with no AI configured',
				pendi:
					'Yes. Placement, buffers, capacity and the energy curve are deterministic. AI rewrites copy and converts plain language into the same forms you can fill by hand.',
				rival: 'The product is built around its AI tiers and sells metered credits.',
				edge: 'pendi'
			},
			{
				capability: 'Rest treated as legitimate',
				pendi:
					'Vigorous exercise is barred from the 90 minutes before sleep. Dinner targets sleep minus 180 to sleep minus 105. Wind-down survives a late class by moving after it rather than being dropped.',
				rival: 'Not a stated goal of the product.',
				edge: 'pendi'
			}
		],
		inference: {
			title: 'Why the thesis finishes "between the 14th and the 27th" rather than "on the 19th"',
			given:
				'Eleven remaining steps, your own estimates on each, a target date three weeks out, and about an hour a day of genuinely free time.',
			steps: [
				{
					label: 'Treat your estimate as the aggressive figure, not the truth',
					detail:
						'A best guess lands near the 30th to 40th percentile of actual outcomes. In the classic study, students predicted 33.9 days for a thesis and took 55.5. So the estimate M is kept and never silently inflated, because estimates stay rank-valid even when they are low.'
				},
				{
					label: 'Synthesize a spread rather than a point',
					detail:
						'With only M given, the engine builds O = 0.85M and P = 1.5M, skewed upward because elicitation error runs asymmetric. If you set time sense to optimistic, P widens to 1.75M. A step you marked as dreaded widens its synthesized pessimistic leg by 1.25, because avoidance and re-approach are real schedule risk. Then te = (O + 4M + P) / 6 and sigma = (P - O) / 6.'
				},
				{
					label: 'Pool the safety in one place',
					detail:
						'Padding attached to individual steps gets eaten by Student Syndrome and Parkinson’s Law, so all of it aggregates into one project buffer instead: PB = clamp(sqrt(sum of SM squared) + 0.15 x CC, 0.25 x CC, 0.50 x CC), where CC is the remaining chain length. The 0.25 x CC floor exists because the classic root-square-error method undersizes chains shorter than ten steps, which is exactly personal-project scale.'
				},
				{
					label: 'Find out how much time actually exists',
					detail:
						'Daily capacity is forecast from the weekly skeleton, not from an ambition: the median weekday’s unclaimed daytime minutes, floored at one real session and capped at 60 minutes. Median, so one wide Saturday cannot speak for the week.'
				},
				{
					label: 'Simulate, then report two percentiles',
					detail:
						'5,000 iterations. Each samples a triangular distribution over (O, M, P) per step by inverse CDF, then runs the same serial capacity fill. The PRNG is mulberry32 seeded from an FNV-1a hash of the project id and step signature, so the same inputs give byte-identical percentiles and the number does not wobble between page loads. Output: P50 and P85.'
				}
			],
			result:
				'A finish range with a named confidence, plus a fever chart comparing buffer consumed against chain complete. Burning buffer no faster than you complete the chain reads as on track. When it does go red it offers three levers: more minutes per cycle, a later date, or less scope.',
			gap: 'A scheduler that places tasks against deadlines produces a date. A date has no confidence attached, so a slip is indistinguishable from a plan that was never achievable, and there is nothing to spend when a step runs long except the next step’s slot.'
		},
		betterThere: [
			'Motion is a team product and Pendi is not. Capacity planning across people, permissions, dashboards and central billing are real features Pendi has no answer to.',
			'The integration surface is much wider. Motion sits on top of the tools a work week already runs on.',
			'Motion is mature and Pendi is in early access. If you need this working across a company on Monday, that matters more than any row above.'
		],
		faq: [
			{
				q: 'Is Pendi a Motion alternative for teams?',
				a: 'No. Pendi plans one person’s day, with opt-in free/busy sharing and group project splitting between friends. It has no team capacity planning, permissions model or admin console. If you are buying seats for a company, Motion and Pendi are not competing for the same purchase.'
			},
			{
				q: 'Does Pendi auto-schedule tasks like Motion does?',
				a: 'Yes, with a different objective. Motion optimises for deadlines and availability. Pendi optimises for predicted alertness, category-appropriate time of day and the anchors that protect the rest of your life, then reports honestly when the week is full instead of silently overlapping blocks.'
			},
			{
				q: 'Why report a range instead of a date?',
				a: 'Because the calculated chain sum is biased optimistic at merge points, with network errors of 10 to 30 percent of the range. Reporting P50 and P85 is what the estimation literature and public-sector cost guidance both do. P85 is the figure to promise; P50 is the figure to expect.'
			}
		]
	},

	{
		slug: 'sunsama',
		name: 'Sunsama',
		short: 'Sunsama',
		what: 'A daily planning ritual that pulls tasks from your other tools into a calendar day.',
		title: 'Pendi vs Sunsama: plan by ritual or by energy model',
		description:
			'Sunsama guides you through planning the day by hand. Pendi computes the placement and re-resolves when reality changes. Table, math, and what Sunsama does better.',
		fair: 'Sunsama is the best expression of a specific idea: that planning your day deliberately, once, every morning, is itself the intervention. It pulls work from more than twenty tools into one place, asks you to commit to a realistic amount, and gets out of the way. That ritual works, and Sunsama also prices and communicates with unusual honesty. The difference is where the intelligence sits. In Sunsama the human decides what goes where, and the tool makes that decision easy. In Pendi the engine proposes the placement and the human edits it.',
		rows: [
			{
				capability: 'Who decides what time a task goes at',
				pendi:
					'The engine proposes, scored by predicted energy, category window, adjacency and post-lunch-dip penalty. You drag anything you disagree with, and the override wins permanently.',
				rival: 'You do, during the daily planning ritual.',
				edge: 'pendi'
			},
			{
				capability: 'What happens when 10:00 runs long',
				pendi:
					'The day re-resolves. Displaced blocks relocate to the nearest free slot within 3 hours that still respects their pre-sleep bar, meals shift within 90 minutes and shorten to 20 minutes if cramped, and anything that cannot move sits the day out with a note.',
				rival: 'You re-plan, which is the intended interaction.',
				edge: 'pendi'
			},
			{
				capability: 'Model of alertness',
				pendi:
					'Two-process circadian model, sampled every 30 minutes, re-predicted from check-ins.',
				rival: 'Not published.',
				edge: 'pendi'
			},
			{
				capability: 'Non-work time',
				pendi:
					'Planned with the same rigour as work. Meal anchors from published timing research, a 30-minute sleep-inertia buffer, wind-down at sleep minus 60, exercise barred from the 90 minutes before sleep.',
				rival: 'You can schedule anything, but the product is aimed at the work day.',
				edge: 'pendi'
			},
			{
				capability: 'Pulling work from other tools',
				pendi: 'None today. Todos, projects and commitments are entered in Pendi.',
				rival: 'More than 20 integrations including Asana, Jira, Notion, Slack, Gmail and Outlook.',
				edge: 'rival'
			},
			{
				capability: 'Guided daily and weekly review',
				pendi:
					'A quiet post-edit review that offers a re-tune rather than forcing one, plus per-block check-ins.',
				rival: 'The daily planning ritual is the core of the product and is well designed.',
				edge: 'rival'
			},
			{
				capability: 'Cost to start',
				pendi: 'Free to start, no card, no trial clock.',
				rival:
					'14-day free trial with no card, then list price 25 USD per month, or 20 USD per month billed yearly. No free tier.',
				edge: 'pendi'
			},
			{
				capability: 'Show, game and reading backlogs on the timeline',
				pendi:
					'Tracked releases land on the day they drop, and a backlog is sized in real minutes so a catch-up block is honest.',
				rival: 'Not a capability.',
				edge: 'pendi'
			}
		],
		inference: {
			title: 'Why deep work lands at 09:40 and admin lands at 14:30, without you deciding either',
			given:
				'You wake at 07:10 and sleep at 23:30. Today holds one 90-minute deep-work block and 40 minutes of admin.',
			steps: [
				{
					label: 'Locate your circadian phase from your own sleep, not a template',
					detail:
						'Mid-sleep point is the midpoint of wake and sleep. Yours sits at about 03:20, which sets the phase term in C(t) = A1 x sin(w(t - phase)) + A2 x sin(2w(t - phase) + psi). An earlier mid-sleep advances the phase and every peak with it; a later one delays it. Nobody is assumed to be a 9-to-5 morning person.'
				},
				{
					label: 'Subtract sleep pressure',
					detail:
						'S rises while you are awake toward 1 with tau_r of 18.2 hours. Alertness is A(t) = C(t) - S(t), normalised across the waking window. Because S is near its floor after a good night and C is climbing, the curve peaks mid-to-late morning.'
				},
				{
					label: 'Cut the first 30 minutes out of the usable day',
					detail:
						'Sleep inertia is a measurable performance deficit, so nothing is scheduled into [wake, wake+30] and the curve mirrors it: E’(t) = E(t) x (1 - D x exp(-(t - wake)/tau)) with D 0.35 and tau 18 minutes. A short night deepens it to D 0.55 and tau 30. The gentle start fills [wake+30, wake+60], the morning meal lands at wake+60.'
				},
				{
					label: 'Price the afternoon trough explicitly',
					detail:
						'The 12-hour second harmonic A2 produces the post-lunch dip, and it is endogenous rather than caused by eating, which is why the slot is computed even on days you skip lunch. Placement adds a penalty for any high-demand block whose midpoint falls in [lunch+30, lunch+150].'
				},
				{
					label: 'Score the candidate slots',
					detail:
						'Every 15-minute-aligned start that fits duration plus a 10-minute transition gap is scored: window match x3, energy-bias fit, closeness to the window centre, adjacency bonus for abutting an existing block rather than stranding a sliver, minus the dip penalty. Most-constrained blocks are placed first, and each placement marks its lane busy so nothing double-books.'
				}
			],
			result:
				'Deep work takes the post-breakfast climb at 09:40. Admin, which is low-demand, takes the dip at 14:30 where it costs you least. You did not rank anything, and if you disagree you drag the block and the override wins from then on.',
			gap: 'A ritual can only be as good as the intuition you bring to it at 08:00. It has no representation of your phase, your sleep pressure, or the trough, so the two blocks are equally plausible in either slot and the choice falls to you every single morning.'
		},
		betterThere: [
			'Integrations. Sunsama meets your work where it already lives, and Pendi does not yet.',
			'The ritual itself is genuinely good design, and for some people the deliberate act of planning is the point rather than a chore to automate away.',
			'Sunsama is mature, stable and staffed. Pendi is in early access.'
		],
		faq: [
			{
				q: 'Does Pendi have a daily planning ritual?',
				a: 'Not as a guided flow. The day arrives already planned and you adjust it. Check-ins at the end of a block mark it done or skipped, which re-predicts the remainder of the curve from what actually happened rather than from what you intended.'
			},
			{
				q: 'Can Pendi pull tasks from Jira, Asana or Notion?',
				a: 'Not today. Pendi publishes a subscribable .ics feed of your standing schedule so it plays nicely with other calendars, but it does not read from task tools yet.'
			},
			{
				q: 'Is Pendi free?',
				a: 'Free to start, with no trial clock. The whole scheduling engine is deterministic and runs with no AI keys configured. The optional paid layer adds the AI chat that makes real edits, one-tap suggestions and a post-edit review.'
			}
		]
	},

	{
		slug: 'reclaim',
		name: 'Reclaim.ai',
		short: 'Reclaim',
		what: 'A scheduling automation layer that defends time on Google Calendar or Outlook.',
		title: 'Pendi vs Reclaim.ai: defend slots or plan the day',
		description:
			'Reclaim defends slots on your work calendar. Pendi plans the full 24 hours from a circadian model and needs no Google or Outlook account. Table, math, and where Reclaim wins.',
		fair: 'Reclaim solves a real and specific problem: on a calendar other people can write to, the time you meant to spend on focused work quietly disappears. Habits, Focus Time, Buffer Time and Smart Meetings are a good answer to that, and the free Lite tier is genuinely usable. Two structural facts frame everything below. Reclaim is a layer on top of Google Calendar or Outlook and requires one of them, and it is concerned with the working day rather than the whole one.',
		rows: [
			{
				capability: 'Requires an external calendar account',
				pendi:
					'No. Pendi holds the schedule itself as a recurring model and publishes .ics out for anything else you use.',
				rival: 'Yes. Google Calendar or Outlook Calendar.',
				edge: 'pendi'
			},
			{
				capability: 'Scope',
				pendi:
					'All 24 hours, including sleep, the wake buffer, meals, movement, wind-down and leisure.',
				rival: 'The work calendar and the habits you ask it to defend.',
				edge: 'pendi'
			},
			{
				capability: 'How a slot is chosen',
				pendi:
					'Predicted alertness from the two-process model at that minute, category window from published timing research, adjacency, and an explicit post-lunch-dip penalty for demanding work.',
				rival: 'Availability inside the hours and windows you configure, with priority ordering.',
				edge: 'pendi'
			},
			{
				capability: 'Uses your actual sleep',
				pendi:
					'Optionally. Device sleep, resting HR and HRV reduce to a compact snapshot that calibrates the curve. Sleep debt is a decayed sum, debt = sum of max(0, need - slept) x 0.5^(nights ago / 5), capped at 14 nights.',
				rival: 'Not described.',
				edge: 'pendi'
			},
			{
				capability: 'Protecting time from other people',
				pendi:
					'Free/busy sharing is opt-in per friend for a window you choose. Not aimed at a workplace calendar full of meeting invites.',
				rival:
					'The core competence. Smart Meetings, Buffer Time, scheduling links, team out-of-office.',
				edge: 'rival'
			},
			{
				capability: 'Task tool integrations',
				pendi: 'None today.',
				rival: 'Todoist, Asana, ClickUp, Jira and Linear on paid tiers.',
				edge: 'rival'
			},
			{
				capability: 'Free tier',
				pendi: 'Free to start; the deterministic engine is fully available.',
				rival: 'Lite is free for one user with 5 AI agents, 1 scheduling link and 1 calendar sync.',
				edge: 'even'
			},
			{
				capability: 'Explains why a block is where it is',
				pendi:
					'Every placement rule traces to a cited paper, and conflict notes state what moved and why in plain language.',
				rival: 'Not published as citations.',
				edge: 'pendi'
			}
		],
		inference: {
			title: 'Why a 21:00 to 23:00 class does not delete your wind-down',
			given:
				'Your profile says sleep at 23:30, so wind-down normally sits at 22:30 for 45 minutes. Tonight a class runs 21:00 to 23:00.',
			steps: [
				{
					label: 'Establish what is fixed today',
					detail:
						'Commitments, one-off adds and anything you moved or resized yourself are fixed for that date. User choices always beat engine anchors, so the class is immovable and everything else repairs around it.'
				},
				{
					label: 'Detect the collision with the melatonin window',
					detail:
						'The class overlaps [sleep-60, sleep]. That window is not decoration: melatonin onset sits about two hours before habitual sleep, and over [sleep-120, sleep] the curve is multiplied down by a smoothstep from 1 to 0.55, so the model already knows alertness is falling through the class.'
				},
				{
					label: 'Move the routine rather than dropping it',
					detail:
						'Wind-down relocates to after the latest overlapping block, capped at plus three hours, and effective lights-out slides with it. The evidence favours a consistent pre-sleep routine over a rigid clock time, so the routine is what survives and the bedtime is what flexes.'
				},
				{
					label: 'Repair everything downstream of the move',
					detail:
						'Dinner recomputes against its own rule, min(max(midday+165, sleep-180), sleep-105), because a late dinner measurably worsens overnight glucose and fat oxidation. Any vigorous exercise still sitting inside the 90 minutes before the new lights-out is barred and relocated. Displaced goals take the nearest free slot within 3 hours that respects their pre-sleep bar, or sit the day out with a note.'
				},
				{
					label: 'Carry the change into tomorrow morning',
					detail:
						'A later lights-out means less sleep, which raises the debt term and deepens tomorrow’s post-wake dip toward D 0.55 and tau 30 minutes. If debt index passes 0.5 and no nap is logged, a 20-minute power nap is offered in the lowest-energy free gap inside [wake+4h, 15:00] that is also at least six hours before bed.'
				}
			],
			result:
				'The timeline shows the class, wind-down moved after it, an honest note reading roughly "night class runs till 23:00, wind down after it, lights out about 23:45", a dinner that moved earlier, and a quieter morning tomorrow.',
			gap: 'A tool that defends slots on a work calendar has no wind-down to protect, no dinner rule to recompute and no model of tomorrow’s alertness. The class is simply a busy block, and everything it displaced is now your problem.'
		},
		betterThere: [
			'If your calendar is a shared work calendar that other people book into, Reclaim is solving your actual problem and Pendi is not.',
			'Smart Meetings, buffer time around meetings and scheduling links have no Pendi equivalent.',
			'Reclaim integrates with the task trackers work actually runs on.'
		],
		faq: [
			{
				q: 'Does Pendi need Google Calendar?',
				a: 'No. Pendi stores your schedule as a recurring model with per-day overrides, the same master-plus-override structure iCalendar and CalDAV use, and publishes it as a subscribable .ics feed so any calendar app can read it. Nothing is required on the way in.'
			},
			{
				q: 'Can Pendi defend focus time from meetings?',
				a: 'Partially. Blocks are real and the engine will not overlap them, and free/busy sharing is opt-in per friend for a window you set. But Pendi does not sit on a work calendar that colleagues can write into, so it does not solve meeting-invite defence.'
			},
			{
				q: 'Does Pendi schedule habits like Reclaim Habits?',
				a: 'Yes, as recurring practices with a category that carries a research-backed default window and an energy bias. Exercise defaults to morning and is barred from the 90 minutes before sleep. Reading defaults to evening. You can override any window.'
			}
		]
	},

	{
		slug: 'structured',
		name: 'Structured',
		short: 'Structured',
		what: 'A visual daily planner that lays tasks and appointments on a single timeline.',
		title: 'Pendi vs Structured: fill a timeline or derive one',
		description:
			'Structured gives you a clean timeline to arrange your day on. Pendi computes where each block belongs from a circadian energy curve. Table, math, and where Structured wins.',
		fair: 'Structured is one of the cleanest day planners on iOS, and its central idea is right: a day is easier to hold when it is a single vertical timeline rather than a list. It imports calendars, it has a large and happy user base, and it is inexpensive. It is also, deliberately, a canvas. You choose the times. Pendi is the opposite trade: it computes the times and hands you the result to edit.',
		rows: [
			{
				capability: 'Deciding when a task happens',
				pendi:
					'Computed from predicted alertness, a research-backed default window per category, adjacency and a post-lunch-dip penalty. You override anything.',
				rival: 'You place it on the timeline.',
				edge: 'pendi'
			},
			{
				capability: 'Model of alertness',
				pendi:
					'Two-process model with a 12-hour harmonic for the afternoon trough, phase from mid-sleep point, sampled every 30 minutes.',
				rival: 'Not published.',
				edge: 'pendi'
			},
			{
				capability: 'How many blocks a day should hold',
				pendi:
					'Computed. Target is waking minutes divided by 140, clamped to 5 to 9, with demanding focus blocks capped at 3 and a 30-minute floor on what counts as a block.',
				rival: 'Unbounded. Add as many as you like.',
				edge: 'pendi'
			},
			{
				capability: 'Weather on the day',
				pendi:
					'Drawn on the timeline, cross-checked across several forecast models, with indoor substitutions offered when an outdoor block is going to be rained on.',
				rival: 'Not a capability.',
				edge: 'pendi'
			},
			{
				capability: 'Multi-step projects with deadlines',
				pendi:
					'PERT effort, one pooled buffer, P50 and P85 finish dates from a seeded Monte Carlo.',
				rival: 'Not described as a capability.',
				edge: 'pendi'
			},
			{
				capability: 'Platform polish and reach',
				pendi: 'Web today; iOS in open testing on TestFlight, Android in open testing.',
				rival: 'Mature iOS, Mac, Apple Watch and web apps with a very large install base.',
				edge: 'rival'
			},
			{
				capability: 'Price',
				pendi: 'Free to start; optional paid AI layer.',
				rival:
					'Free tier with a paid Pro tier. Pricing varies by region and store, including a lifetime option.',
				edge: 'even'
			},
			{
				capability: 'Calendar import',
				pendi: 'Publishes .ics out. Import is not shipped.',
				rival: 'Imports your existing calendars.',
				edge: 'rival'
			}
		],
		inference: {
			title: 'Why Pendi refuses to put your hardest task at 14:00',
			given: 'A demanding 90-minute task, a day that wakes at 07:00, and a midday meal at 12:30.',
			steps: [
				{
					label: 'The trough is in the model, not in a preference',
					detail:
						'C(t) is a sum of harmonics rather than a single cosine. The second harmonic at 12 hours, A2 x sin(2w(t - phase) + psi), is what produces the early-afternoon sag. The research attributes the dip to the strength of that 12-hour harmonic, which is why it is endogenous and why it appears whether or not you eat.'
				},
				{
					label: 'The trough moves with you',
					detail:
						'Phase comes from your mid-sleep point, so an evening type gets a later peak and a later dip. The dip lands roughly 6 to 7 hours after waking rather than at a fixed clock time.'
				},
				{
					label: 'Penalise, do not forbid',
					detail:
						'Placement scores every candidate start and subtracts a penalty when a high-demand block’s midpoint falls inside [lunch+30, lunch+150]. It is a penalty rather than a ban, so on a day where 14:00 is genuinely the only slot, the block still lands and the day stays honest.'
				},
				{
					label: 'Give the trough something useful to hold',
					detail:
						'Restorative and low-demand work is biased into the dip instead. If device data shows a debt index at or above 0.5 and no nap yet, a 20-minute power nap is proposed in the lowest-energy free gap inside [wake+4h, 15:00], at least six hours before bed, and it never lands on top of anything.'
				}
			],
			result:
				'The 90-minute block takes the late-morning climb. The afternoon holds admin, or a nap, or reading. On a fully booked day the block still lands in the dip, and the day plan says so rather than pretending the placement was ideal.',
			gap: 'On a canvas, 14:00 looks exactly like 10:00. The tool has no reason to prefer one, so the choice is yours to make correctly every day, from memory, about a physiological curve you cannot see.'
		},
		betterThere: [
			'Structured is more mature on Apple platforms, including an Apple Watch app Pendi does not have.',
			'Calendar import works today. Pendi only publishes outward.',
			'A lifetime purchase option exists. Pendi does not offer one.'
		],
		faq: [
			{
				q: 'Is Pendi a Structured alternative on iOS?',
				a: 'It is heading there. Pendi web is live now and the iOS build is in open testing on TestFlight, joinable directly at testflight.apple.com/join/wkyvvvAA. If you need a finished iOS app today, Structured is further along.'
			},
			{
				q: 'Does Pendi also show one vertical timeline?',
				a: 'Yes, with predicted energy shaded behind it, so you can see why a block sits where it does rather than only that it does.'
			},
			{
				q: 'Can I still place blocks myself?',
				a: 'Always. Drag or resize anything and the override pins it for that day. User choices beat engine anchors, and the engine repairs the rest of the day around your decision.'
			}
		]
	},

	{
		slug: 'google-calendar',
		name: 'Google Calendar',
		short: 'Google Calendar',
		what: 'A calendar that stores and shares the events you and other people create.',
		title: 'Pendi vs Google Calendar: storing a day, or deciding one',
		description:
			'Google Calendar records the events you already decided on. Pendi decides the ones you have not, then repairs the day when it breaks. Table, math, and where Calendar wins.',
		fair: 'Google Calendar is close to perfect at its job, and its job is storage and coordination. It holds events, syncs them everywhere, invites other people, handles time zones and recurrence correctly, and never loses anything. It is free, it is universal, and Pendi has no intention of replacing it. What it does not do, and does not claim to do, is decide anything. Every block on it exists because a human typed it there.',
		rows: [
			{
				capability: 'Deciding when something should happen',
				pendi:
					'The engine proposes every unfixed block, scored against predicted alertness and category windows.',
				rival: 'You decide. The calendar records the decision.',
				edge: 'pendi'
			},
			{
				capability: 'Knowing your energy across the day',
				pendi:
					'Two-process curve sampled every 30 minutes, modulated by sleep debt, recovery strain, weather and observed workouts.',
				rival: 'Not a capability.',
				edge: 'pendi'
			},
			{
				capability: 'Repairing a day that broke',
				pendi:
					'Automatic. Displaced blocks relocate within 3 hours where their pre-sleep bar allows, meals shift within 90 minutes and shorten if cramped, wind-down moves after a late commitment, and anything that will not fit is reported rather than dropped silently.',
				rival: 'Drag each event yourself.',
				edge: 'pendi'
			},
			{
				capability: 'Rest, meals and sleep as planned time',
				pendi: 'First-class blocks with their own timing rules drawn from published research.',
				rival: 'Events like any other, if you create them.',
				edge: 'pendi'
			},
			{
				capability: 'Projects, effort estimation and finish forecasting',
				pendi:
					'PERT effort, one pooled CCPM buffer, P50 and P85 dates from a 5,000-run Monte Carlo.',
				rival: 'Not a capability.',
				edge: 'pendi'
			},
			{
				capability: 'Inviting other people to an event',
				pendi:
					'Friends with opt-in free/busy sharing, and a group proposal that lands on calendars only when everyone accepts. Not a general invitation system.',
				rival: 'The standard the whole world already uses.',
				edge: 'rival'
			},
			{
				capability: 'Ubiquity and reliability',
				pendi: 'Early access.',
				rival: 'Everywhere, free, and it does not go down.',
				edge: 'rival'
			},
			{
				capability: 'Working alongside it',
				pendi:
					'Pendi publishes your standing schedule as a subscribable .ics feed, so Google Calendar can display it.',
				rival: 'Subscribes to .ics feeds.',
				edge: 'even'
			}
		],
		inference: {
			title: 'What the calendar cannot know about the empty block from 15:00 to 17:00',
			given:
				'Two free hours this afternoon. On a calendar they are white space. Here is what Pendi resolves before proposing anything for them.',
			steps: [
				{
					label: 'Predict alertness at those exact minutes',
					detail:
						'E(t) = normalise(C(t) - S(t)) modulated by sleep-debt, recovery, weather, then the post-wake dip and the wind-down ramp, then kernels for observed workouts and completed blocks. Sampled every 30 minutes, so 15:00 and 16:30 are different numbers rather than the same white space.'
				},
				{
					label: 'Check what the day already spent',
					detail:
						'A completed high-demand block injects its own cost into the curve, and check-ins re-predict the rest of the day from what actually happened rather than from what was planned. Two hours after a hard morning is not the same resource as two hours after an easy one.'
				},
				{
					label: 'Check what the day still owes',
					detail:
						'The event budget is waking minutes divided by 140, clamped to 5 to 9, with demanding focus capped at 3. If three focus blocks already landed, a fourth is not proposed here regardless of how free the slot looks.'
				},
				{
					label: 'Check the downstream constraints',
					detail:
						'Vigorous exercise here is fine, because 15:00 is well outside the 90 minutes before sleep. A block that would push dinner past its window, min(max(midday+165, sleep-180), sleep-105), is not, because dinner is an anchor rather than a leftover.'
				},
				{
					label: 'Score every candidate rather than taking the first fit',
					detail:
						'Each 15-minute-aligned start that fits the duration plus a 10-minute transition gap is scored: window match x3, energy-bias fit, closeness to the window centre, adjacency bonus, after-work bonus for leisure on obligation days longer than six hours, minus the dip penalty.'
				}
			],
			result:
				'The two hours come back as a specific proposal with a reason attached, and if nothing genuinely fits, the block is reported as unplaced rather than crammed in on top of something else.',
			gap: 'A calendar sees a gap between two events. It has no representation of how tired you are at 15:00, how much demanding work today already held, or what a block placed here would do to dinner and sleep. It stores decisions; it does not have the inputs to make them.'
		},
		betterThere: [
			'Everything about coordinating with other people. Invitations, shared calendars, rooms, replies. Pendi does not compete here.',
			'It is free, universal and extremely reliable.',
			'Pendi is designed to sit alongside it rather than replace it, which is what the .ics feed is for.'
		],
		faq: [
			{
				q: 'Can I use Pendi and Google Calendar together?',
				a: 'Yes, and it is the expected setup. Pendi publishes your standing schedule as a subscribable recurring .ics feed, so your Google Calendar can show the day Pendi planned next to the meetings other people booked.'
			},
			{
				q: 'Does Pendi import Google Calendar events?',
				a: 'Not today. Fixed obligations are entered in Pendi as commitments, which are typed with days, hours and location, and they act as the day’s anchors.'
			},
			{
				q: 'Why not just use Google Calendar with more discipline?',
				a: 'Discipline is what a calendar asks of you, and it works until a class runs late. The difference is not effort, it is that the calendar has no model of your alertness, no rule about how late dinner can be, and no way to repair the four blocks a two-hour overrun just displaced.'
			}
		]
	},

	{
		slug: 'apple-calendar-and-notes',
		name: 'Apple Calendar and Notes',
		short: 'Apple Calendar + Notes',
		what: 'The default Apple pairing: appointments in one app, intentions in another.',
		title: 'Pendi vs Apple Calendar and Notes: two apps that never meet',
		description:
			'Apple Calendar holds appointments, Notes holds intentions, and nothing connects them to time. Pendi sizes intentions in minutes and places them. Table, math, and where Apple wins.',
		fair: 'This is the most common setup in the world and there is nothing wrong with it. Apple Calendar is fast, private, syncs perfectly across Apple devices and costs nothing. Notes is genuinely excellent, and Reminders handles due dates well. The problem is not quality, it is the seam. Appointments live on a timeline and have durations. Intentions live in a list and have none. Nothing in the system ever converts one into the other, so the conversion happens in your head, every day, usually while tired.',
		rows: [
			{
				capability: 'Intentions carry a duration',
				pendi:
					'Every step, practice and todo carries effort. Where you give only a most-likely figure, the engine synthesizes O = 0.85M and P = 1.5M and computes te = (O + 4M + P) / 6.',
				rival: 'A note or reminder has no duration.',
				edge: 'pendi'
			},
			{
				capability: 'Intentions get a time',
				pendi: 'Placed automatically against the energy curve and the day’s free minutes.',
				rival: 'You copy them onto the calendar by hand, or you do not.',
				edge: 'pendi'
			},
			{
				capability: 'Knowing whether the week can hold it',
				pendi:
					'Capacity is forecast from the weekly skeleton: the median weekday’s unclaimed daytime minutes, floored at one real session, capped at 60. Demand above that is reported as a shortfall with three levers attached.',
				rival: 'Not a capability.',
				edge: 'pendi'
			},
			{
				capability: 'Backlogs sized in real time',
				pendi:
					'Six unwatched episodes resolve to about 2h 24m, and the catch-up block is sized from that rather than guessed.',
				rival: 'A list of titles.',
				edge: 'pendi'
			},
			{
				capability: 'Energy-aware placement',
				pendi: 'Two-process curve, category windows, dip penalty.',
				rival: 'Not a capability.',
				edge: 'pendi'
			},
			{
				capability: 'Note taking',
				pendi: 'Not a note app.',
				rival: 'Notes is excellent, with scanning, sketching, sharing and search.',
				edge: 'rival'
			},
			{
				capability: 'Privacy posture',
				pendi:
					'Free to start with an account; the RSS feed list stays on your device and health snapshots are request-scoped and never persisted.',
				rival: 'On-device and iCloud end-to-end encrypted with Advanced Data Protection on.',
				edge: 'rival'
			},
			{
				capability: 'Cost',
				pendi: 'Free to start.',
				rival: 'Included with the device.',
				edge: 'even'
			}
		],
		inference: {
			title: 'Turning "finish the deck" in Notes into minutes on real days',
			given:
				'A note that reads "finish the deck by the 14th" with six bullets under it, and no times anywhere.',
			steps: [
				{
					label: 'Give every step an effort with a spread',
					detail:
						'Your most-likely estimate M is kept as given, because estimates are rank-valid even when they are low. From it: O = 0.85M and P = 1.5M, skewed upward because pessimistic bounds err upward and field overruns run 1.24 to 1.84 times the estimate. Then te = (O + 4M + P) / 6 and sigma = (P - O) / 6.'
				},
				{
					label: 'Order them by dependency, not by how they were typed',
					detail:
						'Steps fill in topological order, dependencies first, then declared order. Where two projects want the same day a 25-minute context-switch buffer is charged between them, because resuming a dropped thread is measured in tens of minutes, not seconds.'
				},
				{
					label: 'Find the minutes that actually exist',
					detail:
						'Day capacity comes from the weekly skeleton rather than from optimism: the median weekday’s unclaimed daytime minutes after sleep, commitments, breaks, wind-down and existing goals, floored at one real session and capped at 60 minutes. A budget you set yourself always wins outright.'
				},
				{
					label: 'Clamp sessions to something a human can do',
					detail:
						'Auto-filled sessions clamp to between 25 and 90 minutes. The 90-minute ceiling doubles as the overrun cap for absorbing work.'
				},
				{
					label: 'Report a range and a health signal',
					detail:
						'5,000 Monte Carlo iterations give P50 and P85 finish dates. Buffer consumed is compared against chain complete, so burning buffer no faster than you finish the chain reads as on track, and the zones are narrow early and generous late.'
				}
			],
			result:
				'Six bullets become dated sessions on specific days, a P50 and a P85 finish, and an early answer to whether the 14th is realistic. If it is not, you find out now rather than on the 13th.',
			gap: 'A note and a calendar have no shared unit. The note has no minutes, the calendar has no opinion about what fills a gap, and nothing in the pair can tell you the 14th was never going to happen.'
		},
		betterThere: [
			'Notes is a better note app than anything Pendi will build, and Pendi does not try.',
			'Apple’s privacy posture is stronger. Pendi is a hosted service today; bring-your-own-key and a fully on-device mode are in development.',
			'Both are already on your phone, already synced, and already free.'
		],
		faq: [
			{
				q: 'Should I stop using Apple Calendar?',
				a: 'No. Keep it for the things other people book. Pendi publishes a subscribable .ics feed, so the day it plans can appear in Apple Calendar next to your invitations.'
			},
			{
				q: 'Does Pendi replace Reminders?',
				a: 'It covers the same ground: todos with deadlines, a quiet bell, and optional email nudges. The difference is that a Pendi todo can carry effort and get placed on the timeline instead of only ringing when it is due.'
			},
			{
				q: 'Is my data end-to-end encrypted like iCloud?',
				a: 'Not today. Pendi is a hosted service, health snapshots ride the request and are never persisted, and your RSS feed list stays on your device. Bring-your-own-key and a fully on-device mode are in development.'
			}
		]
	},

	{
		slug: 'notion',
		name: 'Notion',
		short: 'Notion',
		what: 'A flexible workspace of documents and databases you design yourself.',
		title: 'Pendi vs Notion: build a system or ship the science',
		description:
			'Notion can model a day planner if you build it. Pendi ships the scheduling engine already built and cited. Table, the capacity math, and the rows Notion wins.',
		fair: 'Notion is the most flexible tool in this comparison and probably the most useful overall. If you can describe a structure, you can build it, and a great many people have built genuinely good personal planning systems inside it. That flexibility is the trade. A Notion planner does exactly what you told it to do, which means the quality ceiling is your own knowledge of scheduling, and the maintenance is yours forever. Pendi is the opposite: narrow, opinionated, and shipped with the opinions already argued and sourced.',
		rows: [
			{
				capability: 'Time is a first-class dimension',
				pendi:
					'The whole model is time. A recurring schedule of blocks, per-day overrides, and an energy curve sampled every 30 minutes.',
				rival: 'A date property on a row. Calendar and timeline views render it.',
				edge: 'pendi'
			},
			{
				capability: 'Deciding when something happens',
				pendi: 'Computed and scored, then editable.',
				rival: 'You set the date. Formulas can derive one, if you write them.',
				edge: 'pendi'
			},
			{
				capability: 'Knowing how much time you have',
				pendi:
					'Forecast from the weekly skeleton: median weekday unclaimed daytime minutes, floored at one session, capped at 60. Over-commitment is reported as a shortfall with three levers, never silently rescaled.',
				rival: 'Whatever you build with rollups and formulas.',
				edge: 'pendi'
			},
			{
				capability: 'Estimation under uncertainty',
				pendi:
					'PERT three-point, one pooled buffer, P50 and P85 from a seeded 5,000-run Monte Carlo.',
				rival: 'Not built in.',
				edge: 'pendi'
			},
			{
				capability: 'Setup cost',
				pendi:
					'Answer some questions about your wake, sleep, commitments and goals. The day arrives.',
				rival: 'You design the databases, views, relations and formulas, then maintain them.',
				edge: 'pendi'
			},
			{
				capability: 'Flexibility to model anything else',
				pendi: 'None. It plans days.',
				rival: 'Effectively unlimited, which is the whole point of the product.',
				edge: 'rival'
			},
			{
				capability: 'Documents, wikis and collaboration',
				pendi: 'Not a capability.',
				rival: 'The core of the product, with a large team and enterprise feature set.',
				edge: 'rival'
			},
			{
				capability: 'Free tier',
				pendi: 'Free to start.',
				rival: 'Free tier with limited AI; list price 10 USD per seat per month for Plus.',
				edge: 'even'
			}
		],
		inference: {
			title:
				'Why "three projects at ninety minutes a day" gets reported rather than quietly rescaled',
			given: 'Three active projects, each declared at 90 minutes a day, on an ordinary week.',
			steps: [
				{
					label: 'Forecast real capacity, not aspirational capacity',
					detail:
						'Weekly capacity is the median weekday’s unclaimed daytime minutes derived from the base schedule: sleep, commitments, breaks, wind-down and existing goals already removed. Median, so one wide Saturday cannot speak for the week. Capped at 60 minutes by default, because a wide-open week is not a licence for the app to plan more on its own initiative.'
				},
				{
					label: 'Count the pools separately',
					detail:
						'Free time, time inside a commitment, and a linked goal’s own time are three separate pools. Summing them would invent capacity nobody has, so demand is reconciled against each pool on its own.'
				},
				{
					label: 'Compute the shortfall per weekday',
					detail:
						'270 minutes a day of declared work against a forecast that is usually well under that produces a specific per-weekday shortfall, returned as data with three levers attached: more minutes per cycle, a later date, or less scope.'
				},
				{
					label: 'Refuse to fix it silently',
					detail:
						'The engine deliberately does not rescale. Three projects at ninety minutes a day is your declaration, and quietly scaling it would move every projected finish date without anyone asking. It is also shown once, at the moment of commitment, rather than living on screen as a standing scoreboard.'
				},
				{
					label: 'Warn about the real cost of parallelism',
					detail:
						'Work in progress has a cost that compounds: a soft cap warns above three projects in flight, and a 25-minute context-switch buffer is charged whenever two projects share a day. It warns; it never forbids.'
				}
			],
			result:
				'A number, once, with three levers, and every projected finish date still traceable to what you actually declared.',
			gap: 'A workspace you built will happily hold three projects at ninety minutes a day forever, because the rollup does not know how many free minutes your week contains. Nothing in it can tell you the plan was arithmetically impossible the day you wrote it down.'
		},
		betterThere: [
			'Notion does a hundred things Pendi does not and never will. Docs, wikis, databases, team collaboration.',
			'If your planning system is already built and working in Notion, the switching cost is real and the benefit is narrow.',
			'Notion is a mature company with an enterprise product. Pendi is in early access.'
		],
		faq: [
			{
				q: 'Can I keep my Notion setup and use Pendi for the day?',
				a: 'Yes. They do not overlap much. Notion holds the documents and the reference material; Pendi decides what today looks like and publishes it as an .ics feed.'
			},
			{
				q: 'Why not just build this in Notion?',
				a: 'You can build the structure. What you cannot easily build is the two-process energy curve, the placement scoring, the pooled CCPM buffer and the Monte Carlo finish range, along with the twenty-one papers those rules trace to. That is the part Pendi ships already argued.'
			},
			{
				q: 'Does Pendi have databases and custom properties?',
				a: 'No. It is deliberately narrow. It plans days, tracks projects and practices, and gets out of the way.'
			}
		]
	}
];

export const RIVAL_BY_SLUG = new Map(RIVALS.map((r) => [r.slug, r]));
