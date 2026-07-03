import { expect, test } from '@playwright/test';
import { MOCK_PASSWORD, uniqueEmail } from './helpers';
import * as ob from './onboarding.po';

test.describe('onboarding — email + password', () => {
	test('completes all 5 steps and lands on the day view', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.accountStep(page, {
			name: 'Ada Lovelace',
			email: uniqueEmail('e2e-onboard'),
			password: MOCK_PASSWORD
		});

		// Act 1 also carries the optional attention-style group — visible, fully
		// skippable, and exercised here with a single chip so it persists.
		await expect(page.getByText('How do you tend to work?')).toBeVisible();
		await page.getByRole('button', { name: 'Getting started is the hard part' }).click();

		await ob.aboutYouStep(page, { name: 'Ada Lovelace', location: 'Lisbon', sex: 'Female' });

		// Act 2 "What you do" — commitments (the dialog editor that regresses most
		// often) AND hobbies now live on one step: anchors, then chosen practices.
		await ob.addCommitment(page, {
			type: 'Work',
			label: 'Morning shift',
			days: ['Mon', 'Wed', 'Fri'],
			start: '08:00',
			end: '16:00',
			location: 'Office'
		});
		await ob.addGoal(page, 'Piano practice');
		await ob.addGoal(page, 'Evening run');
		await ob.removeGoal(page, 'Evening run');
		await ob.clickContinue(page);
		await ob.expectStep(page, 4);

		// Act 3 "What you have" — the manual add still works alongside the seeded groups.
		await ob.addAmenity(page, 'Home gym');
		// Removal works too, not only adding.
		await ob.addAmenity(page, 'Standing desk');
		await ob.removeAmenity(page, 'Standing desk');

		await ob.finish(page);
		// The saved profile must actually load into a built day plan (not the
		// no-profile empty state) — the "Your day" cell only renders in the ready view.
		await expect(page.getByRole('button', { name: /Your day/ })).toBeVisible();
		// The cell is the doorway: opening it reveals the full editable timeline.
		await page.getByRole('button', { name: /Your day/ }).click();
		await expect(page.getByRole('button', { name: 'Add event' })).toBeVisible();
	});

	test('completes onboarding while skipping every optional step', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.accountStep(page, {
			name: 'Skip User',
			email: uniqueEmail('e2e-skip'),
			password: MOCK_PASSWORD
		});
		await ob.aboutYouStep(page, { name: 'Skip User', location: 'Oslo' });

		// "What you do" and "What you have" are both optional — skip to finish.
		await ob.clickContinue(page);
		await ob.expectStep(page, 4);
		await ob.finish(page);
	});

	test('add, edit, and remove commitments', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.accountStep(page, {
			name: 'Grace Hopper',
			email: uniqueEmail('e2e-commit'),
			password: MOCK_PASSWORD
		});
		await ob.aboutYouStep(page, { name: 'Grace Hopper', location: 'Arlington' });

		await ob.addCommitment(page, { type: 'Work', label: 'Day job', days: ['Mon', 'Tue'] });
		await ob.addCommitment(page, {
			type: 'Class / tuition',
			label: 'Spanish class',
			days: ['Sat']
		});
		await expect(ob.commitmentRow(page, 'Day job')).toBeVisible();
		await expect(ob.commitmentRow(page, 'Spanish class')).toBeVisible();

		await ob.editCommitment(page, 'Day job', { newLabel: 'Day job (remote)' });
		await expect(ob.commitmentRow(page, 'Day job (remote)')).toBeVisible();
		await expect(ob.commitmentRow(page, 'Day job')).toHaveCount(0);

		await ob.removeCommitment(page, 'Spanish class');
		await expect(ob.commitmentRow(page, 'Day job (remote)')).toBeVisible();
	});
});

test.describe('onboarding — validation gates', () => {
	test('account step blocks on password mismatch and missing consent', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await page.getByLabel('Your name').fill('Test User');
		await page.getByLabel('Email').fill(uniqueEmail('e2e-valid'));
		await page.getByLabel('Password', { exact: true }).fill(MOCK_PASSWORD);
		await page.getByLabel('Confirm password').fill('does-not-match-9');
		await page.getByRole('button', { name: 'Create account & continue' }).click();

		await expect(page.getByText("Passwords don't match")).toBeVisible();
		await ob.expectStep(page, 1);

		// Fix the password but leave consent unchecked → still blocked.
		await page.getByLabel('Confirm password').fill(MOCK_PASSWORD);
		await page.getByRole('button', { name: 'Create account & continue' }).click();
		await expect(page.getByText('You must be 13 or older to use Pendi.')).toBeVisible();
		await ob.expectStep(page, 1);

		// Consent given → advances.
		await page.getByRole('checkbox', { name: /13 or older/ }).check();
		await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
		await page.getByRole('button', { name: 'Create account & continue' }).click();
		await ob.expectStep(page, 2);
	});

	test('about-you step requires a location before continuing', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.accountStep(page, {
			name: 'Edith Clarke',
			email: uniqueEmail('e2e-loc'),
			password: MOCK_PASSWORD
		});

		// Name + date of birth are required too — fill them so location is the only
		// thing missing.
		await page.getByLabel('What should we call you?').fill('Edith Clarke');
		await page.getByLabel('Date of birth').fill('1990-01-15');

		// Location starts empty; Continue should not advance.
		await ob.clickContinue(page);
		await ob.expectStep(page, 2);

		await ob.pickLocation(page, 'Berlin');
		await ob.clickContinue(page);
		await ob.expectStep(page, 3);
	});
});

test.describe('onboarding — abort', () => {
	test('a signed-in user can leave the wizard to log in with a different account', async ({
		page
	}) => {
		// Reach the wizard as a signed-in account that hasn't saved a profile yet —
		// the exact state the layout gate forces OAuth / resumed signups into.
		await ob.gotoOnboarding(page);
		await ob.accountStep(page, {
			name: 'Bail Early',
			email: uniqueEmail('e2e-abort'),
			password: MOCK_PASSWORD
		});

		// Back is disabled on the first act, so the header escape link is the only
		// way out. It signs the account out and returns to the login screen.
		await page.getByRole('button', { name: 'Log in with a different account' }).click();
		await expect(page).toHaveURL(/\/login(\?|\/|$)/);

		// The session is genuinely cleared: revisiting onboarding lands back on the
		// account step (step 1), not the mid-wizard state a still-signed-in user
		// would resume into.
		await ob.gotoOnboarding(page);
	});
});
