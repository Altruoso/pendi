<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ThemeBackground, {
		type ThemeBackgroundMask,
		type ThemeBackgroundMedia
	} from '$lib/components/theme-background.svelte';

	// Self-contained demo artwork: soft gradient "sky" scenes as SVG data URIs,
	// standing in for the user-picked photos the app resolves from the library.
	function scene(top: string, mid: string, bottom: string, glow: string): string {
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900">' +
			'<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">' +
			`<stop offset="0" stop-color="${top}"/>` +
			`<stop offset="0.55" stop-color="${mid}"/>` +
			`<stop offset="1" stop-color="${bottom}"/>` +
			'</linearGradient></defs>' +
			'<rect width="1600" height="900" fill="url(#sky)"/>' +
			`<circle cx="1180" cy="620" r="220" fill="${glow}" fill-opacity="0.4"/>` +
			'</svg>';
		return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
	}

	const SCENES: ThemeBackgroundMedia[] = [
		{ url: scene('#f7dfc2', '#eeb488', '#c97b57', '#fff3dd') },
		{ url: scene('#dfe9d6', '#adc79d', '#71936f', '#f4f9ec') },
		{ url: scene('#3a3357', '#6b5680', '#c98a6b', '#f2d7b0') }
	];

	/** A soft warm veil that keeps ink readable over bright photos. */
	const LINEN_MASK: ThemeBackgroundMask = { h: 45, s: 45, l: 96, opacity: 30 };
	/** A heavier charcoal veil for a much quieter backdrop. */
	const CHARCOAL_MASK: ThemeBackgroundMask = { h: 40, s: 15, l: 14, opacity: 45 };

	const { Story } = defineMeta({
		title: 'Components/ThemeBackground',
		component: ThemeBackground,
		tags: ['autodocs'],
		parameters: {
			layout: 'fullscreen',
			// The component is a fixed, full-viewport, negative-z layer; isolate each
			// docs story in its own iframe so the layers cannot stack on one page.
			docs: {
				story: { inline: false, iframeHeight: 420 },
				description: {
					component:
						'The app-wide theme background: a fixed full-viewport layer stack pinned behind all content. The theme token surface is always the bottom layer, the picked image (or ambient video) covers it, and a static HSL legibility mask sits on top. Purely props-driven; the app resolves library ids and owns the rotation clock, and a `media` change simply runs the chosen transition. It never touches `data-theme`; flip the global theme toolbar and the token surface underneath follows.'
				}
			}
		},
		argTypes: {
			media: {
				control: 'object',
				description:
					'The current slide `{ url, isVideo? }`, already resolved to a renderable url; null renders nothing so the theme surface shows.'
			},
			mask: {
				control: 'object',
				description: 'The legibility tint over the image: `{ h, s, l, opacity }`, user-tuned.'
			},
			imageOpacity: {
				control: { type: 'range', min: 0, max: 100, step: 5 },
				description: 'Image opacity over the theme surface, 0-100; lower is quieter.'
			},
			transition: {
				control: 'select',
				options: ['none', 'fade', 'slide', 'zoom'],
				description: 'How a media change animates in; static under prefers-reduced-motion.'
			}
		},
		args: {
			media: SCENES[0],
			mask: LINEN_MASK,
			imageOpacity: 100,
			transition: 'fade'
		}
	});
</script>

<script lang="ts">
	import { Button } from '$lib/components/ui/button/index.js';

	let sceneIndex = $state(0);
</script>

<!-- Args-driven render: the background behind a sample of foreground content. -->
{#snippet still(args: Record<string, unknown>)}
	<!-- eslint-disable-next-line @typescript-eslint/no-explicit-any -->
	<ThemeBackground {...args as any} />
	<div class="relative z-0 flex min-h-[400px] items-center justify-center p-6">
		<div class="border-border bg-card/85 max-w-sm rounded-xl border p-6 shadow-sm backdrop-blur">
			<h2 class="text-foreground text-xl font-semibold tracking-tight">Good morning, Rhea</h2>
			<p class="text-muted-foreground mt-1 text-sm leading-relaxed">
				A gentle start: pages, a short walk by the river, then your deep-work block while the light
				is still soft.
			</p>
		</div>
	</div>
{/snippet}

<!-- Rotation demo: a button swaps the slide so the transition actually runs. -->
<!-- The rotation template drives `media` itself (the button cycles SCENES), so
     that control is hidden on the rotation stories via story-level argTypes;
     the rest stay live. (Kept away from the Story tags: a leading HTML comment
     plus an explicit docs description crashes addon-svelte-csf 5.1.2.) -->
{#snippet rotation(args: Record<string, unknown>)}
	<!-- eslint-disable-next-line @typescript-eslint/no-explicit-any -->
	<ThemeBackground {...args as any} media={SCENES[sceneIndex % SCENES.length]} />
	<div class="relative z-0 flex min-h-[400px] flex-col items-center justify-center gap-4 p-6">
		<div
			class="border-border bg-card/85 max-w-sm rounded-xl border p-6 text-center shadow-sm backdrop-blur"
		>
			<h2 class="text-foreground text-lg font-semibold tracking-tight">Today, gently</h2>
			<p class="text-muted-foreground mt-1 text-sm">
				The backdrop rotates on the app's clock; here, on this button.
			</p>
		</div>
		<Button variant="secondary" onclick={() => (sceneIndex += 1)}>Next scene</Button>
	</div>
{/snippet}

<Story name="Default" template={still} />

<Story
	name="Fade rotation"
	args={{ transition: 'fade' }}
	argTypes={{ media: { table: { disable: true } } }}
	template={rotation}
	parameters={{
		docs: { description: { story: 'A media change cross-fades, the default transition.' } }
	}}
/>

<Story
	name="Slide rotation"
	args={{ transition: 'slide' }}
	argTypes={{ media: { table: { disable: true } } }}
	template={rotation}
	parameters={{
		docs: {
			description: {
				story:
					'The incoming slide travels in horizontally; transform plus opacity only, so it stays on the compositor.'
			}
		}
	}}
/>

<Story
	name="Zoom rotation"
	args={{ transition: 'zoom' }}
	argTypes={{ media: { table: { disable: true } } }}
	template={rotation}
	parameters={{
		docs: {
			description: {
				story:
					'The incoming slide settles from 1.06 to 1, never below 1, so a cover image cannot reveal its edges.'
			}
		}
	}}
/>

<Story
	name="Instant swap"
	args={{ transition: 'none' }}
	argTypes={{ media: { table: { disable: true } } }}
	template={rotation}
	parameters={{
		docs: {
			description: {
				story:
					'`transition: "none"` swaps slides with no animation, matching prefers-reduced-motion behavior.'
			}
		}
	}}
/>

<Story
	name="Quieter image"
	args={{ media: SCENES[2], mask: CHARCOAL_MASK, imageOpacity: 45 }}
	template={still}
	parameters={{
		docs: {
			description: {
				story:
					'A lower `imageOpacity` plus a heavier mask pulls the artwork back toward the theme surface for maximum legibility.'
			}
		}
	}}
/>

<Story
	name="Theme surface only"
	args={{ media: null }}
	template={still}
	parameters={{
		docs: {
			description: {
				story:
					'With `media` null the component renders nothing at all and the theme token surface stands alone. Flip the theme toolbar; the component never sets `data-theme` itself.'
			}
		}
	}}
/>

<Story
	name="Ambient video"
	args={{ media: { url: 'data:video/mp4;base64,AAAA', isVideo: true }, imageOpacity: 90 }}
	template={still}
	parameters={{
		docs: {
			description: {
				story:
					'With `media.isVideo` the slide mounts as a muted looping video that pauses while the tab is hidden and never autoplays under prefers-reduced-motion. The url here is a tiny placeholder that can never decode a frame, so this story only exercises the video mount path, not playback; the theme surface shows through the empty element. In the app the url is a real library-resolved clip.'
			}
		}
	}}
/>
