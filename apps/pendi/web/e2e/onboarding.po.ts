import { expect, type Locator, type Page } from '@playwright/test';
import { expectDayView } from './helpers';

// Page object for the build-first onboarding flow. A fresh GUEST walks the acts
// with nothing persisted — Who you are → What you do → What you have → A first
// look (a real generated sample day) — and only then meets the account SAVE
// step ('Save your days'); creating the account leads into the ONE post-setup
// trial screen (skippable; it self-skips when billing is off, the e2e
// default), then the finishing save (a brief "Setting up your account…" beat)
// into the day view. A signed-in MEMBER (a resumed account, or an OAuth
// signup's return) walks the same acts without the save step and meets the
// same single trial slot at Finish — never before the work, never mid-wizard.
// Selectors lean on accessible roles/labels (and the aria-labels on the
// icon-only commitment/goal buttons) so the tests double as a light a11y
// check and survive copy tweaks.

export const GUEST_STEPS = [
	'Who you are',
	'What you do',
	'What you have',
	'A first look',
	'Save your days'
] as const;
export const MEMBER_STEPS = [
	'Who you are',
	'What you do',
	'What you have',
	'A first look'
] as const;

/** Assert which step is on screen via the shared StepProgress label. The first
 *  step renders as encouragement ("You're already on your way"), not a counter. */
async function expectStepOf(page: Page, steps: readonly string[], n: number): Promise<void> {
	if (n === 1) {
		await expect(page.getByText(/You.re already on your way · step 1 of \d/)).toBeVisible();
	} else {
		await expect(page.getByText(`Step ${n} of ${steps.length} · ${steps[n - 1]}`)).toBeVisible();
	}
}

export function expectGuestStep(page: Page, n: 1 | 2 | 3 | 4 | 5): Promise<void> {
	return expectStepOf(page, GUEST_STEPS, n);
}
export function expectMemberStep(page: Page, n: 1 | 2 | 3 | 4): Promise<void> {
	return expectStepOf(page, MEMBER_STEPS, n);
}

/** A fresh (signed-out) visit lands straight on act 1 — no account wall. */
export async function gotoOnboarding(page: Page): Promise<void> {
	await page.goto('/onboarding');
	await expectGuestStep(page, 1);
}

export interface Account {
	email: string;
	password: string;
}

/** Act 1's micro-step questions, in walking order (one topic per screen). */
export const ACT1_QUESTIONS = [
	'What should we call you?',
	'How do you read the clock?',
	'When does your day usually run?',
	'A little about you',
	'Where are you?',
	'A bit more, if you like'
] as const;

/** Assert which act-1 micro-step is on screen (its question is the headline). */
export function expectAct1Question(page: Page, q: (typeof ACT1_QUESTIONS)[number]): Promise<void> {
	return expect(page.getByRole('heading', { name: q })).toBeVisible();
}

/** Walk act 1's micro-steps — one question per screen — filling the required
 *  fields, ending ON the final optional step WITHOUT leaving the act (so a
 *  test can assert what the act-level Continue lands on). The clock-format and
 *  rhythm steps ride their smart defaults: scanning, not filling. */
export async function fillAboutYou(
	page: Page,
	opts: { name: string; location: string; sex?: string; dob?: string }
): Promise<void> {
	await expectAct1Question(page, 'What should we call you?');
	await page.getByLabel('Your name').fill(opts.name);
	await clickContinue(page);
	// Clock format — the default is locale-derived; the example teaches AM/PM.
	await expectAct1Question(page, 'How do you read the clock?');
	await expect(page.getByText(/Half past two in the afternoon reads as/)).toBeVisible();
	await clickContinue(page);
	// Rhythm — the dial's 07:00-23:00 default is a fine day; nothing to type.
	await expectAct1Question(page, 'When does your day usually run?');
	await clickContinue(page);
	await expectAct1Question(page, 'A little about you');
	// Date of birth drives the (derived) age — required for new signups.
	await fillDob(page, opts.dob ?? '2000-01-15');
	if (opts.sex) {
		// shadcn's Select renders the trigger as a button named for its label.
		await page.getByRole('button', { name: 'Sex' }).click();
		// exact so e.g. "Male" never also matches "Female" (strict-mode safety).
		await page.getByRole('option', { name: opts.sex, exact: true }).click();
	}
	await clickContinue(page);
	await expectAct1Question(page, 'Where are you?');
	await pickLocation(page, opts.location);
	await clickContinue(page);
	await expectAct1Question(page, 'A bit more, if you like');
}

/** Date of birth is a DateField (calendar-in-popover with a typed entry), not a
 *  raw OS date input: open it, type the ISO date, Enter commits and closes. */
export async function fillDob(page: Page, iso: string): Promise<void> {
	await page.getByLabel('Date of birth').click();
	const typed = page.getByLabel('Type a date as YYYY-MM-DD');
	await typed.fill(iso);
	await typed.press('Enter');
	// The trigger now shows the picked date (locale-formatted; the year is stable).
	await expect(page.getByLabel('Date of birth')).toContainText(iso.slice(0, 4));
}

/** GUEST flow: walk acts 1-3 (act 1 filled, 2-3 skippable) up to any act. */
export async function buildActs(
	page: Page,
	opts: { name: string; location: string; sex?: string; dob?: string }
): Promise<void> {
	await fillAboutYou(page, opts);
	await clickContinue(page);
	await expectGuestStep(page, 2);
}

/** GUEST flow: from any completed act, advance to the save step ('Save your
 *  days') — passing the "A first look" preview act on the way. The step INTO
 *  the preview names its payoff ('See my first day'), and a short shaping
 *  beat runs before the day renders (assertions auto-wait through it). */
export async function continueToSave(page: Page, from: 2 | 3 | 4): Promise<void> {
	if (from <= 2) {
		await clickContinue(page);
		await expectGuestStep(page, 3);
	}
	if (from <= 3) {
		await page.getByRole('button', { name: 'See my first day' }).click();
		await expectGuestStep(page, 4);
	}
	await clickContinue(page);
	await expectGuestStep(page, 5);
}

/** The save step — email + password + consent, primary button 'Continue' (a
 *  save of owned work, not a gate). The name is NEVER re-asked: act 1 already
 *  captured it. Clicking Continue creates the account and leads into the
 *  post-setup trial slot; with billing off (the e2e default) it self-skips and
 *  the finishing save lands the day view. */
export async function saveStep(page: Page, acc: Account): Promise<void> {
	await expectGuestStep(page, 5);
	// Zero blank forms: the name from act 1 is carried, never re-asked.
	await expect(page.getByLabel('Your name')).toHaveCount(0);
	await page.getByLabel('Email').fill(acc.email);
	await page.getByLabel('Password', { exact: true }).fill(acc.password);
	await page.getByLabel('Confirm password').fill(acc.password);
	await page.getByRole('checkbox', { name: /13 or older/ }).check();
	await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
	await page.getByRole('button', { name: 'Continue', exact: true }).click();
}

/** After account setup (or a member's Finish) the ONE post-setup trial slot
 *  runs. With billing OFF it self-skips; with billing ON (a Dodo-configured
 *  dev stack) the trial screen shows — continue on Free. Tolerating both lets
 *  the suite run on either stack: wait for the skip button OR the day view,
 *  click skip only if shown. */
export async function passPostSetupTrial(page: Page): Promise<void> {
	// Poll for the skip button SPECIFICALLY: an or() race against the day view
	// can be satisfied by transient day chrome painted during the gate bounce,
	// after which the skip is never clicked and the suite strands on the trial
	// screen (bit the verify-email spec on billing-ON stacks). No skip within
	// the window means the slot self-skipped; the caller asserts the day view.
	const skip = page.getByRole('button', { name: 'Maybe later, continue on Free' });
	try {
		await skip.waitFor({ state: 'visible', timeout: 5000 });
	} catch {
		return;
	}
	try {
		await skip.click({ timeout: 2000 });
	} catch {
		/* self-skipped between the wait and the click — already moving on */
	}
}

/** Complete the whole guest flow from the current act (2-4) through the save
 *  step (and the post-setup trial slot) to the signed-in day view. */
export async function finishGuest(page: Page, acc: Account, from: 2 | 3 | 4 = 2): Promise<void> {
	await continueToSave(page, from);
	await saveStep(page, acc);
	await passPostSetupTrial(page);
	await expectDayView(page);
}

/** A login-page signup (adoptMember's minted session) never consented at the
 *  account form, so the wizard asks INLINE on act 1's last micro-step — tick
 *  both boxes before leaving the act. Doubles as coverage of the inline gate. */
export async function acceptInlineConsent(page: Page): Promise<void> {
	await page.getByRole('checkbox', { name: /13 or older/ }).check();
	await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
}

/** MEMBER act 1 — fill the required fields, accept the inline consent, and
 *  continue straight onto the rest of the wizard ("What you do", step 2). No
 *  interstitial here: the one trial slot sits at Finish, after every act. */
export async function aboutYouStep(
	page: Page,
	opts: { name: string; location: string; sex?: string; dob?: string }
): Promise<void> {
	await fillAboutYou(page, opts);
	await acceptInlineConsent(page);
	await clickContinue(page);
	await expectMemberStep(page, 2);
}

/** MEMBER flow: from "What you have" (step 3), advance to the "A first look"
 *  preview and Finish → the post-setup trial slot (self-skipping with billing
 *  off, the e2e default) → the profile is saved and we land on the day view. */
export async function finishMember(page: Page): Promise<void> {
	await page.getByRole('button', { name: 'See my first day' }).click();
	await expectMemberStep(page, 4);
	await page.getByRole('button', { name: 'Finish setup' }).click();
	await passPostSetupTrial(page);
	await expectDayView(page);
}

/** Force the entitlement/billing endpoints to a known state so we can exercise
 *  the paid (chat-fill available) and unpaid (locked → trial) onboarding paths.
 *  The e2e stack runs billing-off (everyone entitled), so this is the only way
 *  to see a Free user's locked chat-fill and the trial interstitials. */
export async function mockBilling(
	page: Page,
	opts: { entitled: boolean; chatAvailable?: boolean }
): Promise<void> {
	const dto = opts.entitled
		? { aiEntitled: true, tier: 'trial', managementPlatform: 'web', manageOn: 'web' }
		: {
				aiEntitled: false,
				tier: 'free',
				managementPlatform: 'none',
				manageOn: 'none',
				trialEligible: true
			};
	const json = (body: unknown) => ({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify(body)
	});
	// GET /subscription is the entitlement view; leave POSTs (checkout etc.) alone.
	await page.route('**/subscription', async (route) =>
		route.request().method() === 'GET' ? route.fulfill(json(dto)) : route.continue()
	);
	await page.route('**/config/billing', async (route) =>
		route.fulfill(
			json({
				trialDays: 7,
				price: { amount: 1000, currency: 'USD', interval: 'month' },
				enabled: true
			})
		)
	);
	await page.route('**/chat/capabilities', async (route) =>
		route.fulfill(json({ available: opts.chatAvailable ?? false }))
	);
}

/** The location field is a combobox, not a plain input: open the picker, type,
 *  and commit the typed text via the always-present "Use <text>" option. That's
 *  the deterministic, offline path — no geocoder round-trip — and it stores a
 *  bare label, exactly what the old plain text input did. (On the micro-step
 *  the heading asks "Where are you?", so the field itself is "City or region".) */
export async function pickLocation(page: Page, location: string): Promise<void> {
	const trigger = page.getByLabel('City or region');
	await trigger.click();
	await page.getByPlaceholder(/Search for your city/).fill(location);
	await page.getByRole('option', { name: `Use ${location}` }).click();
	// Popover closed and the trigger now shows the chosen label.
	await expect(trigger).toContainText(location);
}

export function clickContinue(page: Page): Promise<void> {
	return page.getByRole('button', { name: 'Continue', exact: true }).click();
}

export interface CommitmentInput {
	type: string;
	label: string;
	days?: string[];
	start?: string;
	end?: string;
	location?: string;
}

/** A commitment list row, matched by its exact label (so "Day job" never
 *  matches "Day job (remote)"). */
export function commitmentRow(page: Page, label: string): Locator {
	return page.getByRole('listitem').filter({ has: page.getByText(label, { exact: true }) });
}

/** Start/End are TimeFields (popover with a typed entry), not raw time inputs:
 *  open the trigger, type HH:mm, Enter commits and closes. The shared
 *  TimeRangeField names its two triggers 'Start time' / 'End time'. */
async function fillTimeField(page: Page, trigger: Locator, hhmm: string): Promise<void> {
	await trigger.click();
	const typed = page.getByLabel('Type a time as HH:mm');
	await typed.fill(hhmm);
	await typed.press('Enter');
}

/** The shared WeekdayPicker's pills show 'Mon'..'Sun' but carry full-day
 *  accessible names ('Monday'..) — better a11y than the three-letter text.
 *  Tests keep passing the short labels; the map speaks the accessible name. */
const DAY_NAME: Record<string, string> = {
	Mon: 'Monday',
	Tue: 'Tuesday',
	Wed: 'Wednesday',
	Thu: 'Thursday',
	Fri: 'Friday',
	Sat: 'Saturday',
	Sun: 'Sunday'
};

async function fillCommitmentDialog(page: Page, c: CommitmentInput): Promise<void> {
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeVisible();
	// The type Select's trigger is a button labelled with the current value; a
	// fresh dialog defaults to "Work", so only open it when a change is needed.
	if (c.type !== 'Work') {
		await dialog.getByRole('button', { name: 'Work', exact: true }).click();
		await page.getByRole('option', { name: c.type, exact: true }).click();
	}
	await dialog.getByLabel('Label', { exact: true }).fill(c.label);
	for (const day of c.days ?? []) {
		await dialog.getByRole('button', { name: DAY_NAME[day] ?? day, exact: true }).click();
	}
	if (c.start) await fillTimeField(page, dialog.getByLabel('Start time', { exact: true }), c.start);
	if (c.end) await fillTimeField(page, dialog.getByLabel('End time', { exact: true }), c.end);
	if (c.location) await dialog.getByLabel('Location (optional)').fill(c.location);
}

/** Open the dialog, add a commitment, and wait for its row to appear. */
export async function addCommitment(page: Page, c: CommitmentInput): Promise<void> {
	await page.getByRole('button', { name: 'Add a commitment' }).click();
	await fillCommitmentDialog(page, c);
	await page.getByRole('button', { name: 'Add commitment', exact: true }).click();
	await expect(commitmentRow(page, c.label)).toBeVisible();
}

/** Edit an existing commitment's label (via its row's "Edit <label>" button). */
export async function editCommitment(
	page: Page,
	currentLabel: string,
	next: { newLabel: string }
): Promise<void> {
	await page.getByRole('button', { name: `Edit ${currentLabel}` }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeVisible();
	await dialog.getByLabel('Label', { exact: true }).fill(next.newLabel);
	await page.getByRole('button', { name: 'Save commitment', exact: true }).click();
	await expect(commitmentRow(page, next.newLabel)).toBeVisible();
}

/** Remove a commitment and wait for its row to disappear. */
export async function removeCommitment(page: Page, label: string): Promise<void> {
	await page.getByRole('button', { name: `Remove ${label}` }).click();
	await expect(commitmentRow(page, label)).toHaveCount(0);
}

/** "What you have" — add an amenity by free text and wait for its chip (the
 *  manual input below the seeded per-activity groups). */
export async function addAmenity(page: Page, label: string): Promise<void> {
	await page.getByPlaceholder(/Add anything/).fill(label);
	await page.getByRole('button', { name: 'Add amenity' }).click();
	await expect(page.getByRole('button', { name: `Remove ${label}` })).toBeVisible();
}

/** Remove an amenity chip and wait for it to disappear. */
export async function removeAmenity(page: Page, label: string): Promise<void> {
	await page.getByRole('button', { name: `Remove ${label}` }).click();
	await expect(page.getByRole('button', { name: `Remove ${label}` })).toHaveCount(0);
}

/** "What you do" — add a practice via its labelled add button.
 *  Real keystrokes (not fill) so the bound draft updates before the add click. */
export async function addGoal(page: Page, label: string): Promise<void> {
	const input = page.getByPlaceholder(/Add a practice/);
	await input.click();
	await input.pressSequentially(label);
	await page.getByRole('button', { name: 'Add practice' }).click();
	await expect(page.getByRole('button', { name: `Remove ${label}` })).toBeVisible();
}

/** Remove a hobby/goal and wait for it to disappear. */
export async function removeGoal(page: Page, label: string): Promise<void> {
	await page.getByRole('button', { name: `Remove ${label}` }).click();
	await expect(page.getByRole('button', { name: `Remove ${label}` })).toHaveCount(0);
}
