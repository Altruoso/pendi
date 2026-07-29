<script lang="ts">
	import Seo from '$lib/seo/Seo.svelte';
	import FaqList from '$lib/FaqList.svelte';
	import { reveal } from '$lib/reveal';
	import { APP_URL } from '$lib/site';
	import { FAQ } from '$lib/content/faq';
	import { AUDIENCES } from '$lib/content/audiences';
	import { organization, website, webPage, faqPage, breadcrumbs } from '$lib/seo/schema';
</script>

<Seo
	title="Pendi FAQ: how it plans, what it costs, your data"
	description="How Pendi computes placement, what runs without AI, what happens when a day falls apart, how health data is handled, and what it costs."
	path="/faq"
	nodes={[
		organization(),
		website(),
		webPage({
			path: '/faq',
			title: 'Pendi FAQ',
			description: 'Answers about how Pendi plans a day, what it costs and how it handles data.'
		}),
		faqPage('/faq', FAQ),
		breadcrumbs([
			{ name: 'Pendi', path: '/' },
			{ name: 'FAQ', path: '/faq' }
		])
	]}
/>

<main class="mx-auto max-w-3xl px-5 py-14 sm:px-8 sm:py-20">
	<nav aria-label="Breadcrumb" class="text-sm text-muted-foreground">
		<a class="hover:text-foreground" href="/">Pendi</a>
		<span aria-hidden="true" class="px-1.5">/</span>
		<span class="text-foreground">FAQ</span>
	</nav>

	<h1
		use:reveal
		class="mt-5 font-display text-4xl font-semibold tracking-tight text-balance sm:text-5xl"
	>
		Questions, answered plainly.
	</h1>
	<p use:reveal={80} class="mt-4 leading-relaxed text-muted-foreground">
		If something here is wrong or missing, the fastest way to get it fixed is the Discord linked at
		the bottom of the page.
	</p>

	<div use:reveal={140} class="mt-10">
		<FaqList items={FAQ} collapsible={false} />
	</div>

	<h2 use:reveal class="mt-14 font-display text-2xl font-semibold tracking-tight">
		If you want the version written for you
	</h2>
	<ul use:reveal={80} class="mt-4 flex flex-wrap gap-2">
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

	<div use:reveal={140} class="mt-12">
		<a
			href={APP_URL}
			class="inline-block rounded-full bg-primary px-6 py-3 font-medium text-primary-foreground shadow-[0_12px_32px_-12px_var(--primary)] transition-transform hover:scale-[1.03] active:scale-[0.98]"
		>
			Open Pendi
		</a>
	</div>
</main>
