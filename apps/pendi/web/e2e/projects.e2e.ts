import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { expectDayView, mintSession, MOCK_PASSWORD, seedProfile, formLogin } from './helpers';

// The Projects surface end to end against the real stack (docs/PROJECTS.md):
// create a project through the manual form, decompose it into steps with a
// dependency, log reality, and watch the deterministic schedule react — all
// with zero AI keys, which is exactly the floor the feature guarantees. The
// selectors are roles/labels on purpose; the suite doubles as an a11y check.

/** Set the project editor's "Finish by (optional)" date.
 *
 *  It is a `DateField`, not an `<input type="date">`: a segmented control built
 *  on @internationalized/date (DESIGN.md forbids raw `Date` for user-facing
 *  dates), so `getByLabel(...).fill()` resolves to the wrapper and Playwright
 *  rejects it with "Element is not an <input>". The field carries a typed-entry
 *  box for exactly this — click to open, type ISO, Enter commits. Same shape as
 *  `fillDob` in onboarding.po.ts; kept beside its own suite rather than shared,
 *  because the two address different fields. */
async function fillFinishBy(page: Page, iso: string): Promise<void> {
	await page.getByLabel('Finish by (optional)').click();
	const typed = page.getByLabel('Type a date as YYYY-MM-DD');
	await typed.fill(iso);
	await typed.press('Enter');
}

async function loginOnboarded(page: Page, request: APIRequestContext): Promise<void> {
	const { token, email } = await mintSession(request, { name: 'Project User' });
	await seedProfile(request, token);
	await formLogin(page, email, MOCK_PASSWORD);
	await expectDayView(page);
}

test.describe('projects: the deterministic floor, through the manual forms', () => {
	test('renders ready for a signed-in user, never the guest wall', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');
		await expect(page).toHaveURL(/\/projects$/);
		await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Log in' })).toHaveCount(0);
		// A fresh account sees the warm invitation, not a bare shell.
		await expect(page.getByText("Something you're building")).toBeVisible();
	});

	test('create → decompose → depend → log: the schedule reacts', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');

		// Create the project through the form (the same fields create_project takes).
		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('Ship the zine');
		await page.getByRole('button', { name: 'Create project' }).click();

		// The new project opens expanded, with the empty-schedule invitation.
		await expect(page.getByText('Ship the zine')).toBeVisible();
		await expect(page.getByText('Add a step or two and the schedule appears.')).toBeVisible();

		// First step: 2h of writing.
		await page.getByRole('button', { name: 'Add step' }).click();
		await page.getByLabel('The step').fill('Write the eight pages');
		await page.getByLabel('Likely effort (minutes)').fill('120');
		await page.getByRole('button', { name: 'Add step', exact: true }).last().click();
		await expect(page.getByText('Write the eight pages')).toBeVisible();
		await expect(page.getByText('up next')).toBeVisible();

		// Second step waits on the first — the dependency chip names it.
		await page.getByRole('button', { name: 'Add step' }).first().click();
		await page.getByLabel('The step').fill('Print and bind');
		await page.getByLabel('Likely effort (minutes)').fill('60');
		await page.getByRole('button', { name: 'Write the eight pages', exact: true }).click();
		await page.getByRole('button', { name: 'Add step', exact: true }).last().click();
		await expect(page.getByText('Print and bind')).toBeVisible();
		await expect(page.getByText('waits on Write the eight pages')).toBeVisible();

		// The schedule appeared: a projected finish and a health chip, calmly.
		await expect(page.getByText(/Finishes ≈/)).toBeVisible();
		await expect(page.getByText('On track')).toBeVisible();

		// Reality: finish the writing; the second step unblocks and leads.
		await page.getByLabel('Mark Write the eight pages done').click();
		await expect(page.getByText('waits on Write the eight pages')).toHaveCount(0);

		// Log time on the survivor through the popover (one-tap reality).
		await page.getByLabel('Log time on Print and bind').click();
		await page.getByRole('button', { name: '+30m' }).click();
		await expect(page.getByText('1 of 2 steps')).toBeVisible();
	});

	test('delete confirms through a dialog, never silently', async ({ page, request }) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');
		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('A passing thought');
		await page.getByRole('button', { name: 'Create project' }).click();
		await expect(page.getByText('A passing thought')).toBeVisible();

		await page.getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByText('Delete "A passing thought"?')).toBeVisible();
		await page.getByRole('button', { name: 'Keep it' }).click();
		// The dialog animates out; wait for it to be gone so the page's Delete
		// button is the only one left (CI machines lose this race).
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(page.getByText('A passing thought')).toBeVisible();

		await page.getByRole('button', { name: 'Delete' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByText('A passing thought')).toHaveCount(0);
	});
	test('create never fails silently: a cleared step estimate surfaces an error', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');

		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('Quiet failure hunt');
		// Manual step row (zero AI keys), then invalidate its minutes.
		await page.getByRole('button', { name: 'Add a step' }).click();
		await page.getByLabel('Step 1', { exact: true }).fill('Only step');
		await page.getByLabel('Step 1 minutes').fill('3'); // below min(5)
		await page.getByRole('button', { name: 'Create project' }).click();
		// The button is no longer a dead end: an error line appears.
		await expect(page.getByRole('alert')).toBeVisible();
		// Fix it and create for real.
		await page.getByLabel('Step 1 minutes').fill('30');
		await page.getByRole('button', { name: 'Create project' }).click();
		await expect(page.getByText('Quiet failure hunt')).toBeVisible();
		await expect(page.getByText('Only step')).toBeVisible();
	});

	test('board and timeline views: menu-move persists, bars carry labels', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');
		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('Board trip');
		await page.getByRole('button', { name: 'Create project' }).click();
		await expect(page.getByText('Add a step or two and the schedule appears.')).toBeVisible();
		await page.getByRole('button', { name: 'Add step' }).click();
		await page.getByLabel('The step').fill('Sand the frame');
		await page.getByLabel('Likely effort (minutes)').fill('60');
		await page.getByRole('button', { name: 'Add step', exact: true }).last().click();
		await expect(page.getByText('Sand the frame')).toBeVisible();

		// Board: the card starts in To do; the menu moves it (drag is a
		// desktop-only enhancement HTML5 events cannot exercise here).
		await page.getByRole('tab', { name: 'Board' }).click();
		await expect(page.getByRole('group', { name: 'To do column' })).toBeVisible();
		await page.getByRole('button', { name: 'Step actions for Sand the frame' }).click();
		await page.getByRole('menuitem', { name: 'Move to In progress' }).click();
		// The card lands in its new column before we trust persistence.
		await expect(
			page.getByRole('group', { name: 'In progress column' }).getByText('Sand the frame')
		).toBeVisible();
		// Persisted: reload, still in progress.
		//
		// Do NOT reopen the project here. Which card is expanded now rides the URL
		// as `?p=<id>` (projects.svelte writes it in `writeUrlState`, and a mount
		// effect reads it back), so the reload lands with "Board trip" ALREADY open
		// on its Board tab — `?tab=` carries that the same way. Clicking the header
		// row again would call `select()` with the id it already holds, and that
		// path collapses the card. The tab then genuinely does not exist, which is
		// exactly how this test used to fail: not a stale selector, a stale
		// assumption about what a reload throws away.
		await page.reload();
		await expect(page.getByRole('tab', { name: 'Board' })).toBeVisible();
		await page.getByRole('tab', { name: 'Board' }).click();
		await page.getByRole('button', { name: 'Step actions for Sand the frame' }).click();
		await expect(page.getByRole('menuitem', { name: 'Move to To do' })).toBeVisible();
		await page.keyboard.press('Escape');

		// Timeline: the bar announces itself with dates.
		//
		// Spelled, not numeric. The label is built from `formatCalendarDate`, whose
		// default style is `{ month: 'short', day: 'numeric' }` — "Aug 3", not
		// "08/03" — so the old `\d\d/\d\d` regex stopped matching when dates became
		// spelled and nothing said so, because the suite was not running. Matching
		// the month as `\w{3}` rather than naming months keeps this from being a
		// second thing to update every time the format is tuned, while still
		// proving the bar announces a RANGE and not just its title.
		await page.getByRole('tab', { name: 'Timeline' }).click();
		await expect(page.getByLabel(/Sand the frame, \w{3} \d{1,2} to \w{3} \d{1,2}/)).toBeVisible();
		// The today marker is a chip reading "today, <date>" — it stopped being the
		// bare word when the markers became readable chips instead of colliding
		// inline labels. Asserting the date alongside it is the stronger check
		// anyway: a marker that says "today" and names a day proves the timeline is
		// anchored to the user's LOCAL today rather than a UTC slice, which is the
		// thing that would actually be wrong here.
		await expect(page.getByText(/today, \w{3} \d{1,2}/)).toBeVisible();
	});

	test('a project past its date moves to the calm shelf and comes back with a new date', async ({
		page,
		request
	}) => {
		await loginOnboarded(page, request);
		await page.goto('/projects');
		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('Yesterday thing');
		await fillFinishBy(page, '2026-01-01');
		await page.getByRole('button', { name: 'Create project' }).click();

		// Straight onto the derived shelf: collapsed section with the count.
		const shelf = page.getByRole('button', { name: /Past their date/ });
		await expect(shelf).toBeVisible();
		await shelf.click();
		// The freshly created project is already expanded inside the shelf.
		await expect(page.getByText('Yesterday thing')).toBeVisible();
		await expect(page.getByText('Pendi paused its sessions', { exact: false })).toBeVisible();

		// Give it a new date → it returns to the active list.
		await page.getByRole('button', { name: 'Give it a new date' }).click();
		await fillFinishBy(page, '2027-01-01');
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByRole('button', { name: /Past their date/ })).toHaveCount(0);
		await expect(page.getByText('Yesterday thing')).toBeVisible();
	});
});

test.describe('the How you focus section (Life > You) persists dials', () => {
	test('a dial picked in How you focus survives a reload', async ({ page, request }) => {
		await loginOnboarded(page, request);
		// Focus dials moved out of Settings into the You tab's collapsed section.
		await page.goto('/life?tab=you');
		await page.getByRole('button', { name: 'How you focus' }).click();
		// Each dial is a single-select SegmentedControl (a toggle group), so the
		// options expose radio semantics: role=radio + aria-checked.
		await expect(page.getByRole('radio', { name: 'The hard part' })).toBeVisible();

		// Pick a side; the shared quiet autosave persists it.
		await page.getByRole('radio', { name: 'The hard part' }).click();
		await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();

		await page.reload();
		await page.getByRole('button', { name: 'How you focus' }).click();
		await expect(page.getByRole('radio', { name: 'The hard part' })).toHaveAttribute(
			'aria-checked',
			'true'
		);

		// Tap again to clear — unset must mean exactly the usual planning.
		await page.getByRole('radio', { name: 'The hard part' }).click();
		await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
		await page.reload();
		await page.getByRole('button', { name: 'How you focus' }).click();
		await expect(page.getByRole('radio', { name: 'The hard part' })).toHaveAttribute(
			'aria-checked',
			'false'
		);
	});
});
