<script lang="ts">
	// The Pendi mark: a pendulum with a face. Drawn inline (rather than as an <img>)
	// so callers can animate the parts — the bar and bob swing together about the
	// pivot, the eyes blink, the motion lines trail the swing.
	//
	// Geometry comes from assets/raw/*.svg, which all share viewBox "0 0 1024 1000".
	// Keep this in sync with those files; they are the source the icon pipeline uses.

	type Align = 'icon' | 'bob-center';

	let {
		size = 160,
		align = 'icon',
		swing = 0,
		blink = false,
		motionLines = true,
		face = true,
		capBar,
		class: className = '',
		...rest
	}: {
		size?: number | string;
		/** `bob-center` re-frames the viewBox so the bob sits dead centre — use when
		 *  the mark has to land on a point something else animated into. */
		align?: Align;
		/** Swing angle in degrees about the pivot. Positive swings the bob right. */
		swing?: number;
		blink?: boolean;
		motionLines?: boolean;
		face?: boolean;
		/** Finish the bar with a rounded cap inside the frame instead of letting the
		 *  viewBox saw it off. On the app tile the bar running off a hard edge is
		 *  correct — there is a tile boundary to run off. Floating on a page there is
		 *  no boundary, so the crop reads as a broken graphic. Defaults on for
		 *  `bob-center` (the floating use) and off for `icon` (the tile use). */
		capBar?: boolean;
		class?: string;
		[key: string]: unknown;
	} = $props();

	// Bob centre, averaged across the two offset ellipses that make the double-outline.
	const BOB_X = 556.65;
	const BOB_Y = 564.37;

	// The bar's axis extended past the top of the canvas. Rotating the pendulum group
	// about this point swings bar and bob as one rigid body, the way a pendulum moves.
	const PIVOT_X = 100;
	const PIVOT_Y = -260;

	// Sized to leave room above the bob for a full-length capped arm. At 1100 the
	// capped bar had nowhere to go and read as a stubby lollipop; 1500 gives the
	// arm its proper proportion, with the mark rendered larger to compensate so the
	// bob lands at the same on-screen size.
	const BOB_CENTER_BOX = 1500;

	const viewBoxTop = $derived(align === 'bob-center' ? BOB_Y - BOB_CENTER_BOX / 2 : 0);

	const viewBox = $derived(
		align === 'bob-center'
			? `${BOB_X - BOB_CENTER_BOX / 2} ${viewBoxTop} ${BOB_CENTER_BOX} ${BOB_CENTER_BOX}`
			: '0 0 1024 1000'
	);

	const capped = $derived(capBar ?? align === 'bob-center');

	// The capped bar redraws the two offset parallelograms from assets/raw/bar.svg as
	// round-capped strokes along the same centrelines, so the silhouette and the
	// double-outline offset are unchanged — it just ends in a dome instead of a
	// sawn edge. Both parallelograms are ~253 units wide with near-perpendicular end
	// edges, which is why a stroke reproduces them exactly.
	//
	// An earlier attempt feathered the bar to transparent instead. That fails on dark
	// themes: a transparent bar shows whatever sits behind it, so the backdrop ring
	// read straight through as a dirty band. An opaque cap has no background to leak.
	const BAR_W = 252.8;
	const BAR_INK = 12.5;
	// Round caps overhang by half the stroke width along the axis, so the endpoints
	// sit well below the frame edge to keep the dome fully inside the viewBox.
	const BAR = [
		{ fill: '#f7aa10', x1: 134.8, y1: -50, x2: 430.57, y2: 464.07 },
		{ fill: '#f5cb25', x1: 194.8, y1: -41, x2: 477.19, y2: 449.75 }
	];
</script>

<svg
	{viewBox}
	width={size}
	height={size}
	class={className}
	fill="none"
	role="img"
	aria-label="Pendi"
	{...rest}
>
	<g
		class="pendi-mark__pendulum"
		style="transform: rotate({swing}deg); transform-origin: {PIVOT_X}px {PIVOT_Y}px;"
	>
		{#if motionLines}
			<g class="pendi-mark__motion" style="opacity: {Math.min(1, Math.abs(swing) / 5)};">
				<path
					d="M78.417,888.854c178.95,33.942 222.845,-95.144 222.845,-95.144"
					style="fill:none;stroke:#3c372f;stroke-width:12.5px;stroke-linecap:round;stroke-linejoin:round;"
				/>
				<path
					d="M49.151,827.579c178.95,33.942 222.845,-95.144 222.845,-95.144"
					style="fill:none;stroke:#3c372f;stroke-width:12.5px;stroke-linecap:round;stroke-linejoin:round;"
				/>
			</g>
		{/if}

		<g style="stroke-linecap:round;stroke-linejoin:round;stroke-miterlimit:1.5;">
			<!-- Bar -->
			{#if capped}
				{#each BAR as seg (seg.fill)}
					<line
						x1={seg.x1}
						y1={seg.y1}
						x2={seg.x2}
						y2={seg.y2}
						stroke="#3c372f"
						stroke-width={BAR_W + BAR_INK * 2}
						stroke-linecap="round"
					/>
					<line
						x1={seg.x1}
						y1={seg.y1}
						x2={seg.x2}
						y2={seg.y2}
						stroke={seg.fill}
						stroke-width={BAR_W}
						stroke-linecap="round"
					/>
				{/each}
			{:else}
				<path
					d="M173.533,-236.115l367.754,639.185l-221.437,122.003l-367.754,-639.185l221.437,-122.003Z"
					style="fill:#f7aa10;stroke:#3c372f;stroke-width:12.5px;"
				/>
				<path
					d="M233.568,-227.124l354.342,615.874l-221.437,122.003l-354.342,-615.874l221.437,-122.003Z"
					style="fill:#f5cb25;stroke:#3c372f;stroke-width:12.5px;"
				/>
			{/if}
			<!-- Bob -->
			<ellipse
				cx="536.575"
				cy="577.024"
				rx="284.327"
				ry="287.226"
				style="fill:#f7aa10;stroke:#3c372f;stroke-width:12.5px;"
			/>
			<ellipse
				cx="576.731"
				cy="551.715"
				rx="284.327"
				ry="287.226"
				style="fill:#f5cb25;stroke:#3c372f;stroke-width:12.5px;"
			/>
		</g>

		{#if face}
			<g class="pendi-mark__face" style="stroke-linejoin:round;stroke-miterlimit:2;">
				<!-- Mouth -->
				<g style="stroke-linecap:round;stroke-miterlimit:1.5;">
					<path
						d="M704.709,519.125c27.716,21.03 43.716,54.269 39.269,89.363c-6.876,54.264 -60.051,92.544 -118.672,85.431c-47.494,-5.763 -84.085,-39.567 -92.607,-81.05l172.01,-93.743Z"
						style="fill:#560200;stroke:#3c372f;stroke-width:12.5px;"
					/>
					<path
						d="M706.584,522.571l15.692,27.278l-172.816,95.197l-15.692,-27.278l172.816,-95.197Z"
						style="fill:#d9f6ff;stroke:#3c372f;stroke-width:12.5px;"
					/>
					<path
						d="M725.943,649.569l-66.38,42.941c-5.697,-1.277 -10.114,-4.049 -12.808,-8.037c-8.47,-12.538 1.826,-33.826 22.978,-47.509c21.152,-13.683 45.201,-14.613 53.671,-2.075c2.694,3.988 3.569,9.051 2.539,14.68Z"
						style="fill:#fb444d;stroke:#3c372f;stroke-width:12.5px;"
					/>
				</g>

				<!-- Eyes. Blinking squashes each eye about its own centre, so the
				     catchlights ride the lid down instead of sliding off it. -->
				<g
					class="pendi-mark__eye"
					style="transform: scaleY({blink ? 0.1 : 1}); transform-origin: 480px 495px;"
				>
					<path
						d="M445.488,450.292c0.6,-0.522 1.23,-1.016 1.889,-1.479c16.318,-11.472 44.695,-0.177 63.329,25.206c18.634,25.383 20.514,55.305 4.196,66.776c-16.278,11.443 -44.556,0.233 -63.192,-25.019l28.215,-20.842l-34.437,-44.642Z"
						fill="#3c372f"
					/>
					<path
						d="M488.777,505.451c8.582,-6.033 19.391,-5.699 24.123,0.747c4.732,6.445 1.605,16.576 -6.977,22.609c-8.582,6.033 -19.391,5.699 -24.123,-0.747c-4.732,-6.445 -1.605,-16.576 6.977,-22.609Z"
						fill="#fff"
					/>
					<path
						d="M480.967,450.121c5.483,-3.855 12.133,-3.99 14.841,-0.301c2.708,3.688 0.454,9.812 -5.029,13.667c-5.483,3.855 -12.133,3.99 -14.841,0.301c-2.708,-3.688 -0.454,-9.812 5.029,-13.667Z"
						fill="#fff"
					/>
					<path
						d="M481.021,445.454c3.388,-2.381 7.626,-2.288 9.458,0.209c1.833,2.497 0.57,6.457 -2.817,8.838c-3.388,2.381 -7.626,2.288 -9.458,-0.209c-1.833,-2.497 -0.57,-6.457 2.817,-8.838Z"
						fill="#b7efed"
					/>
				</g>
				<g
					class="pendi-mark__eye"
					style="transform: scaleY({blink ? 0.1 : 1}); transform-origin: 621px 420px;"
				>
					<path
						d="M586.715,374.698c0.6,-0.522 1.23,-1.016 1.889,-1.479c16.318,-11.472 44.695,-0.177 63.329,25.206c18.634,25.383 20.514,55.305 4.196,66.776c-16.278,11.443 -44.556,0.233 -63.192,-25.019l28.215,-20.842l-34.437,-44.642Z"
						fill="#3c372f"
					/>
					<path
						d="M630.005,429.856c8.582,-6.033 19.391,-5.699 24.123,0.747c4.732,6.445 1.605,16.576 -6.977,22.609c-8.582,6.033 -19.391,5.699 -24.123,-0.747c-4.732,-6.445 -1.605,-16.576 6.977,-22.609Z"
						fill="#fff"
					/>
					<path
						d="M622.195,374.527c5.483,-3.855 12.133,-3.99 14.841,-0.301c2.708,3.688 0.454,9.812 -5.029,13.667c-5.483,3.855 -12.133,3.99 -14.841,0.301c-2.708,-3.688 -0.454,-9.812 5.029,-13.667Z"
						fill="#fff"
					/>
					<path
						d="M621.908,369.193c3.388,-2.381 7.626,-2.288 9.458,0.209c1.833,2.497 0.57,6.457 -2.817,8.838c-3.388,2.381 -7.626,2.288 -9.458,-0.209c-1.833,-2.497 -0.57,-6.457 2.817,-8.838Z"
						fill="#b7efed"
					/>
				</g>
			</g>
		{/if}
	</g>
</svg>

<style>
	.pendi-mark__pendulum {
		transition: transform 200ms ease-out;
	}
	.pendi-mark__motion {
		transition: opacity 200ms ease-out;
	}
	.pendi-mark__eye {
		transition: transform 90ms ease-out;
	}

	@media (prefers-reduced-motion: reduce) {
		.pendi-mark__pendulum,
		.pendi-mark__motion,
		.pendi-mark__eye {
			transition: none;
		}
	}
</style>
