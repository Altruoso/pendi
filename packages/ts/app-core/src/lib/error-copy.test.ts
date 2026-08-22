/**
 * The sentences twenty-two catch blocks fall back to, and the pair worth pinning:
 * that each still says which act failed, and that the wire line never gets past
 * `errorMessage` to a person. This package's vitest mounts nothing, so the copy
 * lives in pure modules and those are the only thing this file claims about;
 * whether a `.svelte` file passes the right key to the right catch is review's.
 *
 * Every server string quoted below is a real one, grepped out of
 * `apps/pendi/api/src` or Better Auth's `BASE_ERROR_CODES` — a fixture that
 * invents kinder copy than the software sends is testing a product that does not
 * exist.
 */
import { describe, expect, it } from 'vitest';
import { PendiApiError } from '@pendi/client';
import { errorMessage } from './error-message.js';
import { ACCOUNT_ERROR, PROVIDER_ERROR } from './account-copy.js';
import { LIBRARY_ERROR } from './pages/settings/library-copy.js';
import { JOURNAL_ERROR } from './components/journal/journal-copy.js';
import { EDITOR_ERROR } from './components/projects/editor-copy.js';
import { INVITE_ERROR } from './pages/invite-copy.js';

/**
 * The word each sentence has to keep, one per act. A word and not a snapshot,
 * because rewording is fine and the regression worth catching is a fallback that
 * stops naming its act. Each is a TOTAL record over its module's keys, so adding a
 * sentence without saying what it has to name fails `check`.
 */
const ACCOUNT_NAMES: Record<keyof typeof ACCOUNT_ERROR, RegExp> = {
	createAccount: /\bcreate your account\b/,
	resendVerification: /\bverification email\b/,
	loadConnections: /\bconnected accounts\b/,
	setPassword: /\bpassword\b/,
	deleteAccount: /\bdelete your account\b/,
	eraseDevice: /\berase this device\b/,
	savePhoto: /\bphoto\b/
};

const PROVIDER_NAMES: Record<keyof typeof PROVIDER_ERROR, RegExp> = {
	signIn: /\bsign you in\b/,
	signUp: /\bset up your account\b/,
	connect: /\bconnect\b/,
	disconnect: /\bdisconnect\b/,
	sync: /\bpull your details\b/
};

const LIBRARY_NAMES: Record<keyof typeof LIBRARY_ERROR, RegExp> = {
	addItem: /\blibrary\b/,
	exportItem: /\bexport\b/,
	addShowcaseMedia: /\bShowcase\b/
};

const JOURNAL_NAMES: Record<keyof typeof JOURNAL_ERROR, RegExp> = {
	attachFile: /\bfile\b.*\bentry\b/,
	replaceFile: /\bswap\b.*\bfile\b/
};

const EDITOR_NAMES: Record<keyof typeof EDITOR_ERROR, RegExp> = {
	saveProject: /\bproject\b/,
	saveStep: /\bstep\b/
};

const INVITE_NAMES: Record<keyof typeof INVITE_ERROR, RegExp> = {
	accept: /\binvite link\b/
};

/** The display names the four provider buttons actually render. */
const PROVIDERS = ['Apple', 'Discord', 'Google', 'GitHub'] as const;

/** Every sentence in the sweep. The provider-keyed ones are evaluated once per
 *  real provider, because "the provider name reaches the sentence" is part of
 *  what is being claimed. */
const SENTENCES: [label: string, sentence: string, names: RegExp][] = [
	...Object.entries(ACCOUNT_ERROR).map(
		([k, s]) =>
			[`ACCOUNT_ERROR.${k}`, s, ACCOUNT_NAMES[k as keyof typeof ACCOUNT_ERROR]] as [
				string,
				string,
				RegExp
			]
	),
	...PROVIDERS.flatMap((p) =>
		Object.entries(PROVIDER_ERROR).map(
			([k, f]) =>
				[`PROVIDER_ERROR.${k}(${p})`, f(p), PROVIDER_NAMES[k as keyof typeof PROVIDER_ERROR]] as [
					string,
					string,
					RegExp
				]
		)
	),
	...Object.entries(LIBRARY_ERROR).map(
		([k, s]) =>
			[`LIBRARY_ERROR.${k}`, s, LIBRARY_NAMES[k as keyof typeof LIBRARY_ERROR]] as [
				string,
				string,
				RegExp
			]
	),
	...Object.entries(JOURNAL_ERROR).map(
		([k, s]) =>
			[`JOURNAL_ERROR.${k}`, s, JOURNAL_NAMES[k as keyof typeof JOURNAL_ERROR]] as [
				string,
				string,
				RegExp
			]
	),
	...Object.entries(EDITOR_ERROR).map(
		([k, s]) =>
			[`EDITOR_ERROR.${k}`, s, EDITOR_NAMES[k as keyof typeof EDITOR_ERROR]] as [
				string,
				string,
				RegExp
			]
	),
	...Object.entries(INVITE_ERROR).map(
		([k, s]) =>
			[`INVITE_ERROR.${k}`, s, INVITE_NAMES[k as keyof typeof INVITE_ERROR]] as [
				string,
				string,
				RegExp
			]
	)
];

/** Vocabulary a person did not come here for: the machine's nouns, and the alarm
 *  DESIGN.md rules out. `errorMessage` keeps the API's version of this out of a
 *  toast; nothing but a test keeps OURS out. */
const NOT_OUR_VOICE =
	/\b(error|fail|failed|failure|invalid|unable|exception|api|http|status|null|undefined|oops|sorry)\b|went wrong|!/i;

describe('the fallback sentences', () => {
	it('names the act it stands in for', () => {
		for (const [label, sentence, names] of SENTENCES) {
			expect(sentence, label).toMatch(names);
		}
	});

	it('speaks in Pendi’s voice, not the machine’s', () => {
		for (const [label, sentence] of SENTENCES) {
			expect(sentence, label).not.toMatch(NOT_OUR_VOICE);
			// Finished sentences, not fragments or shouts. `[\s\S]` rather than the
			// `s` flag so a two-sentence fallback is checked end to end.
			expect(sentence, label).toMatch(/^[A-Z][\s\S]*\.$/);
		}
	});

	it('gives every act its own sentence', () => {
		// Two acts sharing a sentence would tell a person the wrong thing failed.
		// Checked across the WHOLE sweep, not per module: the copy-paste that does
		// this most often is between two files.
		const all = SENTENCES.map(([, s]) => s);
		expect(new Set(all).size).toBe(all.length);
	});

	it('carries the provider a person just pressed', () => {
		for (const p of PROVIDERS) {
			for (const [key, f] of Object.entries(PROVIDER_ERROR)) {
				expect(f(p), `${key}(${p})`).toContain(p);
			}
		}
	});
});

describe('what a failed call says', () => {
	/** Nest answers a route it does not have by reading the route back, which is
	 *  what a client one version ahead of its API gets during a rollout. */
	const routeReadBack = new PendiApiError(
		404,
		'Pendi API 404 Not Found for /library: Cannot POST /api/library',
		{ detail: 'Cannot POST /api/library' }
	);

	/** Cloudflare's interstitial, which the client copies 300 characters at a time. */
	const interstitial = new PendiApiError(
		502,
		'Pendi API 502 Bad Gateway for /library: <!DOCTYPE html><html lang="en-US"><head><title>pendi.io | 502: Bad gateway</title>',
		{}
	);

	/** A dropped connection: the request never reached the API at all. */
	const offline = new TypeError('Failed to fetch');

	/** A no-argument Nest exception (`auth.guard.ts`), whose whole body message is
	 *  the status code read aloud. Every account surface below produces one by
	 *  holding a stale session. */
	const bareStatusPhrase = new PendiApiError(401, 'Pendi API 401 Unauthorized for /account', {
		detail: 'Unauthorized'
	});

	it('says which act failed when the failure has nothing to say', () => {
		for (const [label, sentence] of SENTENCES) {
			for (const e of [routeReadBack, interstitial, offline, bareStatusPhrase]) {
				expect(errorMessage(e, sentence), label).toBe(sentence);
			}
		}
	});

	/** The fallbacks are the FLOOR, not a gag: where the API wrote a sentence for
	 *  this refusal, that sentence is what shows. */
	const AUTHORED: [reason: string, fallback: string][] = [
		// profile.controller.ts:145 — the profile photo upload.
		['Image must be 2 MB or smaller', ACCOUNT_ERROR.savePhoto],
		// library.service.ts:200 — a shortcode collision on the emoji upload.
		['That shortcode is already taken', LIBRARY_ERROR.addItem],
		// library.service.ts:117 — the same upload route the journal attaches through.
		['File is too large', JOURNAL_ERROR.attachFile],
		// projects.service.ts:694 — a non-owner editing somebody's project.
		[
			'Only the project owner can change this. Steps you have picked up can be moved and resized.',
			EDITOR_ERROR.saveProject
		],
		// projects.service.ts:1428 — the dependency cycle the step editor used to guess at.
		[
			'Those dependencies would loop back on themselves, so nothing could ever start. Try pointing them one way.',
			EDITOR_ERROR.saveStep
		],
		// circles.service.ts:697 — a spent or closed invite link.
		['This invite is no longer open', INVITE_ERROR.accept]
	];

	it('stands aside for a reason the person can act on', () => {
		for (const [reason, fallback] of AUTHORED) {
			const e = new PendiApiError(400, `Pendi API 400 Bad Request for /x: ${reason}`, {
				detail: reason
			});
			expect(errorMessage(e, fallback), reason).toBe(reason);
		}
	});

	/** The account family is the one place the thrown value is NOT a
	 *  `PendiApiError`: `auth.svelte.ts` re-wraps Better Auth's result as a plain
	 *  `Error` carrying neither `status` nor `detail`, so those catches get rules
	 *  1–3 only. Pinned in BOTH directions, because "route it through the helper"
	 *  is an empty claim if the helper passes everything. */
	it('reads Better Auth’s reason but not its status phrases', () => {
		// BASE_ERROR_CODES.FAILED_TO_UNLINK_LAST_ACCOUNT — the one refusal on the
		// linked-accounts page a person genuinely needs, and cannot act on unseen.
		expect(
			errorMessage(
				new Error("You can't unlink your last account"),
				PROVIDER_ERROR.disconnect('Google')
			)
		).toBe("You can't unlink your last account");
		// A gateway rewriting the same call to its status line.
		expect(errorMessage(new Error('Unauthorized'), ACCOUNT_ERROR.setPassword)).toBe(
			ACCOUNT_ERROR.setPassword
		);
		// The request never left the device.
		expect(errorMessage(new TypeError('Failed to fetch'), PROVIDER_ERROR.signIn('Apple'))).toBe(
			PROVIDER_ERROR.signIn('Apple')
		);
	});
});
