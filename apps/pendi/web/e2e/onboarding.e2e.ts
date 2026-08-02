import { expect, test, type Page } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';
import { expectDayView, MOCK_PASSWORD, mintSession, uniqueEmail } from './helpers';
import * as ob from './onboarding.po';

/** Become a signed-in-but-profile-less MEMBER (the OAuth-signup shape) by
 *  minting a real session and adopting its token via the callback bridge. */
async function adoptMember(page: Page, request: APIRequestContext, name: string): Promise<void> {
	const { token } = await mintSession(request, { name });
	await page.goto(`/auth/callback?new=1#token=${encodeURIComponent(token)}`);
	await page.waitForURL('**/onboarding');
	await ob.expectMemberStep(page, 1);
}

test.describe('onboarding — build first, save later (guest)', () => {
	test('builds every act, sees a generated first look, then saves once', async ({ page }) => {
		await ob.gotoOnboarding(page);

		// Act 1 opens as ONE question — a name, nothing else on screen. Every
		// other topic (rhythm, birth, location, extras) gets its own
		// micro-step, so no screen ever reads as a form dump.
		await expect(page.getByLabel('Your name')).toBeVisible();
		await expect(page.getByLabel('Date of birth')).toHaveCount(0);
		await expect(page.getByText('How do you tend to work?')).toBeHidden();

		// Walk the micro-steps; the final "A bit more" step carries the optional
		// enrichers (attention-style chips included) — exercise one so it persists.
		await ob.fillAboutYou(page, { name: 'Ada Lovelace', location: 'Lisbon', sex: 'Female' });
		await expect(page.getByText('How do you tend to work?')).toBeVisible();
		await page.getByRole('button', { name: 'Getting started is the hard part' }).click();
		await ob.clickContinue(page);
		await ob.expectGuestStep(page, 2);

		// Act 2 "What you do" — commitments (the dialog editor that regresses most
		// often) AND hobbies live on one step: anchors, then chosen practices.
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
		await ob.expectGuestStep(page, 3);

		// Act 3 "What you have" — the manual add still works alongside the seeded groups.
		await ob.addAmenity(page, 'Home gym');
		// Removal works too, not only adding.
		await ob.addAmenity(page, 'Standing desk');
		await ob.removeAmenity(page, 'Standing desk');
		await page.getByRole('button', { name: 'See my first day' }).click();

		// The first look: a REAL engine-generated day (deterministic, zero AI
		// keys), given before any email/password is asked for — with copy tying
		// the preview to the save. A short "shaping" beat runs first; the
		// assertions below auto-wait through it.
		await ob.expectGuestStep(page, 4);
		await expect(page.getByRole('heading', { name: 'A first look at your day' })).toBeVisible();
		await expect(page.getByText(/Save your\s+setup to keep this day/)).toBeVisible();
		// Tapping a block opens its read-only detail card — the full title, for the
		// screens where the block is too narrow to carry it.
		//
		// This used to also assert the block's warm note (/A proper lunch/). The
		// seeded meals in `DEFAULT_BREAKS` carry only a label, kind and anchor now,
		// so there is no note on a default Lunch to find, and the assertion was
		// checking product copy that no longer exists rather than behaviour that
		// broke. The card's note row itself is unchanged — `event-details.svelte`
		// still renders `block.notes` when a block has one.
		await page.getByText('Lunch', { exact: true }).first().click();
		const detail = page.getByRole('dialog');
		await expect(detail.getByRole('heading', { name: 'Lunch' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(detail).toHaveCount(0);
		await ob.clickContinue(page);

		// The save step is the LAST step; the post-setup trial slot follows, then
		// a single submit persists everything.
		await ob.saveStep(page, { email: uniqueEmail('e2e-onboard'), password: MOCK_PASSWORD });
		await ob.passPostSetupTrial(page);
		await expectDayView(page);
		// The saved profile must actually load into a built day plan (not the
		// no-profile empty state) — the "Your day" cell only renders in the ready view.
		await expect(page.getByRole('button', { name: /Your day/ })).toBeVisible();
		// The cell is the doorway: opening it reveals the full editable timeline.
		await page.getByRole('button', { name: /Your day/ }).click();
		await expect(page.getByRole('button', { name: 'Add event' })).toBeVisible();
	});

	test('completes onboarding while skipping every optional step', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Skip User', location: 'Oslo' });
		// "What you do" and "What you have" are both optional — skip to the save.
		await ob.finishGuest(page, { email: uniqueEmail('e2e-skip'), password: MOCK_PASSWORD });
	});

	test('add, edit, and remove commitments — no account needed to build', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Grace Hopper', location: 'Arlington' });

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

	test('Back from the save step loses nothing', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Careful Builder', location: 'Porto' });
		await ob.continueToSave(page, 2);
		// Step Back into the wizard: the preview act is still there, and so is
		// everything typed in act 1 (in-memory answers survive Back).
		await page.getByRole('button', { name: 'Back', exact: true }).click();
		await ob.expectGuestStep(page, 4);
		await page.getByRole('button', { name: 'Back', exact: true }).click();
		await page.getByRole('button', { name: 'Back', exact: true }).click();
		await page.getByRole('button', { name: 'Back', exact: true }).click();
		// Act 1 re-enters on its LAST micro-step; walk Back through each question
		// to the first one — the typed name is still there.
		await ob.expectAct1Question(page, 'A bit more, if you like');
		for (let i = 0; i < 4; i += 1) {
			await page.getByRole('button', { name: 'Back', exact: true }).click();
		}
		await ob.expectAct1Question(page, 'What should we call you?');
		await expect(page.getByLabel('Your name')).toHaveValue('Careful Builder');
	});
});

test.describe('onboarding — validation gates', () => {
	test('save step blocks on password mismatch and missing consent', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Test User', location: 'Lisbon' });
		await ob.continueToSave(page, 2);

		const email = uniqueEmail('e2e-valid');
		await page.getByLabel('Email').fill(email);
		await page.getByLabel('Password', { exact: true }).fill(MOCK_PASSWORD);
		await page.getByLabel('Confirm password').fill('does-not-match-9');
		await page.getByRole('button', { name: 'Continue', exact: true }).click();

		await expect(page.getByText("Passwords don't match")).toBeVisible();
		await ob.expectGuestStep(page, 5);

		// Fix the password but leave consent unchecked → still blocked.
		await page.getByLabel('Confirm password').fill(MOCK_PASSWORD);
		await page.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(page.getByText('You must be 13 or older to use Pendi.')).toBeVisible();
		await ob.expectGuestStep(page, 5);

		// Consent given → the account is created; past the post-setup trial slot
		// the one submit lands the app.
		await page.getByRole('checkbox', { name: /13 or older/ }).check();
		await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
		await page.getByRole('button', { name: 'Continue', exact: true }).click();
		await ob.passPostSetupTrial(page);
		await expectDayView(page);
	});

	test('the location micro-step requires a place before continuing', async ({ page }) => {
		await ob.gotoOnboarding(page);

		// Walk the earlier micro-steps (name, rhythm, birth) so location is the
		// only thing missing. Enter in the lone name input advances the
		// micro-step (never an implicit whole-form submit).
		await page.getByLabel('Your name').fill('Edith Clarke');
		await page.getByLabel('Your name').press('Enter');
		await ob.expectAct1Question(page, 'When does your day usually run?');
		await ob.clickContinue(page); // rhythm keeps the dial's defaults
		await ob.fillDob(page, '1990-01-15');
		await ob.clickContinue(page);
		await ob.expectAct1Question(page, 'Where are you?');

		// Location starts empty; Continue should not advance past its screen.
		await ob.clickContinue(page);
		await ob.expectAct1Question(page, 'Where are you?');

		await ob.pickLocation(page, 'Berlin');
		await ob.clickContinue(page);
		await ob.expectAct1Question(page, 'A bit more, if you like');
		await ob.clickContinue(page);
		await ob.expectGuestStep(page, 2);
	});
});

test.describe('onboarding — abort', () => {
	test('a guest with an account can head to login from the wizard', async ({ page }) => {
		await ob.gotoOnboarding(page);
		await page.getByRole('button', { name: 'Have an account? Log in' }).click();
		await expect(page).toHaveURL(/\/login(\?|\/|$)/);
	});

	test('a signed-in user can leave the wizard to log in with a different account', async ({
		page,
		request
	}) => {
		// Reach the wizard as a signed-in account that hasn't saved a profile yet —
		// the exact state the layout gate forces OAuth / resumed signups into.
		await adoptMember(page, request, 'Bail Early');

		// The header escape link signs the account out and returns to login.
		await page.getByRole('button', { name: 'Log in with a different account' }).click();
		await expect(page).toHaveURL(/\/login(\?|\/|$)/);

		// The session is genuinely cleared: revisiting onboarding lands on the
		// GUEST act 1, not the mid-wizard state a still-signed-in user resumes into.
		await ob.gotoOnboarding(page);
	});
});

test.describe('onboarding — one post-setup trial slot, never before the work', () => {
	test('Free member: no interstitial after act 1; the locked chat-fill banner is the road to the trial', async ({
		page,
		request
	}) => {
		await ob.mockBilling(page, { entitled: false });
		await adoptMember(page, request, 'Free User');
		// Billing is on and the user is NOT entitled — and act 1 → Continue still
		// lands straight on act 2. The paywall never interjects itself.
		await ob.fillAboutYou(page, { name: 'Free User', location: 'Lisbon' });
		await ob.acceptInlineConsent(page);
		await ob.clickContinue(page);
		await ob.expectMemberStep(page, 2);
		// The chat-fill banner is the LOCKED variant; tapping it is the one road
		// to the trial screen (manual progress is untouched).
		await expect(page.getByText('Let Pendi set this up for you')).toBeVisible();
		await page.getByRole('button', { name: 'Start the free trial' }).click();
		await expect(page.getByRole('heading', { name: /Try Pendi AI free/ })).toBeVisible();
		// Continue on Free → back to the act they were on, nothing lost.
		await page.getByRole('button', { name: 'Maybe later, continue on Free' }).click();
		await ob.expectMemberStep(page, 2);
	});

	test('Paid member: chat-fill opens the docked pane', async ({ page, request }) => {
		await ob.mockBilling(page, { entitled: true, chatAvailable: true });
		await adoptMember(page, request, 'Paid User');
		await ob.aboutYouStep(page, { name: 'Paid User', location: 'Lisbon' });
		// The entitled banner opens the docked chat pane; the form stays visible.
		await expect(page.getByText('Rather just talk it through?')).toBeVisible();
		await page.getByRole('button', { name: 'Set it up with Pendi' }).click();
		const pane = page.getByRole('region', { name: 'Set up with Pendi' });
		await expect(pane).toBeVisible();
		// Done closes the pane, back to the manual form.
		await pane.getByRole('button', { name: 'Done' }).click();
		await expect(pane).toHaveCount(0);
	});

	test('a chat-fill early save cannot skip the rest of onboarding', async ({ page, request }) => {
		await ob.mockBilling(page, { entitled: true, chatAvailable: true });
		await adoptMember(page, request, 'Half Done');
		await ob.aboutYouStep(page, { name: 'Half Done', location: 'Lisbon' });
		// Opening chat-fill saves the profile EARLY (so the AI has a row to write to),
		// but that must NOT count as finished onboarding.
		await page.getByRole('button', { name: 'Set it up with Pendi' }).click();
		await expect(page.getByRole('region', { name: 'Set up with Pendi' })).toBeVisible();
		// Jumping straight to the app must bounce back to onboarding — the last steps
		// aren't done, so the gate keeps the user here (resumed past act 1: the
		// saved row already knows who they are).
		await page.goto('/');
		await page.waitForURL('**/onboarding');
		await ob.expectMemberStep(page, 2);
	});

	test('Guest chat-fill: the banner detours through account + trial, then resumes the act', async ({
		page
	}) => {
		await ob.mockBilling(page, { entitled: false });
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Guest Chatter', location: 'Lisbon' });
		// Act 2 as a GUEST: the chat-fill teaser is there, locked.
		await expect(page.getByText('Let Pendi set this up for you')).toBeVisible();
		await page.getByRole('button', { name: 'Set it up with Pendi AI' }).click();
		// The detour: the account step, framed mid-flow — the progress bar stays
		// on the act they left, never "step 5".
		await expect(
			page.getByRole('heading', { name: 'First, a home for what you build together' })
		).toBeVisible();
		await expect(page.getByText(`Step 2 of 5 · ${ob.GUEST_STEPS[1]}`)).toBeVisible();
		// Back keeps everything: straight back onto act 2.
		await page.getByRole('button', { name: 'Back' }).click();
		await ob.expectGuestStep(page, 2);
		// Again, and through this time: account → the trial screen.
		await page.getByRole('button', { name: 'Set it up with Pendi AI' }).click();
		await page.getByLabel('Email').fill(uniqueEmail('e2e-chat-detour'));
		await page.getByLabel('Password', { exact: true }).fill(MOCK_PASSWORD);
		await page.getByLabel('Confirm password').fill(MOCK_PASSWORD);
		await page.getByRole('checkbox', { name: /13 or older/ }).check();
		await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
		await page.getByRole('button', { name: 'Continue', exact: true }).click();
		await expect(page.getByRole('heading', { name: /Try Pendi AI free/ })).toBeVisible();
		// Continue on Free → back on the SAME act (now a member), banner locked.
		await page.getByRole('button', { name: 'Maybe later, continue on Free' }).click();
		await ob.expectMemberStep(page, 2);
		await expect(page.getByText('Let Pendi set this up for you')).toBeVisible();
	});

	test('Guest chat-fill: an entitled decision opens the chat on the resumed act', async ({
		page
	}) => {
		await ob.mockBilling(page, { entitled: true, chatAvailable: true });
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Guest Chatter Pro', location: 'Lisbon' });
		// Entitlement is mocked ON, but a guest has no session to know it by —
		// the teaser still shows and the tap starts the same detour.
		await page.getByRole('button', { name: 'Set it up with Pendi AI' }).click();
		await page.getByLabel('Email').fill(uniqueEmail('e2e-chat-pro'));
		await page.getByLabel('Password', { exact: true }).fill(MOCK_PASSWORD);
		await page.getByLabel('Confirm password').fill(MOCK_PASSWORD);
		await page.getByRole('checkbox', { name: /13 or older/ }).check();
		await page.getByRole('checkbox', { name: /Privacy Policy/ }).check();
		await page.getByRole('button', { name: 'Continue', exact: true }).click();
		// Entitled → the trial self-skips and the chat pane opens over the act
		// they left, ready to fill the forms together.
		const pane = page.getByRole('region', { name: 'Set up with Pendi' });
		await expect(pane).toBeVisible({ timeout: 15000 });
		await ob.expectMemberStep(page, 2);
		// Done closes the pane; the wizard is right where they were.
		await pane.getByRole('button', { name: 'Done' }).click();
		await expect(pane).toHaveCount(0);
		await ob.expectMemberStep(page, 2);
	});

	test('Guest path: the trial comes AFTER account setup, then continues on Free', async ({
		page
	}) => {
		await ob.mockBilling(page, { entitled: false });
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Guest Trialist', location: 'Lisbon' });
		await ob.continueToSave(page, 2);
		// Creating the account leads into the POST-SETUP trial — after the
		// timeline act and the save, never before the user has built anything.
		await ob.saveStep(page, { email: uniqueEmail('e2e-guest-trial'), password: MOCK_PASSWORD });
		await expect(page.getByRole('heading', { name: /Try Pendi AI free/ })).toBeVisible();
		await page.getByRole('button', { name: 'Maybe later, continue on Free' }).click();
		await expectDayView(page);
	});

	test('Member path: the trial comes once, at Finish — after every act', async ({
		page,
		request
	}) => {
		await ob.mockBilling(page, { entitled: false });
		await adoptMember(page, request, 'Finish Trialist');
		await ob.aboutYouStep(page, { name: 'Finish Trialist', location: 'Lisbon' });
		await ob.clickContinue(page);
		await ob.expectMemberStep(page, 3);
		await page.getByRole('button', { name: 'See my first day' }).click();
		await ob.expectMemberStep(page, 4);
		// Finish runs the same single post-setup trial slot the guest path gets.
		await page.getByRole('button', { name: 'Finish setup' }).click();
		await expect(page.getByRole('heading', { name: /Try Pendi AI free/ })).toBeVisible();
		await page.getByRole('button', { name: 'Maybe later, continue on Free' }).click();
		await expectDayView(page);
	});

	test('OAuth-shaped return: a built draft + fresh session finishes on its own — no first-look parking, no paywall', async ({
		page,
		request
	}) => {
		await ob.mockBilling(page, { entitled: false });
		// Build everything as a guest, up to the save step (the draft now carries
		// readyToSave). This is the exact state an OAuth signup leaves behind.
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Oauth Returner', location: 'Lisbon' });
		await ob.continueToSave(page, 2);
		// The account form's social buttons persist consent BEFORE the redirect;
		// mirror that stamp, then return exactly as the OAuth bridge would: a
		// fresh session adopted via /auth/callback.
		await page.evaluate(
			([privacy, terms]) =>
				localStorage.setItem(
					'pendi_pending_consent',
					JSON.stringify({
						acceptedAt: new Date().toISOString(),
						privacyVersion: privacy,
						termsVersion: terms
					})
				),
			['2026-06-19', '2026-06-19']
		);
		const { token } = await mintSession(request, { name: 'Oauth Returner' });
		await page.goto(`/auth/callback?new=1#token=${encodeURIComponent(token)}`);
		// The return runs the post-setup trial on its own — no first-look act, no
		// extra Continue between OAuth and the offer…
		await expect(page.getByRole('heading', { name: /Try Pendi AI free/ })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Finish setup' })).toHaveCount(0);
		// …and deciding lands straight on their day.
		await page.getByRole('button', { name: 'Maybe later, continue on Free' }).click();
		await expectDayView(page);
	});

	test('a plain log in onto a built draft asks for consent instead of silently committing', async ({
		page,
		request
	}) => {
		// Same built draft, but NO consent stamp (the "Already have an account?
		// Log in" path never touches the account form's buttons) — the return
		// must NOT auto-save someone's built data into an arbitrary account.
		// It resumes on act 1's last micro-step, where the consent boxes live.
		await ob.gotoOnboarding(page);
		await ob.buildActs(page, { name: 'Login Returner', location: 'Lisbon' });
		await ob.continueToSave(page, 2);
		const { token } = await mintSession(request, { name: 'Login Returner' });
		await page.goto(`/auth/callback#token=${encodeURIComponent(token)}`);
		await page.waitForURL('**/onboarding');
		await ob.expectAct1Question(page, 'A bit more, if you like');
		await expect(page.getByRole('checkbox', { name: /13 or older/ })).toBeVisible();
	});
});
