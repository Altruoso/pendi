<script lang="ts">
	// Public, non-auth-gated privacy policy. Rendered by thin /privacy routes in
	// both the web and native shells, and linked from the Play Console Data
	// safety section + Settings → About. Must stay publicly accessible — do not
	// add an auth redirect.
	import { resolve } from '$app/paths';
	const effectiveDate = '19 June 2026';
	const contactEmail = 'pr@altruoso.com';
</script>

<svelte:head>
	<title>Privacy Policy · Pendi</title>
	<meta
		name="description"
		content="How Pendi collects, uses, shares, retains, and protects your data."
	/>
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
			Privacy Policy
		</h1>
		<p class="mt-3 text-sm text-muted-foreground">Effective {effectiveDate}</p>
		<p class="mt-6 leading-relaxed">
			Pendi is an AI day-planning companion that learns your energy, rhythms, and life to help you
			build a day worth living. To do that well, Pendi works with personal information about your
			schedule, wellbeing, and goals. This policy explains what we collect, why, who we share it
			with, how long we keep it, and the controls you have. We tried to write it plainly — if
			anything is unclear, email us at <a
				class="underline underline-offset-4"
				href="mailto:{contactEmail}">{contactEmail}</a
			>. Your use of Pendi is also governed by our
			<a class="underline underline-offset-4" href={resolve('/terms')}>Terms of Service</a>.
		</p>
	</header>

	<div
		class="space-y-10 leading-relaxed [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h3]:mt-5 [&_h3]:font-medium [&_li]:list-disc [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:space-y-2 [&_ul]:pl-5"
	>
		<section>
			<h2>1. How Pendi runs, and why it matters for your data</h2>
			<p>
				Pendi can run in several modes, and your data is handled differently in each. The mode
				determines whether your data ever leaves your device.
			</p>
			<ul>
				<li>
					<strong>Hosted</strong> — you use Pendi's servers. Your app data is stored on our backend so
					it syncs across your devices and powers planning. This is the mode this policy primarily describes.
				</li>
				<li>
					<strong>Self-hosted</strong> — you (or someone you trust) run the Pendi server. Your data lives
					on that infrastructure, not ours, and this policy describes the practices the software follows;
					the operator of that server is the data controller.
				</li>
				<li>
					<strong>Bring-your-own-key (BYOK)</strong> — the app runs standalone on your device with your
					own AI provider key. App data is stored locally on the device; AI requests go directly from
					your device to the provider you configured.
				</li>
				<li>
					<strong>On-device</strong> — fully local planning with no AI calls and no server communication.
					Your data stays on your device.
				</li>
			</ul>
		</section>

		<section>
			<h2>2. Who we are</h2>
			<p>
				For the hosted service, Pendi is the data controller. You can reach us, including with any
				privacy question or request, at
				<a class="underline underline-offset-4" href="mailto:{contactEmail}">{contactEmail}</a>.
			</p>
		</section>

		<section>
			<h2>3. Data we collect</h2>

			<h3>Account &amp; identity</h3>
			<ul>
				<li>
					Email address, display name, and (for email sign-up) a password, which we store only as a
					salted hash — never in plain text.
				</li>
				<li>Email-verification and password-reset tokens.</li>
				<li>
					If you sign in with Google or Discord, the profile information those providers return for
					you (account ID, email, name, and avatar image). We use it only to create and link your
					account.
				</li>
				<li>Login sessions (a bearer token and its expiry).</li>
				<li>
					Your confirmation that you are 13 or older and your acceptance of this policy and the
					Terms of Service, recorded at signup.
				</li>
			</ul>

			<h3>Profile &amp; preferences</h3>
			<ul>
				<li>
					Onboarding profile: age, sex (optional), personality leaning (optional), typical
					wake/sleep times, timezone, and a place label with approximate coordinates used for
					weather.
				</li>
				<li>
					A short free-text bio describing your life context, your daily essentials (meal times),
					amenities, recurring commitments (work/school), goals, and your time quotas (sleep,
					personal time, social time).
				</li>
				<li>
					Optional menstrual-cycle details (whether enabled, last period start, average cycle
					length) if you choose to track them.
				</li>
				<li>An optional profile photo (avatar).</li>
				<li>Appearance and app preferences (theme, accent), stored on your device.</li>
			</ul>

			<h3>Plans, goals &amp; tasks</h3>
			<ul>
				<li>Your schedules, recurring blocks, per-day changes, and generated day plans.</li>
				<li>
					Goals and pursuits (e.g. finishing a book, show, game, or exam prep), including progress
					logs and target dates.
				</li>
				<li>To-dos, reminders, and focus sessions.</li>
				<li>Media you track (watch/read/play lists), feed subscriptions, and read/unread state.</li>
			</ul>

			<h3>Health &amp; wellbeing data</h3>
			<p>
				On mobile, with your permission, Pendi reads health metrics from Apple HealthKit or Android
				Health Connect — sleep, workouts, resting heart rate, and heart-rate variability. This
				access is <strong>read-only</strong>; Pendi never writes to your health records. Raw health
				samples are processed on your device and <strong>never leave it</strong>. Only a compact
				derived summary (for example, estimated sleep debt, recent workout minutes, and a
				recovery-readiness signal) is synced to power planning and to show consistent guidance
				across your devices. You can turn health sync off at any time, which deletes the stored
				summary from our servers.
			</p>

			<h3>Social &amp; messages</h3>
			<ul>
				<li>
					Friend connections, circles (groups) you create or join, meetups, hangouts, and the
					availability windows you choose to share.
				</li>
				<li>Email invitations you send to add friends or invite people to circles.</li>
				<li>Messages you send in direct messages and circles, and your read status.</li>
				<li>
					Your conversations with the Pendi AI assistant, including the messages and a record of
					actions it took on your behalf.
				</li>
			</ul>

			<h3>Technical data</h3>
			<p>
				Like most online services, our servers may process standard request data (such as IP address
				and timestamps) transiently to deliver and secure the service. Biometric unlock (Face ID /
				fingerprint), where you enable it, is handled entirely by your device's operating system —
				Pendi never receives your biometric data.
			</p>
		</section>

		<section>
			<h2>4. How we use your data</h2>
			<ul>
				<li>To provide the core product: building, adjusting, and syncing your day plans.</li>
				<li>
					To personalize planning and guidance using your profile, goals, and wellbeing signals.
				</li>
				<li>To power messaging, circles, availability sharing, and the AI assistant.</li>
				<li>
					To send transactional emails you need — account verification, password resets, and
					reminders you opt into.
				</li>
				<li>To secure the service, prevent abuse, and meet legal obligations.</li>
			</ul>
			<p>
				We do <strong>not</strong> sell your personal data, and we do not use your health data for advertising,
				marketing, or any form of data mining.
			</p>
		</section>

		<section>
			<h2>5. AI processing</h2>
			<p>
				When you use AI features in hosted mode, the context needed for the request — which can
				include your profile, current plan, goals, to-dos, your wellbeing summary, and your chat
				messages — is sent to our AI provider, Anthropic, to generate a response. We send only what
				is needed for the feature, and never your password or other people's private data. AI is
				always an optional accelerator: every Pendi feature also works through ordinary forms and
				controls without any AI. In BYOK mode, these requests go directly from your device to the
				provider whose key you configured, under that provider's terms.
			</p>
		</section>

		<section>
			<h2>6. How we share data</h2>
			<p>We share data only with service providers that help us run Pendi, and only as needed:</p>
			<ul>
				<li>
					<strong>Anthropic</strong> — AI processing for assistant, planning refinement, and suggestions
					(hosted mode).
				</li>
				<li><strong>Google and Discord</strong> — only if you choose to sign in with them.</li>
				<li>
					<strong>Email delivery provider</strong> — to send verification, reset, and reminder emails
					(your email address and the message).
				</li>
				<li>
					<strong>Content metadata providers</strong> — when you track media, search queries (e.g. a title)
					are sent to look up details and artwork from providers such as TMDB, IGDB/Twitch, AniList, Open
					Library, and How Long To Beat.
				</li>
				<li>
					<strong>Weather</strong> — your approximate location is sent to a weather service (Open-Meteo)
					to fetch the forecast for your plan, along with any other places you add to the weather widget.
					If you add “Current location” to that widget, your device asks you for permission and the position
					is used to fetch that reading only: it is never stored on our servers, never recorded in your
					history, and only ever read while the widget is on screen.
				</li>
				<li>
					<strong>Other people</strong> — information you choose to share socially (messages, availability,
					circle activity) is visible to the people and circles you share it with.
				</li>
			</ul>
			<p>
				We may also disclose data if required by law, or to protect the rights, safety, and security
				of Pendi and its users.
			</p>
		</section>

		<section>
			<h2>7. Retention &amp; deletion</h2>
			<p>
				We keep your data for as long as your account is active and you continue to use Pendi. You
				can delete specific items (plans, goals, messages, tracked media, your health summary) at
				any time from within the app.
			</p>
			<p>
				You can <strong>delete your account</strong> from Settings → Account. Deleting your account removes
				your personal data from our active systems, including your profile, plans, goals, to-dos, reminders,
				AI chat history, and the circles you own. Messages you sent in shared conversations are removed;
				some references in shared spaces (such as a circle you only belonged to) may persist where they
				are part of others' records. Residual copies may remain in encrypted backups for a limited period
				before being overwritten.
			</p>
		</section>

		<section>
			<h2>8. Security</h2>
			<p>
				We protect data in transit with encryption (HTTPS/TLS), store passwords only as salted
				hashes, and restrict access to systems that hold personal data. No method of transmission or
				storage is perfectly secure, but we work to protect your information using industry
				practices appropriate to its sensitivity.
			</p>
		</section>

		<section>
			<h2>9. Your choices &amp; rights</h2>
			<ul>
				<li>Access, correct, or export the data in your profile and plans through the app.</li>
				<li>Turn health sync on or off, and revoke health permissions in your device settings.</li>
				<li>Control what you share socially, and revoke availability grants.</li>
				<li>Delete individual items, or delete your entire account.</li>
			</ul>
			<p>
				Depending on where you live, you may have additional rights (such as access, portability,
				correction, deletion, and objection) under laws like the GDPR or CCPA. Email
				<a class="underline underline-offset-4" href="mailto:{contactEmail}">{contactEmail}</a> to exercise
				them.
			</p>
		</section>

		<section>
			<h2>10. Children &amp; minimum age</h2>
			<p>
				Pendi is for people aged <strong>13 and over</strong> and is intended for a teen and student audience.
				It is not directed to children under 13, and we do not knowingly collect personal data from anyone
				under 13 (the age defined as a "child" under the U.S. Children's Online Privacy Protection Act).
				At signup you must confirm you are 13 or older.
			</p>
			<p>
				Some features that surface external content (such as the RSS reader) are available only to
				users aged 18 and over. Where local law sets a higher age for consenting to data processing
				(for example, 16 in some EU/EEA countries), you confirm you have permission from a parent or
				guardian if you are under that age.
			</p>
			<p>
				If you believe someone under 13 has created an account or provided us personal information,
				contact us at
				<a class="underline underline-offset-4" href="mailto:{contactEmail}">{contactEmail}</a> and we
				will delete the account and its data.
			</p>
		</section>

		<section>
			<h2>11. International transfers</h2>
			<p>
				Pendi and its service providers may process your data in countries other than where you
				live. Where we transfer data internationally, we rely on appropriate safeguards as required
				by applicable law.
			</p>
		</section>

		<section>
			<h2>12. Changes to this policy</h2>
			<p>
				We may update this policy as Pendi evolves. When we make material changes, we'll update the
				effective date above and, where appropriate, notify you in the app.
			</p>
		</section>

		<section>
			<h2>13. Contact</h2>
			<p>
				Questions, requests, or concerns about your privacy? Email
				<a class="underline underline-offset-4" href="mailto:{contactEmail}">{contactEmail}</a>.
			</p>
		</section>
	</div>
</main>
