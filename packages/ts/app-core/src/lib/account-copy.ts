/**
 * What a failed account action is allowed to say.
 *
 * Every sentence here is a FALLBACK in `errorMessage`'s sense: it is what a
 * person reads when the failure carried no reason worth reading — a 5xx, a
 * dropped connection, a proxy's interstitial, our own framework reading an
 * unmatched route back at us. When a reason WAS authored for this refusal
 * ("You can't unlink your last account"), that reason wins and none of this is
 * shown.
 *
 * It replaces `e.message`, which is not a sentence anybody wrote for a person.
 * For a `PendiApiError` (the photo upload, the set-password and delete-account
 * calls to our own API) it is `"Pendi API 409 Conflict for /account/…: …"`,
 * status line and route included. For the Better Auth paths it is whatever
 * string that library happened to put in `error.message`.
 *
 * ## Why one module for eight surfaces
 *
 * The account family is one conversation: getting in (`pages/auth/login`),
 * signing up (`components/account-form`), proving the address
 * (`components/verify-email-banner`, `pages/settings/account`), and then looking
 * after it (`components/settings/{linked-accounts,set-password,delete-account,
 * avatar-field}`). Those eight files speak to the same person about the same
 * account, so their sentences drift into eight registers the moment they live in
 * eight catch blocks — which is exactly what happened: seven of them said some
 * version of "Could not …" and one said "Something went wrong". A map is
 * something a test can read (`error-copy.test.ts`), and that is the only way
 * copy stays audited after the day it was written.
 *
 * Keyed by the ACT, not by the widget that starts it: "resend the verification
 * email" is one act with two buttons (the shell banner and the settings row),
 * and both want the same sentence.
 *
 * ## What these fallbacks deliberately do NOT do
 *
 * They never say WHY, because on an account surface "why" is the disclosure.
 * `login.svelte`'s email/password branch writes its own deliberately ambiguous
 * sentence ("That email and password don't match.") from the HTTP status rather
 * than from any server text, and nothing here touches it — narrowing that to
 * "no account with that email" would turn the login form into an account
 * enumeration oracle. The sentences below cover acts where the caller is already
 * the account's owner, or acts (opening a provider's consent screen) that have
 * not yet named an account at all.
 *
 * Pure and dependency-free on purpose — `vitest.config.ts` runs without
 * SvelteKit's resolution, so the test imports this relatively.
 */
export const ACCOUNT_ERROR = {
	/** The signup form's own submit — name, email and password to a new account. */
	createAccount:
		"Couldn't create your account just now. Everything you typed is still here, so try again in a moment.",
	/**
	 * "Resend" on the verify-your-email banner and on the settings account row.
	 * One act, two buttons.
	 */
	resendVerification: "Couldn't send that verification email just now.",
	/** Opening Settings › Account: reading back which logins are connected. */
	loadConnections: "Couldn't load your connected accounts just now.",
	/** Choosing a new password for an account that signed up through a provider. */
	setPassword: "Couldn't save your new password just now.",
	/** The delete-account dialog, both the password and the typed-phrase paths. */
	deleteAccount: "Couldn't delete your account just now.",
	/** On-device only: wiping this device's profile and its embedded data. */
	eraseDevice: "Couldn't erase this device just now.",
	/** Choosing a new profile photo. */
	savePhoto: "Couldn't save that photo just now."
} as const;

/**
 * The same thing, for the acts that name a provider.
 *
 * A function rather than four pre-baked strings per act: the provider list is
 * data (Apple, Discord, Google, GitHub today), and a map with `signInApple`,
 * `signInDiscord`, `signInGoogle`, `signInGithub` in it is a schema change every
 * time a provider is added — the shape this repo spends a whole rule avoiding.
 *
 * `provider` is the display name the surface already renders on its button, so
 * the sentence and the control the person just pressed agree.
 */
export const PROVIDER_ERROR = {
	/** "Continue with …" on the login screen. */
	signIn: (provider: string) =>
		`Couldn't open ${provider} to sign you in. Give it another go in a moment.`,
	/** "Sign up with …" on the signup form. */
	signUp: (provider: string) =>
		`Couldn't open ${provider} to set up your account. Give it another go in a moment.`,
	/** "Connect" on a provider row in Settings › Account. */
	connect: (provider: string) => `Couldn't connect ${provider} just now.`,
	/** "Disconnect" on a connected provider row. */
	disconnect: (provider: string) => `Couldn't disconnect ${provider} just now.`,
	/** "Sync" — pulling the name and photo a provider holds into the Pendi profile. */
	sync: (provider: string) => `Couldn't pull your details from ${provider} just now.`
} as const;
