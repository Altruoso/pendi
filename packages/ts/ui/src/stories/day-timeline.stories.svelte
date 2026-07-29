<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import DayTimeline from '$lib/components/day-timeline.svelte';
	import {
		planConflictId,
		type EnergyPoint,
		type PlanBlock,
		type PlanConflict,
		type WeatherEvent
	} from '@pendi/types';
	import { getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const dateIso = today(tz).toString();
	// The engine's canonical wire format (engine/src/time.ts isoAt): Z-suffixed
	// wall time, the shape PlanBlock's z.iso.datetime() contract accepts.
	const at = (time: string) => `${dateIso}T${time}:00Z`;

	let seq = 0;
	const mkBlock = (
		over: Partial<PlanBlock> & Pick<PlanBlock, 'title' | 'start' | 'end'>
	): PlanBlock => {
		seq += 1;
		return {
			id: `blk-${seq}`,
			uid: `uid-${seq}`,
			recurring: false,
			kind: 'personal',
			energy: 'medium',
			recommendation: '',
			activityType: 'other',
			energyRequirement: 0.3,
			expectedEnergyDelta: 0,
			value: 0.5,
			...over
		};
	};

	// A warm, holistic day: work sits beside rest, meals, movement, and people.
	const fullDay: PlanBlock[] = [
		mkBlock({
			title: 'Morning routine',
			start: at('07:00'),
			end: at('07:45'),
			kind: 'personal',
			energy: 'low',
			recommendation: 'Ease in gently: shower, stretch, a slow coffee by the window.'
		}),
		mkBlock({
			title: 'Breakfast',
			start: at('07:45'),
			end: at('08:30'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			recommendation: 'Something unhurried. The day can wait fifteen minutes.'
		}),
		mkBlock({
			title: 'Deep work: thesis chapter',
			start: at('09:00'),
			end: at('11:30'),
			kind: 'work',
			energy: 'high',
			activityType: 'focus',
			energyRequirement: 0.7,
			value: 0.9,
			appeal: 'love',
			recommendation: 'Your sharpest hours. Draft the results section while the house is quiet.',
			phases: {
				warmUpMin: 15,
				wrapUpMin: 10,
				wrapUp: 'Note where you stopped and the next paragraph to write.'
			}
		}),
		mkBlock({
			title: 'Walk in the park',
			start: at('11:30'),
			end: at('12:00'),
			kind: 'movement',
			energy: 'medium',
			activityType: 'movement',
			expectedEnergyDelta: 0.15,
			recommendation: 'A loop outside resets the afternoon.'
		}),
		mkBlock({
			title: 'Lunch',
			start: at('12:30'),
			end: at('13:15'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			recommendation: 'Away from the desk counts double.'
		}),
		mkBlock({
			title: 'Admin and follow-ups',
			start: at('13:30'),
			end: at('15:00'),
			kind: 'work',
			energy: 'medium',
			activityType: 'focus',
			appeal: 'dread',
			activation: { firstStep: 'Open the inbox and answer just the top one.' },
			recommendation: 'The shallow pile, while energy is lower anyway.'
		}),
		mkBlock({
			title: 'Afternoon rest',
			start: at('15:00'),
			end: at('15:30'),
			kind: 'rest',
			energy: 'low',
			activityType: 'rest',
			expectedEnergyDelta: 0.2,
			recommendation: 'Twenty quiet minutes. No screen needed.'
		}),
		mkBlock({
			title: 'Climbing gym',
			start: at('17:00'),
			end: at('18:15'),
			kind: 'movement',
			energy: 'high',
			activityType: 'movement',
			category: 'exercise',
			interest: 'climbing',
			energyRequirement: 0.6,
			recommendation: 'Project the blue route you eyed last week.'
		}),
		mkBlock({
			title: 'Dinner with Maya',
			start: at('19:00'),
			end: at('20:15'),
			kind: 'connection',
			energy: 'medium',
			activityType: 'leisure',
			value: 0.8,
			recommendation: 'The new ramen place. Phones stay in pockets.'
		}),
		mkBlock({
			title: 'Guitar practice',
			start: at('20:45'),
			end: at('21:30'),
			kind: 'personal',
			energy: 'low',
			activityType: 'leisure',
			category: 'practice',
			interest: 'guitar',
			recommendation: 'Ten slow minutes on the barre chords, then just play.'
		})
	];

	// A believable circadian arc: morning climb, post-lunch dip, evening wind-down.
	const energyCurve: EnergyPoint[] = [
		{ minutes: 420, value: 0.35 },
		{ minutes: 480, value: 0.55 },
		{ minutes: 555, value: 0.8 },
		{ minutes: 645, value: 0.85 },
		{ minutes: 735, value: 0.6 },
		{ minutes: 800, value: 0.45 },
		{ minutes: 900, value: 0.55 },
		{ minutes: 1020, value: 0.7 },
		{ minutes: 1140, value: 0.6 },
		{ minutes: 1260, value: 0.4 },
		{ minutes: 1350, value: 0.2 }
	];

	// Every band kind in one day: a showcase, not a plausible forecast. Fog
	// clears into drizzle and cloud, rain turns to showers, the wind builds,
	// and a cold evening brings snow then a thunderstorm.
	const weatherEvents: WeatherEvent[] = [
		{ startLocal: '06:00', endLocal: '07:30', kind: 'fog', label: 'Morning fog' },
		{ startLocal: '08:00', endLocal: '09:30', kind: 'drizzle', label: 'Light drizzle' },
		{ startLocal: '10:00', endLocal: '12:00', kind: 'cloudy', label: 'Overcast' },
		{ startLocal: '12:30', endLocal: '13:30', kind: 'rain', label: 'Steady rain' },
		{ startLocal: '14:00', endLocal: '15:30', kind: 'showers', label: 'Passing showers' },
		{ startLocal: '15:30', endLocal: '16:30', kind: 'gusty', label: 'Gusty winds' },
		{ startLocal: '17:00', endLocal: '18:30', kind: 'breezy', label: 'Fresh breeze' },
		{ startLocal: '19:00', endLocal: '20:00', kind: 'snow', label: 'Wet snow' },
		{ startLocal: '20:30', endLocal: '21:30', kind: 'thunderstorm', label: 'Thunderstorm' }
	];

	// Two engagements sharing the late morning, so the lanes pack side by side.
	const overlappingDay: PlanBlock[] = [
		fullDay[2],
		mkBlock({
			title: 'Team standup',
			start: at('10:00'),
			end: at('10:30'),
			kind: 'connection',
			energy: 'medium',
			recommendation: 'Quick sync, camera optional.'
		}),
		fullDay[4],
		fullDay[7]
	];

	// Looking back at a day: some blocks landed, one slipped, one still waits.
	const reviewedDay: PlanBlock[] = [
		mkBlock({
			title: 'Morning pages',
			start: at('07:30'),
			end: at('08:00'),
			kind: 'personal',
			energy: 'low',
			outcome: 'success',
			recommendation: 'Three pages, no editing.'
		}),
		mkBlock({
			title: 'Gym session',
			start: at('08:30'),
			end: at('09:30'),
			kind: 'movement',
			energy: 'high',
			activityType: 'movement',
			category: 'exercise',
			outcome: 'fail',
			recommendation: 'Legs day, or a brisk walk if the gym feels far.'
		}),
		mkBlock({
			title: 'Publish the release notes',
			start: at('10:00'),
			end: at('11:00'),
			kind: 'work',
			energy: 'medium',
			activityType: 'focus',
			blockedBy: 'Waiting on the final review from Sam',
			recommendation: 'Ready to ship the moment the review lands.'
		}),
		mkBlock({
			title: 'Lunch',
			start: at('12:00'),
			end: at('12:45'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			outcome: 'success',
			recommendation: 'Leftovers, warmed properly.'
		})
	];

	// A night owl's day, running past midnight on both ends so a wrapping
	// melatonin window can show both of its halves.
	const nightOwlDay: PlanBlock[] = [
		mkBlock({
			title: 'Wind-down reading',
			start: at('00:00'),
			end: at('00:45'),
			kind: 'rest',
			energy: 'low',
			activityType: 'rest',
			recommendation: 'A paper book, lights low.'
		}),
		mkBlock({
			title: 'Slow morning',
			start: at('10:00'),
			end: at('11:00'),
			kind: 'personal',
			energy: 'low',
			recommendation: 'No alarm, no rush.'
		}),
		mkBlock({
			title: 'Studio session',
			start: at('14:00'),
			end: at('17:30'),
			kind: 'work',
			energy: 'high',
			activityType: 'focus',
			recommendation: 'The big canvas, while the light is good.'
		}),
		mkBlock({
			title: 'Dinner',
			start: at('19:30'),
			end: at('20:15'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			recommendation: 'Something warm and simple.'
		}),
		mkBlock({
			title: 'Late film with Sam',
			start: at('21:30'),
			end: at('23:40'),
			kind: 'connection',
			energy: 'medium',
			activityType: 'leisure',
			recommendation: 'The film you two keep postponing.'
		})
	];

	// A layered day: an all-day commitment with the real work carved out INSIDE
	// it, and leisure that gets a window instead of an appointment.
	const layeredDay: PlanBlock[] = [
		mkBlock({
			uid: 'commit-workday',
			title: 'Workday',
			start: at('09:00'),
			end: at('17:00'),
			kind: 'work',
			energy: 'medium',
			activityType: 'focus',
			natures: ['obligation'],
			recommendation: 'Nine hours declared. What happens inside it is the next layer down.'
		}),
		mkBlock({
			uid: 'proj-atlas-1',
			parentUid: 'commit-workday',
			// The engine's REAL output: `busyInside` excludes the paired
			// commitment's own block as an obstacle, so the first `during`
			// session lands on the commitment's own start minute. If the parent
			// is still identifiable here, it is identifiable everywhere.
			title: 'Atlas: migration plan',
			start: at('09:00'),
			end: at('11:30'),
			kind: 'work',
			energy: 'high',
			activityType: 'focus',
			natures: ['obligation'],
			category: 'create',
			recommendation: 'A paired session: it lives inside the workday, not beside it.'
		}),
		mkBlock({
			uid: 'standup',
			title: 'Standup',
			start: at('10:00'),
			end: at('10:15'),
			kind: 'connection',
			energy: 'low',
			natures: ['obligation'],
			recommendation: 'Derived containment: nothing declared, but it plainly sits inside.'
		}),
		mkBlock({
			uid: 'lunch',
			title: 'Lunch',
			start: at('12:30'),
			end: at('13:15'),
			kind: 'break',
			energy: 'low',
			activityType: 'break',
			recommendation: 'A break gets a home, not a timestamp.'
		}),
		mkBlock({
			uid: 'proj-atlas-2',
			parentUid: 'commit-workday',
			title: 'Atlas: review comments',
			start: at('14:00'),
			end: at('15:30'),
			kind: 'work',
			energy: 'medium',
			activityType: 'focus',
			natures: ['obligation'],
			category: 'create',
			recommendation: 'Second session, same container.'
		}),
		mkBlock({
			uid: 'drifted',
			parentUid: 'commit-workday',
			title: 'Errand (dragged out of the workday)',
			start: at('16:30'),
			end: at('17:45'),
			kind: 'personal',
			energy: 'low',
			recommendation:
				'It still names the workday as its parent, but it has drifted past the end, so it degrades to a sibling instead of erroring.'
		}),
		mkBlock({
			uid: 'evening-guitar',
			title: 'Guitar',
			start: at('19:00'),
			end: at('19:45'),
			kind: 'personal',
			energy: 'medium',
			activityType: 'leisure',
			natures: ['personal', 'leisure'],
			category: 'practice',
			recommendation: 'Leisure register: a window, never a start time.'
		})
	];

	// A day stitched together from connected calendars. Each imported block names
	// the calendar it came from, right in the header row — the standup names TWO,
	// because the same real meeting arrived on the work feed and the personal one
	// and was reconciled into a single block rather than stacked twice.
	const WORK = { id: 'src-work', name: 'Work' };
	const PERSONAL = { id: 'src-personal', name: 'Personal' };
	const FAMILY = { id: 'src-family', name: 'Family' };
	const importedDay: PlanBlock[] = [
		mkBlock({
			uid: 'extcal-standup',
			title: 'Team standup',
			start: at('09:30'),
			end: at('09:45'),
			kind: 'connection',
			energy: 'medium',
			origin: { sources: [WORK, PERSONAL] },
			recommendation: 'One meeting, two calendars, one block.'
		}),
		mkBlock({
			uid: 'extcal-review',
			title: 'Design review',
			start: at('11:00'),
			end: at('12:00'),
			kind: 'work',
			energy: 'high',
			activityType: 'focus',
			origin: { sources: [WORK] },
			recommendation: 'Imported from the work calendar.'
		}),
		mkBlock({
			uid: 'pendi-focus',
			title: 'Thesis chapter',
			start: at('13:30'),
			end: at('15:30'),
			kind: 'work',
			energy: 'high',
			activityType: 'focus',
			recommendation: "Pendi's own block — nothing to attribute, so no label."
		}),
		mkBlock({
			uid: 'extcal-pickup',
			title: 'School pickup',
			start: at('16:00'),
			end: at('16:30'),
			kind: 'personal',
			energy: 'low',
			origin: { sources: [FAMILY] },
			recommendation: 'Imported from the family calendar.'
		})
	];

	// The same day with a genuine clash: a 1:1 lands on top of the design review,
	// both from calendars Pendi does not own, so it marks them and asks.
	const doubleBookedDay: PlanBlock[] = [
		...importedDay,
		mkBlock({
			uid: 'extcal-1on1',
			title: '1:1 with Priya',
			start: at('11:30'),
			end: at('12:15'),
			kind: 'connection',
			energy: 'medium',
			origin: { sources: [WORK] },
			recommendation: 'Accepted on the work calendar, on top of the review.'
		})
	];
	const clashedUids = ['extcal-1on1', 'extcal-review'].sort();
	const conflicts: PlanConflict[] = [
		{
			id: planConflictId('double_booked', clashedUids),
			kind: 'double_booked',
			blockUids: clashedUids,
			overlapStartMin: 11 * 60 + 30,
			overlapEndMin: 12 * 60
		}
	];

	const { Story } = defineMeta({
		title: 'Components/DayTimeline',
		component: DayTimeline,
		tags: ['autodocs'],
		argTypes: {
			blocks: { control: 'object', description: 'PlanBlock[] for the day' },
			energyCurve: { control: 'object', description: 'Predicted energy points for the rail' },
			date: { control: 'text', description: 'ISO date (YYYY-MM-DD) this plan is for' },
			wake: { control: 'text' },
			sleep: { control: 'text' },
			sunrise: { control: 'text' },
			sunset: { control: 'text' },
			now: { control: 'boolean', description: 'Draw the current-time line when date is today' },
			weatherEvents: { control: 'object' },
			melatonin: { control: 'object', description: 'Melatonin window, may wrap midnight' },
			groggy: { control: 'object', description: 'Grogginess windows while sleep inertia clears' },
			recBedtime: { control: 'text' },
			recWake: { control: 'text' },
			recWakeHint: { control: 'text' },
			hour12: { control: 'boolean' },
			focusedUid: { control: 'text' },
			conflicts: {
				control: 'object',
				description:
					'PlanConflict[] — absent means the pass never ran, empty means it found nothing'
			},
			onEdit: {
				control: false,
				description: 'Callback: open a block editor (tap or drag-less click)'
			},
			onMove: { control: false, description: 'Callback: block dragged to a new start minute' },
			onResize: { control: false, description: 'Callback: block resized to a new duration' },
			onAdd: { control: false, description: 'Callback: empty slot or add-rail clicked' },
			onRemove: { control: false, description: 'Callback: the per-block remove button' },
			onResolveConflict: {
				control: false,
				description: 'Callback: the clash marker tapped, with the PlanConflict.id behind it'
			}
		},
		args: {
			blocks: fullDay,
			energyCurve,
			date: dateIso,
			wake: '07:00',
			sleep: '23:00',
			sunrise: '05:58',
			sunset: '20:41',
			now: false,
			hour12: false
		}
	});
</script>

<script lang="ts">
	let lastAction = $state('Nothing yet. Try dragging, resizing, or clicking a block.');
</script>

<Story name="Default" />

<Story name="Overlapping blocks" args={{ blocks: overlappingDay, energyCurve: [] }} />

<Story
	name="Weather bands"
	args={{ weatherEvents }}
	parameters={{
		docs: {
			description: {
				story:
					'A showcase of all nine band kinds in one day (snow beside rain would not share a real forecast): fog before wake surfaces on the early-hours toggle, then drizzle, cloud, rain, showers, gusty winds, a fresh breeze, wet snow, and an evening thunderstorm.'
			}
		}
	}}
/>

<Story
	name="Sleep guidance"
	args={{
		melatonin: { start: '21:45', end: '23:30' },
		groggy: [{ start: '07:00', end: '07:40' }],
		recBedtime: '22:30',
		recWake: '06:30',
		recWakeHint: '06:30'
	}}
	parameters={{
		docs: {
			description: {
				story:
					'The melatonin band, the easing-awake band, and the suggested bedtime marker carrying its implied wake hint. `recWake` draws its own dashed suggested-wake marker (the alarm clock at 06:30), extending the visible morning so the suggestion stays on screen.'
			}
		}
	}}
/>

<Story
	name="Melatonin across midnight"
	args={{
		blocks: nightOwlDay,
		energyCurve: [],
		wake: '10:00',
		sleep: '00:45',
		melatonin: { start: '23:10', end: '01:10' }
	}}
	parameters={{
		docs: {
			description: {
				story:
					'A night owl day: the melatonin window wraps midnight (23:10 to 01:10), so the band splits at the day boundary into a late-evening segment and an after-midnight one.'
			}
		}
	}}
/>

<Story
	name="Now line"
	args={{ now: true }}
	parameters={{
		docs: {
			description: {
				story:
					'The current-time line only draws when the date is today and your clock falls inside the visible window (07:00 to 23:00 here), so outside those hours this story shows no line.'
			}
		}
	}}
/>

<Story name="Twelve hour clock" args={{ hour12: true }} />

<Story name="Reviewed day" args={{ blocks: reviewedDay, energyCurve: [] }} />

<Story name="Focused block" args={{ focusedUid: fullDay[7].uid }} />

<Story name="Interactive planning">
	{#snippet template(args)}
		<div class="space-y-3">
			<p class="text-muted-foreground bg-muted rounded-lg px-3 py-2 text-xs">
				Last action: {lastAction}
			</p>
			<DayTimeline
				{...args}
				onEdit={(b) => (lastAction = `Edit "${b.title}"`)}
				onMove={(b, startMin) => (lastAction = `Move "${b.title}" to minute ${startMin}`)}
				onResize={(b, startMin, durationMin) =>
					(lastAction = `Resize "${b.title}" to ${durationMin} minutes from minute ${startMin}`)}
				onAdd={(startMin) => (lastAction = `Add a block at minute ${startMin}`)}
				onRemove={(b) => (lastAction = `Remove "${b.title}" from this day`)}
			/>
		</div>
	{/snippet}
</Story>

<Story name="Open day">
	{#snippet template(args)}
		<!-- No blocks yet: the empty state invites, it never scolds. -->
		<div class="space-y-3">
			<p class="text-muted-foreground bg-muted rounded-lg px-3 py-2 text-xs">
				Last action: {lastAction}
			</p>
			<DayTimeline
				{...args}
				blocks={[]}
				energyCurve={[]}
				onAdd={(startMin) => (lastAction = `Add a block at minute ${startMin}`)}
			/>
		</div>
	{/snippet}
</Story>

<Story
	name="Imported from your calendars"
	args={{ blocks: importedDay, energyCurve: [], wake: '08:00', sleep: '22:00' }}
	parameters={{
		docs: {
			description: {
				story:
					'Every block that came from a connected calendar says so in its header row, beside the time — always, never only when there is room for prose. The standup carries TWO names ("Work · Personal"): the same real meeting arrived on both feeds and was reconciled into one block. The thesis chapter is Pendi\'s own, so it carries nothing.'
			}
		}
	}}
/>

<Story
	name="Double-booked"
	args={{
		blocks: doubleBookedDay,
		energyCurve: [],
		wake: '08:00',
		sleep: '22:00',
		conflicts
	}}
	parameters={{
		docs: {
			description: {
				story:
					'The 1:1 lands on top of the design review. Both blocks still pack side by side — that has always been the right rendering — and the marker adds only the semantics the layout cannot carry: these two genuinely fight. Warm amber, glyph-only so it survives a 32px block in a shared lane, and never red: a double-booking is information, not a failure. Without `onResolveConflict` it is a read-only mark, as in the onboarding preview and the marketing demo.'
			}
		}
	}}
/>

<Story name="Double-booked, resolvable">
	{#snippet template(args)}
		<!-- With the callback wired, the marker becomes a button and hands back the
		     PlanConflict.id; the container owns whatever sheet opens next. -->
		<div class="space-y-3">
			<p class="text-muted-foreground bg-muted rounded-lg px-3 py-2 text-xs">
				Last action: {lastAction}
			</p>
			<DayTimeline
				{...args}
				blocks={doubleBookedDay}
				energyCurve={[]}
				wake="08:00"
				sleep="22:00"
				{conflicts}
				onEdit={(b) => (lastAction = `Edit "${b.title}"`)}
				onResolveConflict={(id) => (lastAction = `Resolve conflict ${id}`)}
			/>
		</div>
	{/snippet}
</Story>

<Story
	name="Layered day"
	args={{ blocks: layeredDay, energyCurve: [], wake: '07:00', sleep: '23:00' }}
/>

<Story
	name="Layered day, flat"
	args={{ blocks: layeredDay, energyCurve: [], wake: '07:00', sleep: '23:00', nesting: false }}
/>
