import { expect, type Locator, type Page } from '@playwright/test';
import { expectDayView } from './helpers';

// Page object for the 6-step onboarding flow — Account, the identity act, the
// Pendi AI trial (step 3), then what-you-do → what-you-have → ready. When billing
// is off (the e2e env) the trial step self-skips, so tests flow straight from
// step 2 to step 4. Selectors lean on accessible roles/labels (and the aria-labels
// on the icon-only commitment/goal buttons) so the tests double as a light a11y
// check and survive copy tweaks.

const STEP_LABEL = [
	'Account',
	'Who you are',
	'Your plan',
	'What you do',
	'What you have',
	'Ready'
] as const;

/** Assert which step is on screen via the "Step N of 6 · Label" progress line. */
export async function expectStep(page: Page, n: 1 | 2 | 3 | 4 | 5 | 6): Promise<void> {
	await expect(page.getByText(`Step ${n} of 6 · ${STEP_LABEL[n - 1]}`)).toBeVisible();
}

export async function gotoOnboarding(page: Page): Promise<void> {
	await page.goto('/onboarding');
	await expectStep(page, 1);
}

export interface Account {
	name: string;
	email: string;
	password: string;
}

/** Step 1 — create the account (email + password) and land on step 2. */
export async function accountStep(page: Page, acc: Account): Promise<void> {
	await page.getByLabel('Your name').fill(acc.name);
	await page.getByLabel('Email').fill(acc.email);
	await page.getByLabel('Password', { exact: true }).fill(acc.password);
	await page.getByLabel('Confirm password').fill(acc.password);
	await page.getByRole('checkbox', { name: /13 or older/ }).check();
	await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
	await page.getByRole('button', { name: 'Create account & continue' }).click();
	await expectStep(page, 2);
}

/** Fill act 1 ("Who you are")'s required fields WITHOUT advancing — so a test
 *  can assert what the Continue lands on (the trial screen, or act 2). The name
 *  isn't carried from the email sign-up step (only from OAuth), so fill it. */
export async function fillAboutYou(
	page: Page,
	opts: { name: string; location: string; sex?: string; dob?: string }
): Promise<void> {
	await page.getByLabel('What should we call you?').fill(opts.name);
	// Date of birth drives the (derived) age — required for new signups.
	await page.getByLabel('Date of birth').fill(opts.dob ?? '2000-01-15');
	await pickLocation(page, opts.location);
	if (opts.sex) {
		// shadcn's Select renders the trigger as a button named for its label.
		await page.getByRole('button', { name: 'Sex' }).click();
		// exact so e.g. "Male" never also matches "Female" (strict-mode safety).
		await page.getByRole('option', { name: opts.sex, exact: true }).click();
	}
}

/** After act 1 the wizard shows the Pendi AI trial (step 3). A fresh, unentitled
 *  user skips it onto Free; an entitled user's trial self-skips. Tolerate both:
 *  wait for the "continue on Free" button OR act 2, and click skip only if shown. */
export async function passTrialStep(page: Page): Promise<void> {
	const skip = page.getByRole('button', { name: 'Maybe later, continue on Free' });
	const act2 = page.getByText(`Step 4 of 6 · ${STEP_LABEL[3]}`);
	await expect(skip.or(act2).first()).toBeVisible();
	if (await skip.isVisible()) await skip.click();
}

/** Act 1 ("Who you are") — fill the required fields, continue, and pass the trial
 *  interstitial (step 3) onto the rest of the wizard ("What you do", step 4). */
export async function aboutYouStep(
	page: Page,
	opts: { name: string; location: string; sex?: string; dob?: string }
): Promise<void> {
	await fillAboutYou(page, opts);
	await clickContinue(page);
	await passTrialStep(page);
	await expectStep(page, 4);
}

/** Force the entitlement/billing endpoints to a known state so we can exercise
 *  the paid (chat-fill available) and unpaid (locked → trial) onboarding paths.
 *  The e2e stack runs billing-off (everyone entitled), so this is the only way
 *  to see a Free user's locked chat-fill and the trial interstitial. */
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

/** "Where are you?" is a combobox, not a plain input: open the picker, type,
 *  and commit the typed text via the always-present "Use <text>" option. That's
 *  the deterministic, offline path — no geocoder round-trip — and it stores a
 *  bare label, exactly what the old plain text input did. */
export async function pickLocation(page: Page, location: string): Promise<void> {
	const trigger = page.getByLabel('Where are you?');
	await trigger.click();
	await page.getByPlaceholder(/Search for your city/).fill(location);
	await page.getByRole('option', { name: `Use ${location}` }).click();
	// Popover closed and the trigger now shows the chosen label.
	await expect(trigger).toContainText(location);
}

export function clickContinue(page: Page): Promise<void> {
	return page.getByRole('button', { name: 'Continue' }).click();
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
		await dialog.getByRole('button', { name: day, exact: true }).click();
	}
	if (c.start) await dialog.getByLabel('Start', { exact: true }).fill(c.start);
	if (c.end) await dialog.getByLabel('End', { exact: true }).fill(c.end);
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

/** Act 3 ("What you have", step 5) — add an amenity by free text and wait for
 *  its chip (the manual input below the seeded per-activity groups). */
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

/** Act 2 ("What you do", step 4) — add a practice via its labelled add button.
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

/** From the last editing step ("What you have"), advance to the final "Ready"
 *  review step and finish → the profile is saved and we land on the day view. */
export async function finish(page: Page): Promise<void> {
	await clickContinue(page);
	await expectStep(page, 6);
	await page.getByRole('button', { name: 'Finish setup' }).click();
	await expectDayView(page);
}
