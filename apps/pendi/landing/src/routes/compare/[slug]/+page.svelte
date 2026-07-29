<script lang="ts">
	import Seo from '$lib/seo/Seo.svelte';
	import CompareTable from '$lib/CompareTable.svelte';
	import InferenceSteps from '$lib/InferenceSteps.svelte';
	import FaqList from '$lib/FaqList.svelte';
	import { reveal } from '$lib/reveal';
	import { APP_URL, COMPARISON_CHECKED } from '$lib/site';
	import { RIVALS } from '$lib/content/compare';
	import {
		organization,
		website,
		softwareApplication,
		webPage,
		faqPage,
		breadcrumbs
	} from '$lib/seo/schema';

	let { data } = $props();
	const r = $derived(data.rival);
	const path = $derived(`/compare/${r.slug}`);
	const others = $derived(RIVALS.filter((x) => x.slug !== r.slug));
</script>

<Seo
	title={r.title}
	description={r.description}
	{path}
	nodes={[
		organization(),
		website(),
		softwareApplication(),
		webPage({ path, title: r.title, description: r.description, modified: COMPARISON_CHECKED }),
		faqPage(path, r.faq),
		breadcrumbs([
			{ name: 'Pendi', path: '/' },
			{ name: 'Compare', path: '/compare' },
			{ name: `vs ${r.short}`, path }
		])
	]}
/>

<main class="mx-auto max-w-5xl px-5 py-14 sm:px-8 sm:py-20">
	<nav aria-label="Breadcrumb" class="text-sm text-muted-foreground">
		<a class="hover:text-foreground" href="/">Pendi</a>
		<span aria-hidden="true" class="px-1.5">/</span>
		<a class="hover:text-foreground" href="/compare">Compare</a>
		<span aria-hidden="true" class="px-1.5">/</span>
		<span class="text-foreground">vs {r.short}</span>
	</nav>

	<h1
		use:reveal
		class="mt-5 font-display text-4xl leading-[1.06] font-semibold tracking-tight text-balance sm:text-5xl"
	>
		Pendi vs {r.name}
	</h1>
	<p use:reveal={80} class="mt-5 max-w-3xl text-lg leading-relaxed text-muted-foreground">
		{r.fair}
	</p>

	<!-- ── The table ─────────────────────────────────────────────────────── -->
	<section class="mt-14">
		<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
			Capability by capability
		</h2>
		<div use:reveal={80} class="mt-6">
			<CompareTable rows={r.rows} rivalName={r.name} />
		</div>
	</section>

	<!-- ── The worked example ────────────────────────────────────────────── -->
	<section class="mt-14">
		<p use:reveal class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
			The part a feature table cannot show
		</p>
		<div use:reveal={80} class="mt-4">
			<InferenceSteps inference={r.inference} rivalName={r.name} />
		</div>
	</section>

	<!-- ── Where they win ────────────────────────────────────────────────── -->
	<section class="mt-14">
		<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
			What {r.name} does better
		</h2>
		<ul use:reveal={80} class="mt-6 space-y-3">
			{#each r.betterThere as b (b)}
				<li
					class="rounded-xl border border-border bg-card/70 p-4 text-sm leading-relaxed text-muted-foreground"
				>
					{b}
				</li>
			{/each}
		</ul>
	</section>

	<!-- ── FAQ ───────────────────────────────────────────────────────────── -->
	<section class="mt-14">
		<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
			Questions
		</h2>
		<div use:reveal={80} class="mt-6">
			<FaqList items={r.faq} collapsible={false} />
		</div>
	</section>

	<!-- ── CTA ───────────────────────────────────────────────────────────── -->
	<section
		use:reveal
		class="mt-14 flex flex-col items-start gap-4 rounded-2xl border border-primary/30 bg-card p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8"
	>
		<div>
			<h2 class="font-display text-xl font-semibold">Try it against your own week.</h2>
			<p class="mt-1.5 text-sm text-muted-foreground">
				Free to start, no card, and the whole scheduling engine runs with no AI configured.
			</p>
		</div>
		<a
			href={APP_URL}
			class="shrink-0 rounded-full bg-primary px-6 py-3 font-medium text-primary-foreground shadow-[0_12px_32px_-12px_var(--primary)] transition-transform hover:scale-[1.03] active:scale-[0.98]"
		>
			Open Pendi
		</a>
	</section>

	<!-- ── Sideways links ────────────────────────────────────────────────── -->
	<section class="mt-14 border-t border-border pt-8">
		<p class="text-sm text-muted-foreground">Other comparisons</p>
		<ul class="mt-3 flex flex-wrap gap-2">
			{#each others as o (o.slug)}
				<li>
					<a
						href="/compare/{o.slug}"
						class="inline-block rounded-full border border-border bg-card px-4 py-2 text-sm transition-colors hover:border-primary/40 hover:bg-muted"
					>
						vs {o.short}
					</a>
				</li>
			{/each}
		</ul>
		<p class="mt-6 text-xs leading-relaxed text-muted-foreground">
			Claims about {r.name} describe what it documents publicly, checked on {COMPARISON_CHECKED}.
			Features and prices change, and prices vary by region and app store. Corrections are welcome
			in the Discord.
		</p>
	</section>
</main>
