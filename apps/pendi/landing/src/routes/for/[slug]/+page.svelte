<script lang="ts">
	import Seo from '$lib/seo/Seo.svelte';
	import FaqList from '$lib/FaqList.svelte';
	import { reveal } from '$lib/reveal';
	import { APP_URL } from '$lib/site';
	import { RIVAL_BY_SLUG } from '$lib/content/compare';
	import { AUDIENCES } from '$lib/content/audiences';
	import {
		organization,
		website,
		softwareApplication,
		webPage,
		faqPage,
		breadcrumbs
	} from '$lib/seo/schema';

	let { data } = $props();
	const a = $derived(data.audience);
	const path = $derived(`/for/${a.slug}`);
	const related = $derived(a.relatedCompare.map((s) => RIVAL_BY_SLUG.get(s)).filter((r) => !!r));
	const others = $derived(AUDIENCES.filter((x) => x.slug !== a.slug));
</script>

<Seo
	title={a.title}
	description={a.description}
	{path}
	nodes={[
		organization(),
		website(),
		softwareApplication(),
		webPage({ path, title: a.title, description: a.description }),
		faqPage(path, a.faq),
		breadcrumbs([
			{ name: 'Pendi', path: '/' },
			{ name: 'Built for', path: '/#audiences' },
			{ name: a.short, path }
		])
	]}
/>

<main class="mx-auto max-w-4xl px-5 py-14 sm:px-8 sm:py-20">
	<nav aria-label="Breadcrumb" class="text-sm text-muted-foreground">
		<a class="hover:text-foreground" href="/">Pendi</a>
		<span aria-hidden="true" class="px-1.5">/</span>
		<span class="text-foreground">For {a.short.toLowerCase()}</span>
	</nav>

	<p use:reveal={20} class="mt-5 text-sm font-medium text-primary-strong">
		AI day planner for {a.noun}
	</p>
	<h1
		use:reveal={60}
		class="mt-2 font-display text-4xl leading-[1.06] font-semibold tracking-tight text-balance sm:text-5xl"
	>
		{a.h1}
	</h1>
	<p use:reveal={120} class="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">
		{a.lede}
	</p>
	<div use:reveal={180} class="mt-8 flex flex-wrap items-center gap-3">
		<a
			href={APP_URL}
			class="rounded-full bg-primary px-6 py-3 font-medium text-primary-foreground shadow-[0_12px_32px_-12px_var(--primary)] transition-transform hover:scale-[1.03] active:scale-[0.98]"
		>
			Start your day
		</a>
		<a
			href="/#how"
			class="rounded-full border border-border bg-card px-6 py-3 font-medium transition-colors hover:bg-muted"
		>
			See how it thinks
		</a>
	</div>

	<!-- ── The problem ───────────────────────────────────────────────────── -->
	<section class="mt-16">
		<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
			What actually goes wrong
		</h2>
		<dl use:reveal={80} class="mt-6 grid gap-x-10 sm:grid-cols-2">
			{#each a.problems as p (p.title)}
				<div class="border-t border-border py-4">
					<dt class="font-medium">{p.title}</dt>
					<dd class="mt-1 text-sm leading-relaxed text-muted-foreground">{p.body}</dd>
				</div>
			{/each}
		</dl>
	</section>

	<!-- ── The mechanism ─────────────────────────────────────────────────── -->
	<section class="mt-16">
		<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
			What the engine does about it
		</h2>
		<p use:reveal={80} class="mt-3 max-w-2xl leading-relaxed text-muted-foreground">
			Every rule below is deterministic and runs with no AI keys configured. The numbers are the
			ones in the engine, and each traces to a paper cited on the
			<a href="/#how" class="text-primary underline-offset-4 hover:underline">home page</a>.
		</p>
		<ol use:reveal={140} class="mt-8 space-y-5">
			{#each a.mechanics as m, i (m.title)}
				<li class="flex gap-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
					<span
						class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary-soft font-display text-sm font-semibold text-primary-strong"
						aria-hidden="true"
					>
						{i + 1}
					</span>
					<div class="min-w-0">
						<h3 class="font-medium">{m.title}</h3>
						<p class="mt-1.5 text-sm leading-relaxed text-muted-foreground">{m.body}</p>
					</div>
				</li>
			{/each}
		</ol>
	</section>

	<!-- ── Comparisons that matter to this reader ────────────────────────── -->
	{#if related.length}
		<section class="mt-16">
			<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
				Against what you are probably using
			</h2>
			<ul use:reveal={80} class="mt-5 grid gap-3 sm:grid-cols-3">
				{#each related as r (r.slug)}
					<li>
						<a
							href="/compare/{r.slug}"
							class="block h-full rounded-2xl border border-border bg-card p-5 transition-all hover:-translate-y-0.5 hover:border-primary/40"
						>
							<p class="font-medium">Pendi vs {r.short}</p>
							<p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">{r.what}</p>
						</a>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<!-- ── FAQ ───────────────────────────────────────────────────────────── -->
	<section class="mt-16">
		<h2 use:reveal class="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
			Questions
		</h2>
		<div use:reveal={80} class="mt-6">
			<FaqList items={a.faq} collapsible={false} />
		</div>
		<p use:reveal={120} class="mt-5 text-sm text-muted-foreground">
			<a href="/faq" class="font-medium text-foreground underline-offset-4 hover:underline"
				>The full FAQ</a
			> covers pricing, data handling and what runs without AI.
		</p>
	</section>

	<!-- ── Sideways links ────────────────────────────────────────────────── -->
	<section class="mt-16 border-t border-border pt-8">
		<p class="text-sm text-muted-foreground">Not quite you?</p>
		<ul class="mt-3 flex flex-wrap gap-2">
			{#each others as o (o.slug)}
				<li>
					<a
						href="/for/{o.slug}"
						class="inline-block rounded-full border border-border bg-card px-4 py-2 text-sm transition-colors hover:border-primary/40 hover:bg-muted"
					>
						{o.short}
					</a>
				</li>
			{/each}
		</ul>
	</section>
</main>
