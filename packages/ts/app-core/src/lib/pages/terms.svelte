<script lang="ts">
	// Public, non-auth-gated Terms of Service. Rendered by thin /terms routes in
	// both the web and native shells, and linked from the signup consent
	// checkbox + Settings → About. Plain-language starting point — have it
	// reviewed by counsel before relying on it.
	import { resolve } from '$app/paths';
	const effectiveDate = '19 June 2026';
	const contactEmail = 'privacy@pendi.app';
</script>

<svelte:head>
	<title>Terms of Service · Pendi</title>
	<meta name="description" content="The terms that govern your use of Pendi." />
</svelte:head>

<main class="mx-auto max-w-2xl px-5 py-12 sm:py-16">
	<header class="mb-10">
		<a
			href={resolve('/')}
			class="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
		>
			← Back to Pendi
		</a>
		<h1 class="mt-6 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
			Terms of Service
		</h1>
		<p class="mt-3 text-sm text-muted-foreground">Effective {effectiveDate}</p>
		<p class="mt-6 leading-relaxed">
			These Terms govern your use of Pendi, an AI day-planning companion. By creating an account or
			using Pendi, you agree to these Terms and to our
			<a class="underline underline-offset-4" href={resolve('/privacy')}>Privacy Policy</a>. If you
			don't agree, please don't use Pendi.
		</p>
	</header>

	<div
		class="space-y-10 leading-relaxed [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_li]:list-disc [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:space-y-2 [&_ul]:pl-5"
	>
		<section>
			<h2>1. Eligibility</h2>
			<p>
				You must be <strong>13 years or older</strong> to use Pendi. By using Pendi you confirm that you
				meet this requirement. Pendi is not intended for children under 13, and accounts found to belong
				to them will be removed. Some features (such as the RSS reader) are restricted to users 18 and
				over.
			</p>
		</section>

		<section>
			<h2>2. Your account</h2>
			<p>
				You're responsible for keeping your account credentials secure and for activity under your
				account. Provide accurate information, and keep it up to date. You may delete your account
				at any time from Settings → Account.
			</p>
		</section>

		<section>
			<h2>3. Acceptable use</h2>
			<p>You agree not to:</p>
			<ul>
				<li>Use Pendi to break the law or infringe others' rights.</li>
				<li>
					Harass, abuse, threaten, or send harmful, hateful, or unlawful content to other people
					through messages, circles, or invitations.
				</li>
				<li>
					Attempt to disrupt, reverse-engineer, overload, or gain unauthorized access to Pendi or
					its infrastructure.
				</li>
				<li>Upload malware, scrape at scale, or misuse the service or other users' data.</li>
				<li>Impersonate others or misrepresent your affiliation.</li>
			</ul>
			<p>We may suspend or terminate accounts that violate these Terms.</p>
		</section>

		<section>
			<h2>4. Your content</h2>
			<p>
				You keep ownership of the content you create in Pendi (your plans, goals, messages, and
				other data). You grant us the limited permission needed to host, process, and display that
				content so we can operate the service for you. You're responsible for the content you share
				with other people.
			</p>
		</section>

		<section>
			<h2>5. AI features</h2>
			<p>
				Pendi's AI features are an optional convenience and can be wrong. Pendi's planning,
				wellbeing summaries, and suggestions are <strong
					>not medical, mental-health, legal, or professional advice</strong
				>. Use your own judgement, and consult a qualified professional for decisions that matter.
				Every feature also works without AI through ordinary forms and controls.
			</p>
		</section>

		<section>
			<h2>6. Health information</h2>
			<p>
				With your permission, Pendi reads health metrics from your device to inform planning. Pendi
				is a wellbeing and scheduling tool, not a medical device, and must not be relied on for
				medical purposes. See the
				<a class="underline underline-offset-4" href={resolve('/privacy')}>Privacy Policy</a> for how
				health data is handled.
			</p>
		</section>

		<section>
			<h2>7. Service changes &amp; availability</h2>
			<p>
				We may add, change, or remove features, and we may suspend or discontinue the service. We
				aim to keep Pendi available but don't guarantee uninterrupted or error-free operation.
			</p>
		</section>

		<section>
			<h2>8. Disclaimers</h2>
			<p>
				Pendi is provided “as is” and “as available,” without warranties of any kind, whether
				express or implied, to the fullest extent permitted by law. We do not warrant that Pendi
				will meet your requirements or that results will be accurate or reliable.
			</p>
		</section>

		<section>
			<h2>9. Limitation of liability</h2>
			<p>
				To the fullest extent permitted by law, Pendi and its operators will not be liable for any
				indirect, incidental, special, consequential, or punitive damages, or for any loss of data,
				profits, or goodwill, arising from your use of (or inability to use) the service.
			</p>
		</section>

		<section>
			<h2>10. Governing law</h2>
			<p>
				These Terms are governed by the laws of the operator's principal place of business, without
				regard to conflict-of-laws rules. <em
					>[Specify the governing jurisdiction before release.]</em
				>
			</p>
		</section>

		<section>
			<h2>11. Changes to these Terms</h2>
			<p>
				We may update these Terms as Pendi evolves. When we make material changes, we'll update the
				effective date above and, where appropriate, notify you in the app. Continued use after a
				change means you accept the updated Terms.
			</p>
		</section>

		<section>
			<h2>12. Contact</h2>
			<p>
				Questions about these Terms? Email
				<a class="underline underline-offset-4" href="mailto:{contactEmail}">{contactEmail}</a>.
			</p>
		</section>
	</div>
</main>
