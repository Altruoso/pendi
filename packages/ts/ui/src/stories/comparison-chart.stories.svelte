<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ComparisonChart, {
		type ComparisonChartSeries
	} from '$lib/components/comparison-chart.svelte';
	import type { ComparisonBand, ComparisonOutlierPoint } from '@pendi/types';
	import { getLocalTimeZone, today } from '@internationalized/date';

	const tz = getLocalTimeZone();
	const to = today(tz).toString();
	const from = today(tz).subtract({ days: 29 }).toString();
	const dayAt = (i: number) =>
		today(tz)
			.subtract({ days: 29 - i })
			.toString();

	/** A believable month: a value most days, a couple of days simply not
	 *  logged (absent, never zero — the line breaks there). */
	const month = (base: number, jitter: number[], skip: number[] = []): Record<string, number> => {
		const counts: Record<string, number> = {};
		for (let i = 0; i < 30; i++) {
			if (skip.includes(i)) continue;
			counts[dayAt(i)] = Math.max(1, base + jitter[i % jitter.length]);
		}
		return counts;
	};

	const sum = (c: Record<string, number>) => Object.values(c).reduce((n, v) => n + v, 0);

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
		aboveAxis = false
	): ComparisonChartSeries => ({
		userId,
		label,
		counts,
		typical,
		total: sum(counts),
		aboveAxis
	});

	// Two friends on a metric they both log most days.
	const twoFriends = [person('u1', 'You', youCounts, 8), person('u2', 'Sam', samCounts, 6)];
	const twoBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 13,
		hasOutliers: false
	};

	// Five people in a circle — the palette's fixed order, all distinct.
	const circle = [
		...twoFriends,
		person('u3', 'Ril', rilCounts, 9),
		person('u4', 'Noa', noaCounts, 5),
		person('u5', 'Kit', kitCounts, 7)
	];
	const circleBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 14,
		hasOutliers: false
	};

	// NINE people — the only fixture that exercises the whole palette. Slots 0–7
	// are the eight fixed hues; the ninth member wraps back to slot 0 and shares
	// a colour with the first, which is deliberate and visible here rather than
	// discovered in production. It is survivable because the legend names
	// everybody: colour is never the sole carrier of identity.
	const bigCircle = ['You', 'Sam', 'Ril', 'Noa', 'Kit', 'Ari', 'Wren', 'Tam', 'Bo'].map(
		(label, i) =>
			person(
				`b${i}`,
				label,
				// A different base per person so nine lines stay tellable apart, and
				// a couple of un-logged days scattered through so the gaps show.
				month(4 + i, [0, 1, -1, 2, 0, -2, 1, 3, 0, -1], i % 3 === 0 ? [6 + i, 19 - i] : []),
				4 + i
			)
	);
	const bigCircleBand: ComparisonBand = {
		center: 8,
		low: 4,
		high: 13,
		axisMax: 16,
		hasOutliers: false
	};

	// Ade logs about twenty a day among people logging seven. Their `typical`
	// is above the axis, so they are ONE rail — not thirty badges.
	const adeCounts = month(20, [0, 2, -2, 1, 3, -1, 0, 2, -3, 1]);
	const withAde = [
		...twoFriends,
		person('u6', 'Ade', adeCounts, 20, true),
		person('u3', 'Ril', rilCounts, 9)
	];
	const adeBand: ComparisonBand = { center: 7, low: 4, high: 11, axisMax: 14, hasOutliers: true };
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
	const fatFinger = [person('u1', 'You', youCounts, 8), person('u2', 'Sam', fatFingerCounts, 6)];
	const fatFingerBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 13,
		hasOutliers: true
	};
	const fatFingerOutliers: ComparisonOutlierPoint[] = [{ userId: 'u2', day: dayAt(17), value: 60 }];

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
		<!-- The everyday case: both people's ordinary days on one honest scale. -->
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
		<!-- Five members, five fixed palette slots, nobody ordered by value. -->
		<div class="w-full max-w-xl">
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
		     colour — the legend is what tells them apart, which is the whole
		     reason the repeat is allowed to happen. -->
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
		<!-- Ade's thirty above-axis days collapse into ONE labelled rail. The
		     axis does not stretch to 23, so everyone else stays legible. -->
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
		series: [person('u1', 'You', youCounts, 8)],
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
		band: { center: 0, low: 0, high: 0, axisMax: 1, hasOutliers: false },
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
	name="Nobody yet"
	args={{
		series: [],
		band: { center: 0, low: 0, high: 0, axisMax: 1, hasOutliers: false },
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
