import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { API_URL, MOCK_PASSWORD, expectDayView, formLogin, mintSession } from './helpers';

// Pairing a project to a commitment, driven through the real stack.
//
// The bug this closes: a project that BELONGS to the job (the report, the
// deliverable) was modeled exactly like a personal one, so the engine swept its
// sessions into the free window and the user got evening work for effort they
// were already sitting at a desk for. Paired `during`, the same session lands
// inside the commitment's own hours.
//
// The engine suite proves the placement math. This proves the WIRING: the form
// writes a pairing the API accepts, the API persists it, and the day plan the
// server generates puts the session where the pairing says. Every layer in one
// pass, which is the part unit tests structurally cannot cover.

const COMMITMENT_ID = 'c-e2e-work';

/** An onboarded profile that actually has a commitment to pair to. */
async function seedProfileWithWork(ctx: APIRequestContext, token: string): Promise<void> {
	const res = await ctx.post(`${API_URL}/profile`, {
		headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
		data: {
			name: 'E2E Pairing',
			dob: '1995-05-15',
			age: 30,
			sex: 'prefer_not_to_say',
			wake: '07:00',
			sleep: '23:00',
			location: { label: 'Lisbon' },
			commitments: [
				{
					id: COMMITMENT_ID,
					type: 'work',
					label: 'Day job',
					days: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'],
					start: '09:00',
					end: '17:00',
					commuteMin: 0
				}
			],
			consent: {
				acceptedAt: new Date().toISOString(),
				privacyVersion: '2026-06-19',
				termsVersion: '2026-06-19'
			}
		}
	});
	if (!res.ok()) {
		throw new Error(`seedProfileWithWork failed: HTTP ${res.status()} — ${await res.text()}`);
	}
}

async function login(page: Page, request: APIRequestContext): Promise<string> {
	const { token, email } = await mintSession(request, { name: 'E2E Pairing' });
	await seedProfileWithWork(request, token);
	await formLogin(page, email, MOCK_PASSWORD);
	await expectDayView(page);
	return token;
}

/** Minutes past midnight of an ISO instant, read in UTC (the plan's own frame). */
const minutesOf = (iso: string): number => {
	const m = /T(\d{2}):(\d{2})/.exec(iso)!;
	return Number(m[1]) * 60 + Number(m[2]);
};

test.describe('a project paired to a commitment', () => {
	test('the form offers the pairing, and the day honors it', async ({ page, request }) => {
		const token = await login(page, request);
		await page.goto('/projects');

		// ── The manual form (the path the chat tool mirrors 1:1) ──────────────
		await page.getByRole('button', { name: 'New project' }).click();
		await page.getByLabel('What are you building?').fill('Quarterly report');

		// The picker lists the commitment, and choosing it reveals the timing.
		// shadcn's Select trigger takes its accessible name from the Form.Label.
		await page.getByRole('button', { name: /Part of/ }).click();
		await page.getByRole('option', { name: /Day job/ }).click();
		await expect(page.getByText('It runs on the days Day job runs.')).toBeVisible();
		// `work` hosts its own work, so `during` is the offered default.
		await expect(page.getByRole('radio', { name: /During Day job's hours/ })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await page.getByRole('button', { name: 'Create project' }).click();
		await expect(page.getByText('Quarterly report')).toBeVisible();

		// ── The pairing round-trips through the API ───────────────────────────
		const list = await request.get(`${API_URL}/projects`, {
			headers: { Authorization: `Bearer ${token}` }
		});
		expect(list.ok()).toBe(true);
		const projects = (await list.json()) as {
			project: { id: string; title: string; commitment?: { id: string } };
		}[];
		const saved = projects.find((p) => p.project.title === 'Quarterly report');
		expect(saved?.project.commitment?.id).toBe(COMMITMENT_ID);

		// ── The day plan puts the session inside the commitment's hours ───────
		// A step gives the fill something to place.
		await page.getByRole('button', { name: 'Add step' }).click();
		await page.getByLabel('The step').fill('Draft the summary');
		await page.getByRole('button', { name: 'Add step', exact: true }).last().click();
		await expect(page.getByText('Draft the summary')).toBeVisible();

		const projectId = saved!.project.id;
		// The generate endpoint takes the profile it should plan against.
		const me = await request.get(`${API_URL}/profile`, {
			headers: { Authorization: `Bearer ${token}` }
		});
		expect(me.ok()).toBe(true);
		const plan = await request.post(`${API_URL}/plans/generate`, {
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
			data: {
				profile: await me.json(),
				date: new Date().toISOString().slice(0, 10),
				refine: false // deterministic only: the placement is the subject, not the copy
			}
		});
		expect(plan.ok(), `generate failed: ${await plan.text()}`).toBe(true);
		const { blocks } = (await plan.json()) as {
			blocks: { uid?: string; start: string; end: string }[];
		};
		const session = blocks.find((b) => b.uid?.startsWith(`project-${projectId}-`));
		expect(session, 'the paired project should hold a session today').toBeDefined();

		// The whole point: inside 09:00-17:00, not swept into the evening.
		expect(minutesOf(session!.start)).toBeGreaterThanOrEqual(9 * 60);
		expect(minutesOf(session!.end)).toBeLessThanOrEqual(17 * 60);

		// And genuinely NESTED in the commitment, not merely early in the day:
		// the commitment block covering those hours is right there in the same
		// plan, which is exactly the block that used to push this session out.
		const commitment = blocks.find(
			(b) => b.uid?.startsWith('commit-') && minutesOf(b.start) === 9 * 60
		);
		expect(commitment, 'the day should still carry the commitment itself').toBeDefined();
		expect(minutesOf(session!.start)).toBeGreaterThanOrEqual(minutesOf(commitment!.start));
		expect(minutesOf(session!.end)).toBeLessThanOrEqual(minutesOf(commitment!.end));
	});
});
