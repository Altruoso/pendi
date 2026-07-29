<script lang="ts">
	import Seo from '$lib/seo/Seo.svelte';
	import { reveal } from '$lib/reveal';
	import { COMPARISON_CHECKED } from '$lib/site';
	import { RIVALS } from '$lib/content/compare';
	import { AUDIENCES } from '$lib/content/audiences';
	import {
		organization,
		website,
		softwareApplication,
		webPage,
		itemList,
		breadcrumbs
	} from '$lib/seo/schema';

	const title = 'Pendi compared with the planners you already use';
	const description =
		'Capability tables for Pendi against Tiimo, Motion, Sunsama, Reclaim.ai, Structured, Google Calendar, Apple Calendar and Notion, including the rows each of them wins.';
</script>

<Seo
	{title}
	{description}
	path="/compare"
	nodes={[
		organization(),
		website(),
		softwareApplication(),
		webPage({ path: '/compare', title, description, modified: COMPARISON_CHECKED }),
		itemList(
			'Pendi compared with other planners and calendars',
			RIVALS.map((r) => ({ name: `Pendi vs ${r.name}`, path: `/compare/${r.slug}` }))
		),
		breadcrumbs([
			{ name: 'Pendi', path: '/' },
			{ name: 'Compare', path: '/compare' }
		])
	]}
/>

<main class="mx-auto max-w-5xl px-5 py-14 sm:px-8 sm:py-20">
	<nav aria-label="Breadcrumb" class="text-sm text-muted-foreground">
		<a class="hover:text-foreground" href="/">Pendi</a>
		<span aria-hidden="true" class="px-1.5">/</span>
		<span class="text-foreground">Compare</span>
	</nav>

	<h1
		use:reveal
		class="mt-5 font-display text-4xl leading-[1.06] font-semibold tracking-tight text-balance sm:text-5xl"
	>
		Compared, including the rows we lose.
	</h1>
	<p use:reveal={80} class="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">
		Every page below lays out the same three things: a capability table, one worked example of a
		placement decision with the actual arithmetic behind it, and a plain list of what the other
		product does better. Pendi is in early access and several of these are mature products with
		years of polish, so the third section is not a formality.
	</p>

	<ul use:reveal={140} class="mt-10 grid gap-4 sm:grid-cols-2">
		{#each RIVALS as r (r.slug)}
			<li>
				<a
					href="/compare/{r.slug}"
					class="flex h-full flex-col rounded-2xl border border-border bg-card p-6 transition-all hover:-translate-y-1 hover:border-primary/40 hover:shadow-[0_18px_48px_-24px_oklch(0.3_0.05_55/0.4)]"
				>
					<h2 class="font-display text-xl font-semibold">Pendi vs {r.name}</h2>
					<p class="mt-2 text-sm leading-relaxed text-muted-foreground">{r.what}</p>
					<p class="mt-4 text-sm font-medium text-primary-strong">
						{r.inference.title}
					</p>
				</a>
			</li>
		{/each}
	</ul>

	<section class="mt-16">
		<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
			Or read the version written for you
		</h2>
		<ul use:reveal={80} class="mt-5 flex flex-wrap gap-2">
			{#each AUDIENCES as a (a.slug)}
				<li>
					<a
						href="/for/{a.slug}"
						class="inline-block rounded-full border border-border bg-card px-4 py-2 text-sm transition-colors hover:border-primary/40 hover:bg-muted"
					>
						{a.short}
					</a>
				</li>
			{/each}
		</ul>
	</section>

	<p
		use:reveal
		class="mt-14 border-t border-border pt-6 text-xs leading-relaxed text-muted-foreground"
	>
		Claims about other products describe what those products document publicly, checked on {COMPARISON_CHECKED}.
		Features and prices change, and prices in particular vary by region and app store. If something
		here is out of date or wrong, tell us in the Discord and it gets corrected.
	</p>
</main>
