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
		hasOutliers: false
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
		hasOutliers: false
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
		hasOutliers: false
	};

	// Ade logs about twenty a day among people logging seven. Their `typical`
	// is above the axis, so they are ONE rail — not thirty badges.
	const adeCounts = month(20, [0, 2, -2, 1, 3, -1, 0, 2, -3, 1]);
	const withAde = [
		...twoFriends,
		person('u6', 'Ade', adeCounts, 20, true, portrait('#f7e0bf', '#7a5230')),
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
	const fatFinger = [
		person('u1', 'You', youCounts, 8, false, portrait('#f3d8b6', '#8a5a2b')),
		person('u2', 'Sam', fatFingerCounts, 6)
	];
	const fatFingerBand: ComparisonBand = {
		center: 7,
		low: 4,
		high: 11,
		axisMax: 13,
		hasOutliers: true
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
		band: { center: 8, low: 5, high: 11, axisMax: 13, hasOutliers: false },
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
		band: { center: 8, low: 5, high: 12, axisMax: 14, hasOutliers: false },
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
