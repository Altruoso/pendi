/**
 * What a failed account action is allowed to say.
 *
 * Every sentence here is a FALLBACK in `errorMessage`'s sense — what a person
 * reads when the failure carried no reason worth reading. A reason authored for
 * the refusal ("You can't unlink your last account") wins and none of this shows.
 *
 * Keyed by the ACT, not by the widget that starts it: "resend the verification
 * email" is one act with two buttons, and both want the same sentence. One map
 * across the eight account surfaces, because `error-copy.test.ts` can read a map
 * and cannot read eight catch blocks.
 *
 * **None of them says WHY**, because on an account surface "why" is the
 * disclosure. Every act below is one whose caller is already the account's
 * owner, or one that has not named an account yet; narrowing a login failure to
 * "no account with that email" would turn the form into an enumeration oracle,
 * which is why `login.svelte` writes its own ambiguous sentence from the status
 * alone and nothing here touches it.
 *
 * Pure and dependency-free on purpose — `vitest.config.ts` runs without
 * SvelteKit's resolution, so the test imports this relatively.
 */
export const ACCOUNT_ERROR = {
	createAccount:
		"Couldn't create your account just now. Everything you typed is still here, so try again in a moment.",
	/** One act, two buttons: the verify-email banner and the settings row. */
	resendVerification: "Couldn't send that verification email just now.",
	loadConnections: "Couldn't load your connected accounts just now.",
	setPassword: "Couldn't save your new password just now.",
	/** Both the password and the typed-phrase paths through the dialog. */
	deleteAccount: "Couldn't delete your account just now.",
	/** On-device only: this device's profile and its embedded data. */
	eraseDevice: "Couldn't erase this device just now.",
	savePhoto: "Couldn't save that photo just now."
} as const;

/**
 * The same thing for the acts that name a provider. A function rather than a
 * pre-baked string per act, so adding a provider is data and not a schema
 * change; `provider` is the display name the surface already renders on its
 * button, so the sentence and the control the person pressed agree.
 */
export const PROVIDER_ERROR = {
	signIn: (provider: string) =>
		`Couldn't open ${provider} to sign you in. Give it another go in a moment.`,
	signUp: (provider: string) =>
		`Couldn't open ${provider} to set up your account. Give it another go in a moment.`,
	connect: (provider: string) => `Couldn't connect ${provider} just now.`,
	disconnect: (provider: string) => `Couldn't disconnect ${provider} just now.`,
	/** Pulling the name and photo a provider holds into the Pendi profile. */
	sync: (provider: string) => `Couldn't pull your details from ${provider} just now.`
} as const;
