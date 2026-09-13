<script lang="ts">
	/**
	 * Shared footer.
	 *
	 * It carries the full link set on purpose. Every sub-page is one hop from
	 * every other, which is the cheapest internal linking there is: a crawler
	 * that reaches any page reaches all of them, and a reader who landed on a
	 * comparison page can find the audience page that actually describes them.
	 */
	import { APP_URL, DISCORD_URL, PUBLISHER, TESTFLIGHT_URL } from '$lib/site';
	import { AUDIENCES } from '$lib/content/audiences';
	import { RIVALS } from '$lib/content/compare';
</script>

<footer class="mt-8 border-t border-border bg-card/40">
	<div class="mx-auto max-w-6xl px-5 py-12 sm:px-8">
		<div class="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
			<div>
				<p class="text-sm font-medium">Pendi</p>
				<ul class="mt-3 space-y-2 text-sm text-muted-foreground">
					<li><a class="hover:text-foreground" href="/#features">What it does</a></li>
					<li><a class="hover:text-foreground" href="/#how">How it works</a></li>
					<li><a class="hover:text-foreground" href="/#demo">Demo video</a></li>
					<li><a class="hover:text-foreground" href="/faq">FAQ</a></li>
				</ul>
			</div>

			<div>
				<p class="text-sm font-medium">Built for</p>
				<ul class="mt-3 space-y-2 text-sm text-muted-foreground">
					{#each AUDIENCES as a (a.slug)}
						<li><a class="hover:text-foreground" href="/for/{a.slug}">{a.short}</a></li>
					{/each}
				</ul>
			</div>

			<div class="lg:col-span-2">
				<p class="text-sm font-medium">
					<a class="hover:text-foreground" href="/compare">Compared with</a>
				</p>
				<ul class="mt-3 grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
					{#each RIVALS as r (r.slug)}
						<li>
							<a class="hover:text-foreground" href="/compare/{r.slug}">Pendi vs {r.short}</a>
						</li>
					{/each}
				</ul>
			</div>
		</div>

		<div
			class="mt-10 flex flex-col items-start justify-between gap-3 border-t border-border pt-6 text-sm text-muted-foreground sm:flex-row sm:items-center"
		>
			<p>
				<span class="font-display font-semibold text-foreground">Pendi</span>, made with warmth, an
				<a
					href={PUBLISHER.url}
					target="_blank"
					rel="noreferrer"
					class="font-medium text-foreground underline-offset-4 hover:underline">{PUBLISHER.name}</a
				> product.
			</p>
			<nav class="flex items-center gap-4" aria-label="Legal and community">
				<a
					href="/support"
					class="underline-offset-4 transition-colors hover:text-foreground hover:underline"
					>Support</a
				>
				<a
					href={TESTFLIGHT_URL}
					target="_blank"
					rel="noreferrer"
					class="underline-offset-4 transition-colors hover:text-foreground hover:underline"
					>iOS beta</a
				>
				<a
					href={DISCORD_URL}
					target="_blank"
					rel="noreferrer"
					class="underline-offset-4 transition-colors hover:text-foreground hover:underline"
					>Discord</a
				>
				<a
					href="{APP_URL}/privacy"
					class="underline-offset-4 transition-colors hover:text-foreground hover:underline"
					>Privacy</a
				>
				<a
					href="{APP_URL}/terms"
					class="underline-offset-4 transition-colors hover:text-foreground hover:underline"
					>Terms</a
				>
			</nav>
		</div>
	</div>
</footer>
