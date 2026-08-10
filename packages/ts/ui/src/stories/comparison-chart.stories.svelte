<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ComparisonChart, {
		type ComparisonChartSeries
	} from '$lib/components/comparison-chart.svelte';
	import {
		fractionBand,
		median,
		robustBand,
		type ComparisonBand,
		type ComparisonOutlierPoint
	} from '@pendi/types';
	import { getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const to = today(tz).toString();
	const from = today(tz).subtract({ days: 29 }).toString();
	const dayAt = (i: number) =>
		today(tz)
			.subtract({ days: 29 - i })
			.toString();

	/** A believable month: a value most days, a couple of days simply not
	 *  logged (absent, never zero — the line bridges there). */
	const month = (base: number, jitter: number[], skip: number[] = []): Record<string, number> => {
		const counts: Record<string, number> = {};
		for (let i = 0; i < 30; i++) {
			if (skip.includes(i)) continue;
			counts[dayAt(i)] = Math.max(1, base + jitter[i % jitter.length]);
		}
		return counts;
	};

	/** Only the days matching `every`, offset by `from` — the sparse logger. */
	const someDays = (base: number, every: number, from = 0): Record<string, number> => {
		const counts: Record<string, number> = {};
		for (let i = from; i < 30; i += every) counts[dayAt(i)] = Math.max(1, base + (i % 3) - 1);
		return counts;
	};

	const sum = (c: Record<string, number>) => Object.values(c).reduce((n, v) => n + v, 0);

	/**
	 * A stand-in photo. An inline SVG silhouette rather than a network URL:
	 * Storybook has to render these with no connectivity and no external hosts,
	 * and a broken `<img>` would quietly exercise the initials fallback while
	 * pretending to be the photo path.
	 */
	const portrait = (bg: string, ink: string) =>
		`data:image/svg+xml,${encodeURIComponent(
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
				`<rect width="64" height="64" fill="${bg}"/>` +
				`<circle cx="32" cy="25" r="12" fill="${ink}"/>` +
				`<path d="M6 64c0-14 12-22 26-22s26 8 26 22z" fill="${ink}"/></svg>`
		)}`;

	const youCounts = month(8, [0, 1, -1, 2, 0, -2, 1, 3, 0, -1], [11, 12]);
	const samCounts = month(6, [1, -1, 0, 2, -2, 1, 0, 1, -1, 2], [4]);
	const rilCounts = month(9, [-1, 0, 2, 1, -2, 0, 3, -1, 1, 0]);
	const noaCounts = month(5, [2, 0, -1, 1, 3, -2, 0, 1, 2, -1], [20, 21, 22]);
	const kitCounts = month(7, [0, 2, -2, 1, 1, 0, -1, 2, 0, 1]);

	const person = (
		userId: string,
		label: string,
		counts: Record<string, number>,
		typical: number,
		aboveAxis = false,
		avatarUrl: string | null = null
	): ComparisonChartSeries => ({
		userId,
		label,
		avatarUrl,
		counts,
		typical,
		total: sum(counts),
		aboveAxis
	});

	// Two friends on a metric they both log most days. You have a photo; Sam
	// does not, which is the ordinary case and not a lesser one — their initial
	// rides in the same ring at the same size.
	const twoFriends = [
		person('u1', 'You', youCounts, 8, false, portrait('#f3d8b6', '#8a5a2b')),
		person('u2', 'Sam', samCounts, 6)
	];
	const twoBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 13,
		hasOutliers: false,
		axis: 'value'
	};

	// Five people in a circle — the palette's fixed order, all distinct. Three
	// have photos and two do not, which is what a real circle looks like.
	const circle = [
		...twoFriends,
		person('u3', 'Ril', rilCounts, 9, false, portrait('#cfe3d4', '#3f6b52')),
		person('u4', 'Noa', noaCounts, 5),
		person('u5', 'Kit', kitCounts, 7, false, portrait('#dcd6ef', '#544785'))
	];
	const circleBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 14,
		hasOutliers: false,
		axis: 'value'
	};

	// NINE people — the only fixture that exercises the whole palette. Slots 0–7
	// are the eight fixed hues; the ninth member wraps back to slot 0 and shares
	// a colour with the first, which is deliberate and visible here rather than
	// discovered in production. It is survivable because every line ends in a
	// face and every face is named in the strip: colour is never the sole
	// carrier of identity. Most of these nine have no photo on purpose — the
	// initials are the case that has to hold up at nine members, not the photos.
	const bigCircle = ['You', 'Sam', 'Ril', 'Noa', 'Kit', 'Ari', 'Wren', 'Tam', 'Bo'].map(
		(label, i) =>
			person(
				`b${i}`,
				label,
				// A different base per person so nine lines stay tellable apart, and
				// a couple of un-logged days scattered through so the bridges show.
				month(4 + i, [0, 1, -1, 2, 0, -2, 1, 3, 0, -1], i % 3 === 0 ? [6 + i, 19 - i] : []),
				4 + i,
				false,
				i === 0 ? portrait('#f3d8b6', '#8a5a2b') : i === 4 ? portrait('#f6d3d3', '#8f4747') : null
			)
	);
	const bigCircleBand: ComparisonBand = {
		center: 8,
		low: 4,
		high: 13,
		axisMax: 16,
		hasOutliers: false,
		axis: 'value'
	};

	// Ade logs about twenty a day among people logging seven. Their `typical`
	// is above the axis, so they are ONE rail — not thirty badges.
	const adeCounts = month(20, [0, 2, -2, 1, 3, -1, 0, 2, -3, 1]);
	const withAde = [
		...twoFriends,
		person('u6', 'Ade', adeCounts, 20, true, portrait('#f7e0bf', '#7a5230')),
		person('u3', 'Ril', rilCounts, 9)
	];
	const adeBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 14,
		hasOutliers: true,
		axis: 'value'
	};
	// Every one of Ade's days is above the axis. Drawn flat this is thirty
	// "beyond the chart" markers aimed at one person; the chart collapses them.
	const adeOutliers: ComparisonOutlierPoint[] = Object.entries(adeCounts).map(([day, value]) => ({
		userId: 'u6',
		day,
		value
	}));

	// One fat-fingered day — Sam typed 60 instead of 6. Their ordinary day fits
	// on the axis, so THIS is the case that takes a per-day marker.
	const fatFingerCounts = { ...samCounts, [dayAt(17)]: 60 };
	const fatFinger = [
		person('u1', 'You', youCounts, 8, false, portrait('#f3d8b6', '#8a5a2b')),
		person('u2', 'Sam', fatFingerCounts, 6)
	];
	const fatFingerBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 13,
		hasOutliers: true,
		axis: 'value'
	};
	const fatFingerOutliers: ComparisonOutlierPoint[] = [{ userId: 'u2', day: dayAt(17), value: 60 }];

	// TWO off-scale members. `axisMax` is a percentile, so two heavy loggers both
	// clearing it is ordinary — and two rails want 40px of a 4rem card's 64,
	// which with the day rail underneath leaves the plot NEGATIVE. `fitChrome`
	// is what refuses.
	const bexCounts = month(18, [1, -1, 2, 0, -2, 1, 3, -1, 0, 2]);
	const twoRails = [
		...twoFriends,
		person('u6', 'Ade', adeCounts, 20, true, portrait('#f7e0bf', '#7a5230')),
		person('u7', 'Bex', bexCounts, 18, true)
	];
	const twoRailsOutliers: ComparisonOutlierPoint[] = [
		...Object.entries(adeCounts).map(([day, value]) => ({ userId: 'u6', day, value })),
		...Object.entries(bexCounts).map(([day, value]) => ({ userId: 'u7', day, value }))
	];

	// Nobody logs daily. You log every other day, Sam roughly twice a week, Ril
	// twice in the whole month — and every one of those used to render as loose
	// dots with no line at all, because a run of one day has no path to draw.
	const sparse = [
		person('u1', 'You', someDays(8, 2), 8, false, portrait('#f3d8b6', '#8a5a2b')),
		person('u2', 'Sam', someDays(6, 4, 1), 6),
		person(
			'u3',
			'Ril',
			{ [dayAt(3)]: 10, [dayAt(26)]: 7 },
			8,
			false,
			portrait('#cfe3d4', '#3f6b52')
		)
	];

	// The other extreme, and the one the bridges must not spoil: three people
	// who log every single day, so there is nothing to bridge and the lines are
	// solid end to end.
	const daily = [
		person(
			'u1',
			'You',
			month(8, [0, 1, -1, 2, 0, -2, 1, 3, 0, -1]),
			8,
			false,
			portrait('#f3d8b6', '#8a5a2b')
		),
		person('u2', 'Sam', month(6, [1, -1, 0, 2, -2, 1, 0, 1, -1, 2]), 6),
		person(
			'u3',
			'Ril',
			month(10, [-1, 0, 2, 1, -2, 0, 3, -1, 1, 0]),
			10,
			false,
			portrait('#cfe3d4', '#3f6b52')
		)
	];

	/** The same month at a different size — litres beside glasses, so the decimal
	 *  path gets exercised rather than only whole counts. */
	const scaled = (counts: Record<string, number>, by: number): Record<string, number> =>
		Object.fromEntries(
			Object.entries(counts).map(([day, value]) => [day, Math.round(value * by * 10) / 10])
		);

	/** One contributor before the statistics have been taken over them. */
	type Contributor = {
		userId: string;
		label: string;
		unit: string;
		goal: number;
		counts: Record<string, number>;
		avatarUrl?: string | null;
	};

	/**
	 * The server's own reading of a fraction-mode comparison, RUN rather than
	 * hand-typed.
	 *
	 * `fractionBand` and `median` are the functions the API calls, so a fixture
	 * built from them cannot quietly disagree with a real payload about where the
	 * axis stops, who sits above it, or which days are off-scale — and a story
	 * whose band was typed by hand is exactly how a chart ends up reviewed against
	 * numbers no server would ever send. Nothing here re-implements a statistic.
	 *
	 * Three details that are the shape of the real thing rather than convenience:
	 * the cloud is every contributor's POSITIVE days divided by their OWN goal,
	 * flattened into one sample; `typical` is the median of a member's RAW days,
	 * because every number a person reads stays raw; and `aboveAxis` is that
	 * typical divided by their own goal, never a second median taken over
	 * normalised values, which would answer the same question a second way and
	 * can disagree in the last bit.
	 */
	const fractionPayload = (
		people: Contributor[]
	): {
		series: ComparisonChartSeries[];
		band: ComparisonBand;
		outlierPoints: ComparisonOutlierPoint[];
	} => {
		const positives = (counts: Record<string, number>) =>
			Object.values(counts).filter((v) => v > 0);
		const band = fractionBand(people.flatMap((p) => positives(p.counts).map((v) => v / p.goal)));
		const series = people.map((p) => {
			const typical = median(positives(p.counts));
			return {
				userId: p.userId,
				label: p.label,
				avatarUrl: p.avatarUrl ?? null,
				counts: p.counts,
				typical,
				total: Math.round(sum(p.counts) * 10) / 10,
				aboveAxis: typical / p.goal > band.axisMax,
				unit: p.unit,
				goal: p.goal
			};
		});
		const outlierPoints = people.flatMap((p) =>
			Object.entries(p.counts)
				.filter(([, value]) => value > 0 && value / p.goal > band.axisMax)
				.map(([day, value]) => ({ userId: p.userId, day, value }))
		);
		return { series, band, outlierPoints };
	};

	// Three people, three units, three goals, and every one of them finishing
	// most days. Cups, litres and minutes cannot share a raw axis at all — this
	// is the arrangement fraction mode exists for.
	const ownDay = fractionPayload([
		{
			userId: 'f1',
			label: 'You',
			unit: 'cups',
			goal: 12,
			counts: month(10, [0, 1, -1, 2, 0, -2, 1, 3, 0, -1], [11, 12]),
			avatarUrl: portrait('#f3d8b6', '#8a5a2b')
		},
		{
			userId: 'f2',
			label: 'Sam',
			unit: 'litres',
			goal: 3,
			counts: scaled(month(24, [0, 2, -2, 4, 0, -4, 2, 6, 0, -2], [4]), 0.1)
		},
		{
			userId: 'f3',
			label: 'Ril',
			unit: 'min',
			goal: 30,
			counts: month(25, [0, 3, -3, 5, 0, -5, 2, 4, -2, 1]),
			avatarUrl: portrait('#cfe3d4', '#3f6b52')
		}
	]);

	// The same three, all reliably logging about twice what they set out to. The
	// axis grows to cover what the group ORDINARILY does, so the goal line drops
	// down the chart with them.
	const overshoot = fractionPayload([
		{
			userId: 'o1',
			label: 'You',
			unit: 'cups',
			goal: 6,
			counts: month(12, [0, 1, -1, 0, 1, -2, 0, 1, -1, 0]),
			avatarUrl: portrait('#f3d8b6', '#8a5a2b')
		},
		{
			userId: 'o2',
			label: 'Sam',
			unit: 'litres',
			goal: 2,
			counts: scaled(month(40, [0, 3, -3, 2, 0, -2, 4, 1, -1, 0]), 0.1)
		},
		{
			userId: 'o3',
			label: 'Ril',
			unit: 'min',
			goal: 15,
			counts: month(30, [0, 2, -2, 3, 0, -3, 1, 2, -1, 0]),
			avatarUrl: portrait('#cfe3d4', '#3f6b52')
		}
	]);

	// One runaway day, and one person whose every day is simply bigger. Both are
	// off the top of a fraction axis and they are drawn as two DIFFERENT things:
	// Kit's single Tuesday is a marker, Ade is one rail.
	const runaway = fractionPayload([
		{
			userId: 'r1',
			label: 'You',
			unit: 'cups',
			goal: 12,
			counts: month(10, [0, 1, -1, 2, 0, -2, 1, 3, 0, -1]),
			avatarUrl: portrait('#f3d8b6', '#8a5a2b')
		},
		{
			userId: 'r2',
			label: 'Kit',
			unit: 'min',
			goal: 30,
			// A month of ordinary practice and one afternoon that ran away with them.
			counts: { ...month(26, [0, 3, -3, 4, 0, -4, 2, 5, -2, 1]), [dayAt(17)]: 140 }
		},
		{
			userId: 'r3',
			label: 'Ade',
			unit: 'litres',
			goal: 2,
			counts: scaled(month(70, [0, 4, -4, 3, 0, -3, 5, 2, -2, 1]), 0.1),
			avatarUrl: portrait('#f7e0bf', '#7a5230')
		}
	]);

	// Two people on their own goals, and Wren — whose bound tracker has been
	// DELETED, so they have no days in the window and no goal of their own. Still
	// a member of the comparison. The chart stays in fraction mode for them:
	// vetoing would mean one deletion holds the whole group on the raw axis
	// forever, and there is no line of theirs that a missing goal could
	// mis-position.
	const withDeleted = (() => {
		const base = fractionPayload([
			{
				userId: 'x1',
				label: 'You',
				unit: 'cups',
				goal: 12,
				counts: month(10, [0, 1, -1, 2, 0, -2, 1, 3, 0, -1]),
				avatarUrl: portrait('#f3d8b6', '#8a5a2b')
			},
			{
				userId: 'x2',
				label: 'Sam',
				unit: 'litres',
				goal: 3,
				counts: scaled(month(24, [0, 2, -2, 4, 0, -4, 2, 6, 0, -2], [4]), 0.1)
			}
		]);
		const wren: ComparisonChartSeries = {
			userId: 'x3',
			label: 'Wren',
			avatarUrl: null,
			counts: {},
			typical: 0,
			total: 0,
			aboveAxis: false
		};
		return { ...base, series: [...base.series, wren] };
	})();

	// Everybody counting the same thing, but Noa has set no daily goal — so there
	// is no denominator for their line and the WHOLE chart stays on raw values.
	// You and Kit keep the goals they set; they are simply not what this chart is
	// drawn against.
	const noGoalCounts = { ...noaCounts };
	const mixedGoals: ComparisonChartSeries[] = [
		{
			...person('m1', 'You', youCounts, 8, false, portrait('#f3d8b6', '#8a5a2b')),
			unit: 'glasses',
			goal: 10
		},
		{ ...person('m2', 'Kit', kitCounts, 7), unit: 'glasses', goal: 6 },
		{ ...person('m3', 'Noa', noGoalCounts, 5) }
	];
	const mixedBand: ComparisonBand = robustBand(
		mixedGoals.flatMap((m) => Object.values(m.counts).filter((v) => v > 0))
	);

	const { Story } = defineMeta({
		title: 'Components/ComparisonChart',
		component: ComparisonChart,
		tags: ['autodocs'],
		argTypes: {
			series: { control: 'object', description: 'Accepted members, in the order to list them' },
			band: {
				control: 'object',
				description: 'Server-computed shape; the axis tops out at axisMax'
			},
			outlierPoints: {
				control: 'object',
				description: 'Days above the axis — routed into rails and per-day markers, never flat'
			},
			from: { control: 'text' },
			to: { control: 'text' },
			unit: { control: 'text' },
			target: { control: 'number', description: 'A shared intention, never a threshold' },
			ariaLabel: { control: 'text' },
			class: { control: 'text' }
		},
		args: {
			series: twoFriends,
			band: twoBand,
			from,
			to,
			unit: 'glasses',
			ariaLabel: 'Glasses of water, you and Sam, last 30 days'
		}
	});
</script>

<Story name="Two friends">
	{#snippet template(args)}
		<!-- The everyday case: both people's ordinary days on one honest scale,
		     each line ending in its owner's face. You have a photo, Sam has an
		     initial, and the two are the same object at the same size. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Nobody logs every day"
	args={{
		series: sparse,
		band: { center: 8, low: 5, high: 11, axisMax: 13, hasOutliers: false, axis: 'value' },
		ariaLabel: 'Glasses of water, three friends who log now and then, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- THE REGRESSION STORY. Every one of these three logs with gaps, and
		     gaps used to mean no line: a run of one day has no path to draw, so
		     the whole chart came out as loose dots you could not follow. Each
		     person is now one line — solid where their days ran together, a faint
		     dashed bridge where they did not, a dot on every day they logged.
		     Ril's two days a month is the extreme end of it and still reads as a
		     person. If this story ever comes back as scattered dots, the bug is
		     back. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Logged every day"
	args={{
		series: daily,
		band: { center: 8, low: 5, high: 12, axisMax: 14, hasOutliers: false, axis: 'value' },
		ariaLabel: 'Glasses of water, three friends who log daily, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- The other extreme, and the check on the bridges: with nothing absent
		     there is nothing to bridge, so these are three unbroken solid lines
		     and the per-day dots read as texture inside the stroke rather than as
		     clutter on top of it. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="A circle of five"
	args={{
		series: circle,
		band: circleBand,
		ariaLabel: 'Glasses of water across the circle, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Five members, five fixed palette slots, nobody ordered by value. Three
		     photos and two initials, mixed the way a real circle is. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="On a card"
	args={{
		series: circle,
		band: circleBand,
		class: 'h-16',
		ariaLabel: 'Glasses of water across the circle, last 14 days'
	}}
>
	{#snippet template(args)}
		<!-- The compact preview a comparison card renders. Four rem of plot has no
		     room for a legible face on a line, so the faces live only in the strip
		     underneath — which is a decision the chart makes from the height it
		     was given, not a second component. -->
		<div class="w-full max-w-sm rounded-xl border p-3">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Two rails on a card"
	args={{
		series: twoRails,
		band: adeBand,
		outlierPoints: twoRailsOutliers,
		class: 'h-16',
		ariaLabel: 'Glasses of water across four friends, last 14 days'
	}}
>
	{#snippet template(args)}
		<!-- Two off-scale members on a 4rem card. Both rails want 40px of the 64
		     the card has, and with the day rail underneath that leaves the plot a
		     NEGATIVE height — LayerCake does not clamp it, it just hands the scale
		     an inverted range and draws a chart nobody can read. The chart gives
		     the room back to the plot instead and drops the rails; the strip below
		     still says who is above the chart, and their numbers are still in
		     their tooltips. Compare with "Someone who logs more", where the full
		     view has room for the rail and draws it. -->
		<div class="w-full max-w-sm rounded-xl border p-3">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="The whole palette, and past it"
	args={{
		series: bigCircle,
		band: bigCircleBand,
		ariaLabel: 'Glasses of water across a circle of nine, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Nine members: all eight palette slots, then the wrap. Bo shares You's
		     colour — their faces are what tell them apart, which is the whole
		     reason the repeat is allowed to happen. Seven of the nine have no
		     photo, so this is also where the initials fallback has to hold up,
		     and where nine faces have to find room at the ends of nine lines. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Someone who logs more"
	args={{
		series: withAde,
		band: adeBand,
		outlierPoints: adeOutliers,
		ariaLabel: 'Glasses of water, four friends, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Ade's thirty above-axis days collapse into ONE labelled rail, carrying
		     their face at its left end so they are found the same way as anyone
		     else. The axis does not stretch to 23, so everyone else stays legible. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="One unusual day"
	args={{
		series: fatFinger,
		band: fatFingerBand,
		outlierPoints: fatFingerOutliers,
		ariaLabel: 'Glasses of water, you and Sam, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Sam's ordinary day fits, so their 60 is clamped at the ceiling with
		     the real number printed — visible, but not setting the scale. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story name="With a shared goal" args={{ target: 8 }}>
	{#snippet template(args)}
		<!-- A dashed line the group chose together, labelled so it can't be read
		     as the band's centre. Nobody fails it. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Only you so far"
	args={{
		series: [person('u1', 'You', youCounts, 8, false, portrait('#f3d8b6', '#8a5a2b'))],
		ariaLabel: 'Glasses of water, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Bound, but nobody else has picked a tracker yet. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Bound but nothing logged"
	args={{
		series: [person('u1', 'You', {}, 0), person('u2', 'Sam', {}, 0)],
		band: { center: 0, low: 0, high: 0, axisMax: 1, hasOutliers: false, axis: 'value' },
		ariaLabel: 'Glasses of water, you and Sam, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Both in, neither has logged a day. Warm, not a failure. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Everyone's own day, everyone's own unit"
	args={{
		series: ownDay.series,
		band: ownDay.band,
		unit: undefined,
		ariaLabel: 'Water, three friends measuring it three different ways, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Cups, litres and minutes on one chart. Nothing was converted into
		     anything: each line is drawn against its OWN owner's daily goal, so
		     finishing your day is the same height for all three and the "goal" line
		     is the one thing they share. Every number anyone can actually READ —
		     the tooltips, the strip, the description — is still raw and still in
		     the unit its owner counted in.

		     What is deliberately NOT here is the shaded band and the centre line.
		     In raw glasses they say "what most people log", which is an amount. In
		     goal-fractions the same shading would say "how far through their own
		     day most people get", and "my days land below the band" is a
		     characterisation of a person, not a fact about a metric.

		     Nor is there anything at the goal line for the days that cross it. That
		     is the point to check if this ever gains a tick: reward the line and
		     the smallest goal becomes the winning move. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="A group that overshoots"
	args={{
		series: overshoot.series,
		band: overshoot.band,
		unit: undefined,
		ariaLabel: 'Water, three friends who routinely pass their goals, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- THE STORY THAT PROVES THE GOAL LINE MOVES. All three of these people
		     land at roughly twice what they set out to do, every day, and the axis
		     grows to cover what the group ordinarily does — so the goal line sits
		     WELL DOWN the chart here rather than near the top, and the space above
		     it is real days rather than headroom.

		     Read it off `1 / axisMax`; it is 80% only for a group at or under their
		     goals. Pinning it up there instead would mean the axis stopped at 1.25
		     whatever people logged, which clamps and marks every one of these three
		     every single day — a chart of badges. Better a low line and everybody's
		     real shape.

		     Compare the goal line's height against "Everyone's own day": same
		     component, same rule, two very different pictures. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="A day that ran away"
	args={{
		series: runaway.series,
		band: runaway.band,
		outlierPoints: runaway.outlierPoints,
		unit: undefined,
		ariaLabel: 'Water and practice, three friends, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Two different things above the ceiling, drawn two different ways, on an
		     axis with no shared unit at all.

		     Kit's one 140-minute afternoon is a per-day marker pinned at the top —
		     and the number beside the chevron reads "140 min", the amount they
		     actually did, in the unit they did it in. On this axis a bare figure
		     would be ambiguous (the person beside them is counting litres) and a
		     share of their day would be the scoreboard, so it is the raw number and
		     its own unit.

		     Ade's days are not exceptional, they are simply bigger — every one of
		     them clears the axis. Drawn flat that is thirty "beyond the chart"
		     badges aimed at one person; it collapses into ONE rail carrying their
		     real typical, in litres, with their face on it. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="A tracker somebody deleted"
	args={{
		series: withDeleted.series,
		band: withDeleted.band,
		unit: undefined,
		ariaLabel: 'Water, three friends, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Wren's bound tracker is gone, so they have no days in this window and
		     no goal of their own — and they are STILL a member of this comparison:
		     present in the strip, "nothing logged yet" in their tooltip, no line in
		     the plot.

		     What they must not do is drag You and Sam back onto a raw axis where
		     cups and litres cannot both be true. So a member with nothing to draw
		     gets no vote on the mode: a line that does not exist cannot be
		     mis-positioned by a goal that does not exist either.

		     Note the gate can only ever REFUSE fraction mode, never ask for it —
		     the band's stamp is a conjunct. Refusing draws raw numbers on a raw
		     axis, which is merely worse; inventing fraction mode would divide by
		     goals the band was never normalised against, which is wrong. Safe in
		     one direction only, and that is the direction it can move.

		     The hazard underneath is quiet: divide by an absent goal and the NaN
		     reaches a path `d`, which renders as nothing at all with no error
		     anywhere. `toTrack` divides by 1 for a member with no goal, so the
		     guarded answer and the honest one agree — an empty track. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Someone has no goal — back to values"
	args={{
		series: mixedGoals,
		band: mixedBand,
		unit: 'glasses',
		ariaLabel: 'Glasses of water, three friends, last 30 days'
	}}
>
	{#snippet template(args)}
		<!-- Fraction mode is ALL-OR-NOTHING, and this is the nothing. Noa has set
		     no daily goal, so there is no denominator for their line — and rather
		     than drop them so the other two can have a tidier axis, the whole chart
		     goes back to raw values. Nobody is exiled for not having a goal.

		     You and Kit still carry the goals they set (10 and 6); they are simply
		     not what this chart is drawn against, so no per-goal height and no goal
		     line appear. The band and its centre come back, because in raw glasses
		     they mean an amount again.

		     The criterion is resolved server-side (`memberCriterion` in
		     `@pendi/types` is the whole rule), and by the foundation's gate a drawn
		     set that is not unanimous on goals is stamped `axis: 'value'` — which
		     is the payload this story carries. The chart applies the same veto
		     itself, so a payload claiming a fraction axis without a goal for
		     everybody drawable still cannot make it divide by one that is not
		     there. `resolveAxis` in comparison-plot.test.ts is where that is
		     pinned. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>

<Story
	name="Nobody yet"
	args={{
		series: [],
		band: { center: 0, low: 0, high: 0, axisMax: 1, hasOutliers: false, axis: 'value' },
		ariaLabel: 'A new comparison with no members yet'
	}}
>
	{#snippet template(args)}
		<!-- The very first state of a new comparison. -->
		<div class="w-full max-w-xl">
			<ComparisonChart {...args} />
		</div>
	{/snippet}
</Story>
