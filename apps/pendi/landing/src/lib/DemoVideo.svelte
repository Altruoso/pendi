<script lang="ts">
	/**
	 * Click-to-load YouTube embed.
	 *
	 * A bare <iframe> costs ~1 MB of player JS, several third-party connections
	 * and a chunk of main-thread time on EVERY page load, whether or not anyone
	 * watches, which would undo the LCP and caching work the landing just had
	 * done to it. So the page ships a poster and mounts the real iframe only on
	 * click, and the poster is served from our own origin (AVIF/WebP, hashed by
	 * nginx's asset rule) instead of hotlinking i.ytimg.com.
	 *
	 * youtube-nocookie.com is the privacy-preserving host: no tracking cookie is
	 * set until playback actually starts, which (since nothing loads until the
	 * click) means never, for anyone who doesn't press play.
	 */
	// Imported rather than referenced from static/ so Vite content-hashes them
	// into _app/immutable/, where nginx already serves `max-age=31536000,
	// immutable`. Out of static/ they kept their filenames, so the cache had to
	// be capped at a week in case the bytes behind a name ever changed, and
	// replacing one in place needed a CDN purge to be visible. A hash in the
	// filename makes both problems go away: new bytes mean a new URL.
	import posterAvif from '$lib/assets/demo-poster.avif?url';
	import posterAvif960 from '$lib/assets/demo-poster-960w.avif?url';
	import posterAvif640 from '$lib/assets/demo-poster-640w.avif?url';
	import posterWebp from '$lib/assets/demo-poster.webp?url';
	import posterWebp960 from '$lib/assets/demo-poster-960w.webp?url';
	import posterWebp640 from '$lib/assets/demo-poster-640w.webp?url';

	let { id, title }: { id: string; title: string } = $props();

	let playing = $state(false);
</script>

<div
	class="relative aspect-video overflow-hidden rounded-2xl border border-border bg-card shadow-[0_18px_48px_-24px_oklch(0.3_0.05_55/0.4)]"
>
	{#if playing}
		<!-- autoplay=1 because the click WAS the play intent; without it the user
		     would have to press play a second time. -->
		<iframe
			class="absolute inset-0 h-full w-full"
			src="https://www.youtube-nocookie.com/embed/{id}?autoplay=1&rel=0"
			{title}
			allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
			referrerpolicy="strict-origin-when-cross-origin"
			allowfullscreen
		></iframe>
	{:else}
		<button
			type="button"
			onclick={() => (playing = true)}
			class="group focus-visible:ring-ring absolute inset-0 h-full w-full cursor-pointer focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
		>
			<picture>
				<!-- 960w exists because the gap between 640 and 1280 was doing real
				     damage: a 648px-wide box on any display denser than 1x needs more
				     than 640 CSS px of pixels, so it jumped straight to the 1280w file
				     and downloaded roughly twice the bytes it could use. -->
				<source
					type="image/avif"
					srcset="{posterAvif640} 640w, {posterAvif960} 960w, {posterAvif} 1280w"
					sizes="(min-width: 1152px) 1088px, calc(100vw - 2.5rem)"
				/>
				<source
					type="image/webp"
					srcset="{posterWebp640} 640w, {posterWebp960} 960w, {posterWebp} 1280w"
					sizes="(min-width: 1152px) 1088px, calc(100vw - 2.5rem)"
				/>
				<img
					src={posterWebp}
					alt=""
					width="1280"
					height="720"
					loading="lazy"
					decoding="async"
					class="absolute inset-0 h-full w-full object-cover"
				/>
			</picture>

			<!-- Scrim: lifts the play control off a busy screen-recording frame and
			     keeps its contrast predictable whatever the poster happens to show. -->
			<span
				class="absolute inset-0 bg-[oklch(0.2_0.02_60/0.35)] transition-colors group-hover:bg-[oklch(0.2_0.02_60/0.2)]"
				aria-hidden="true"
			></span>

			<span
				class="absolute top-1/2 left-1/2 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_12px_32px_-8px_oklch(0.2_0.02_60/0.6)] transition-transform group-hover:scale-110 group-active:scale-95 sm:size-20"
				aria-hidden="true"
			>
				<!-- Optically centred: a triangle's visual centre sits left of its
				     bounding box, so nudge it right rather than leaving it looking off. -->
				<svg viewBox="0 0 24 24" fill="currentColor" class="ml-1 size-7 sm:size-8">
					<path d="M8 5v14l11-7z" />
				</svg>
			</span>

			<span class="sr-only">Play the video: {title}</span>
		</button>
	{/if}
</div>
