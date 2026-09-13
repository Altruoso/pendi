<script lang="ts">
	import Seo from '$lib/seo/Seo.svelte';
	import { reveal } from '$lib/reveal';
	import { SUPPORT_EMAIL } from '$lib/site';
	import { breadcrumbs, organization, webPage, website } from '$lib/seo/schema';
</script>

<Seo
	title="Pendi Support"
	description="Get help with Pendi, ask a question, or share feedback with the people who make it."
	path="/support"
	nodes={[
		organization(),
		website(),
		webPage({
			path: '/support',
			title: 'Pendi Support',
			description: 'Help, feedback and contact information for Pendi.'
		}),
		breadcrumbs([
			{ name: 'Pendi', path: '/' },
			{ name: 'Support', path: '/support' }
		])
	]}
/>

<main class="mx-auto max-w-3xl px-5 py-14 sm:px-8 sm:py-20">
	<nav aria-label="Breadcrumb" class="text-sm text-muted-foreground">
		<a class="hover:text-foreground" href="/">Pendi</a>
		<span aria-hidden="true" class="px-1.5">/</span>
		<span class="text-foreground">Support</span>
	</nav>

	<h1
		use:reveal
		class="mt-5 font-display text-4xl font-semibold tracking-tight text-balance sm:text-5xl"
	>
		How can we help?
	</h1>
	<p use:reveal={80} class="mt-4 max-w-2xl leading-relaxed text-muted-foreground">
		If something isn't working, you have a question about Pendi, or you want to share feedback,
		email us and we'll help.
	</p>

	<section use:reveal={140} class="mt-10 rounded-2xl border border-border bg-card p-6 sm:p-8">
		<h2 class="font-display text-2xl font-semibold tracking-tight">Contact support</h2>
		<a
			href="mailto:{SUPPORT_EMAIL}"
			class="text-primary-mark mt-3 inline-block font-medium underline underline-offset-4"
		>
			{SUPPORT_EMAIL}
		</a>
		<p class="mt-4 text-sm leading-relaxed text-muted-foreground">
			Include the device you're using and a short description of what happened. Please don't send
			your password, payment details, or sensitive health information.
		</p>
	</section>

	<section use:reveal={200} class="mt-10">
		<h2 class="font-display text-2xl font-semibold tracking-tight">Contact information</h2>
		<p class="mt-3 text-sm leading-relaxed text-muted-foreground">
			Pendi is an Altruoso product created and owned by Saksham Shahu and Soham Jaiswal.
		</p>
		<div class="mt-5 grid gap-4 sm:grid-cols-2">
			<address class="rounded-xl border border-border p-5 text-sm leading-relaxed not-italic">
				<strong class="font-medium text-foreground">Saksham Shahu</strong><br />
				424, 2nd Main Road<br />
				5th A Avenue Road, HSR Sector 5<br />
				Bengaluru 560034<br />
				India<br />
				<a class="underline-offset-4 hover:underline" href="tel:+916283066757">+91 62830 66757</a>
			</address>
			<address class="rounded-xl border border-border p-5 text-sm leading-relaxed not-italic">
				<strong class="font-medium text-foreground">Soham Jaiswal</strong><br />
				223, Street 11, Phase 3B1<br />
				Sector 60, SAS Nagar<br />
				Punjab 160059<br />
				India<br />
				<a class="underline-offset-4 hover:underline" href="tel:+916280244513">+91 62802 44513</a>
			</address>
		</div>
	</section>

	<nav use:reveal={260} aria-label="Support resources" class="mt-10 flex flex-wrap gap-4 text-sm">
		<a class="font-medium underline-offset-4 hover:underline" href="/faq"
			>Frequently asked questions</a
		>
		<a class="font-medium underline-offset-4 hover:underline" href="https://app.pendi.io/privacy"
			>Privacy policy</a
		>
		<a class="font-medium underline-offset-4 hover:underline" href="https://app.pendi.io/terms"
			>Terms of service</a
		>
	</nav>
</main>
