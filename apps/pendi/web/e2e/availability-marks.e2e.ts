import { expect, test, type APIRequestContext } from '@playwright/test';
import {
	API_URL,
	expectDayView,
	formLogin,
	MOCK_PASSWORD,
	mintSession,
	seedProfile,
	type MintedSession
} from './helpers';

// The hand-drawn availability graph on the friend info page: a vertical drag on
// a day column adds ONE free-time window, a day holds as many windows as the
// person drew, dragging a bar moves that window, the × offered by the bar you
// point at removes that window alone, the eraser beside the date clears the
// whole day, and the other side of the friendship reads the same rows. Manual
// only by contract — nothing here is computed, so the API's answers must be
// exactly what was drawn.

const auth = (s: MintedSession) => ({ Authorization: `Bearer ${s.token}` });

/** A mark as the wire carries it. `id` is opaque and server-assigned — the type
 *  says so — so nothing here may predict its VALUE. */
type WireMark = {
	id?: unknown;
	user: string;
	date: string;
	start: string;
	end: string;
};

/** What was drawn, with the id stripped. Comparing whole rows against a literal
 *  would pin the id by value, which is exactly what "opaque" forbids: a row
 *  written before multi-window support derives its id from the old composite
 *  `[user, date]` record id, a row written since gets a random one, and a test
 *  that knows the difference is a test that will be wrong about production. */
const drawn = (rows: WireMark[]) =>
	rows.map(({ user, date, start, end }) => ({ user, date, start, end }));

/** …and separately, that every drawn mark can be addressed. A bar the user can
 *  see but cannot delete is the failure this asserts against; the per-window ×
 *  has nothing to send without it. */
const addressable = (rows: WireMark[]) =>
	rows.every((r) => typeof r.id === 'string' && r.id.length > 0);

/** The same wall-clock time written the 12-hour way. Every bar is NAMED for the
 *  window it stands for — a day holds several, so a name that only said "your
 *  availability" would match all of them — and that name runs through the
 *  account's clock preference, so these matchers accept either reading rather
 *  than pinning one. */
function ampm(hhmm: string): string {
	const [h, m] = hhmm.split(':').map(Number);
	return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
const clock = (hhmm: string) => `(${hhmm}|${ampm(hhmm)})`;
/** Any bar of mine on this date. */
const myBars = (date: string) => new RegExp(`^Move your free time .+ on ${date}$`);
/** The one that starts here. */
const myBarAt = (date: string, start: string) =>
	new RegExp(`^Move your free time ${clock(start)}.* on ${date}$`);
/** …and its × — the control that removes THAT window and nothing else. */
const removeBarAt = (date: string, start: string) =>
	new RegExp(`^Remove your free time ${clock(start)}.* on ${date}$`);

function localToday(): string {
	const d = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function makeFriends(
	request: APIRequestContext,
	a: MintedSession,
	b: MintedSession
): Promise<void> {
	// A asks by email; B accepts by A's id.
	await request.post(`${API_URL}/social/requests`, {
		headers: { 'Content-Type': 'application/json', ...auth(a) },
		data: { email: b.email }
	});
	const res = await request.post(`${API_URL}/social/friends/${a.user.id}/accept`, {
		headers: auth(b)
	});
	expect(res.ok()).toBe(true);
}

test('drawing on the graph saves my window, both sides read it, the eraser clears the day', async ({
	page,
	request
}) => {
	const a = await mintSession(request, { name: 'Avail Artist' });
	const b = await mintSession(request, { name: 'Avail Friend' });
	await seedProfile(request, a.token);
	await seedProfile(request, b.token);
	await makeFriends(request, a, b);

	await formLogin(page, a.email, MOCK_PASSWORD);
	await expectDayView(page);
	await page.goto(`/social/f/${b.user.id}/info`);

	const date = localToday();
	const column = page.getByRole('button', {
		name: `Drag to mark when you're free on ${date}`
	});
	await column.scrollIntoViewIfNeeded();
	const box = await column.boundingBox();
	expect(box).not.toBeNull();

	// Draw 12:00 → 18:00: a vertical drag over the middle of today's column.
	const saved = page.waitForResponse(
		(r) => r.url().includes('/social/availability-marks') && r.request().method() === 'PUT'
	);
	const x = box!.x + box!.width / 2;
	await page.mouse.move(x, box!.y + box!.height * 0.5);
	await page.mouse.down();
	await page.mouse.move(x, box!.y + box!.height * 0.75, { steps: 8 });
	await page.mouse.up();
	expect((await saved).status(), 'the drag PUT must succeed').toBe(200);

	// The bar exists: the eraser beside the date only appears once I have drawn
	// something there, and the bar itself carries the window it stands for.
	const clearBtn = page.getByRole('button', {
		name: `Clear your availability on ${date}`
	});
	await expect(clearBtn).toBeVisible();
	await expect(page.getByRole('button', { name: myBars(date) })).toHaveCount(1);

	// The API holds exactly what was drawn…
	const mine = await request.get(
		`${API_URL}/social/availability-marks?friend=${b.user.id}&from=${date}&days=1`,
		{ headers: auth(a) }
	);
	const mineRows = (await mine.json()) as WireMark[];
	expect(drawn(mineRows)).toEqual([{ user: a.user.id, date, start: '12:00', end: '18:00' }]);
	expect(addressable(mineRows), 'a drawn mark comes back with an id').toBe(true);
	// …and the friend reads the same rows from their side of the pair.
	const theirs = await request.get(
		`${API_URL}/social/availability-marks?friend=${a.user.id}&from=${date}&days=1`,
		{ headers: auth(b) }
	);
	const theirRows = (await theirs.json()) as WireMark[];
	expect(drawn(theirRows)).toEqual([{ user: a.user.id, date, start: '12:00', end: '18:00' }]);

	// Drag the whole interval around: grab my bar and shift it down two hours.
	// 15-min rows at 8px each → one hour is 32px, so 64px = +02:00 exactly.
	//
	// READ THIS BEFORE "FIXING" THE 14:00–20:00 BELOW. A move must MOVE the
	// window — one bar, at its new place — and that is the decided contract, not
	// a detail of the current build. But it holds for two different reasons
	// depending on which half of the multi-window work has landed:
	//
	//   before         the save path replaced the whole date, so a move sent
	//                  without an id landed as 14:00–20:00 by erasing the old row;
	//   end state      the save path merges, so a move must send the window's
	//                  OWN id for the server to re-draw that window; an id-less
	//                  move becomes a create and merges with where the bar used
	//                  to be — 12:00–18:00 ∪ 14:00–20:00 = 12:00–20:00.
	//
	// The graph now sends the window's own id (`endGrab` → `writeWindow`), which
	// is the graph's half of that pair. The API's half is the service switching
	// from the one-window-per-day write to the merging one; until it lands, the
	// id is sent to an endpoint that ignores it and replaces the date, which
	// happens to give the same answer here. The two repairs that look available
	// from inside one track are both wrong: asserting 12:00–20:00 pins "a move
	// stacks onto its old position", which is the inverse of the contract, and
	// dropping the id from the graph un-fixes the half that is done. If this is
	// red, the fix is the missing half of the pair, not this line.
	const bar = page.getByRole('button', { name: myBars(date) });
	await expect(bar).toBeVisible();
	const barBox = await bar.boundingBox();
	expect(barBox).not.toBeNull();
	const moved = page.waitForResponse(
		(r) => r.url().includes('/social/availability-marks') && r.request().method() === 'PUT'
	);
	const bx = barBox!.x + barBox!.width / 2;
	const by = barBox!.y + barBox!.height / 2;
	await page.mouse.move(bx, by);
	await page.mouse.down();
	await page.mouse.move(bx, by + 64, { steps: 6 });
	await page.mouse.up();
	expect((await moved).status(), 'the move PUT must succeed').toBe(200);
	await expect
		.poll(async () => {
			const res = await request.get(
				`${API_URL}/social/availability-marks?friend=${b.user.id}&from=${date}&days=1`,
				{ headers: auth(a) }
			);
			return drawn((await res.json()) as WireMark[]);
		})
		.toEqual([{ user: a.user.id, date, start: '14:00', end: '20:00' }]);

	// The eraser beside the date cancels the whole day — every window I drew on
	// it, in one gesture — gone from the graph and from the API.
	await clearBtn.click();
	await expect(clearBtn).toHaveCount(0);
	await expect
		.poll(async () => {
			const res = await request.get(
				`${API_URL}/social/availability-marks?friend=${b.user.id}&from=${date}&days=1`,
				{ headers: auth(a) }
			);
			return ((await res.json()) as unknown[]).length;
		})
		.toBe(0);
});

test('a day holds several windows: a second drag adds one, and its × removes only it', async ({
	page,
	request
}) => {
	// The reason the whole multi-window change exists: free before work and free
	// again after dinner is one ordinary Tuesday, and a day used to hold exactly
	// one of the two. Two DISJOINT windows are the case that proves it — they
	// neither overlap nor touch, so there is nothing for the merge to fold, and
	// both must stand as their own row with their own id.
	//
	// LIKE THE DRAG ABOVE, THIS NEEDS BOTH HALVES. The graph sends what it should
	// (no id on a fresh draw, the window's own id on a re-draw); the API service
	// has to be on the merging `saveWindow` for a second draw to ADD rather than
	// replace the date. Until it is, the second draw wipes the first and this
	// goes red — which is the missing half, not a wrong expectation. It is kept
	// apart from the draw/move/clear test on purpose, so a failure says which of
	// the two it is.
	const a = await mintSession(request, { name: 'Two Windows' });
	const b = await mintSession(request, { name: 'Two Friend' });
	await seedProfile(request, a.token);
	await seedProfile(request, b.token);
	await makeFriends(request, a, b);

	await formLogin(page, a.email, MOCK_PASSWORD);
	await expectDayView(page);
	await page.goto(`/social/f/${b.user.id}/info`);

	const date = localToday();
	const mine = async () => {
		const res = await request.get(
			`${API_URL}/social/availability-marks?friend=${b.user.id}&from=${date}&days=1`,
			{ headers: auth(a) }
		);
		return drawn((await res.json()) as WireMark[]);
	};
	const column = page.getByRole('button', {
		name: `Drag to mark when you're free on ${date}`
	});
	await column.scrollIntoViewIfNeeded();
	const box = await column.boundingBox();
	expect(box).not.toBeNull();
	const x = box!.x + box!.width / 2;
	/** A vertical drag over the day column, in fractions of the 24h it spans. */
	const drag = async (from: number, to: number) => {
		const put = page.waitForResponse(
			(r) => r.url().includes('/social/availability-marks') && r.request().method() === 'PUT'
		);
		await page.mouse.move(x, box!.y + box!.height * from);
		await page.mouse.down();
		await page.mouse.move(x, box!.y + box!.height * to, { steps: 8 });
		await page.mouse.up();
		expect((await put).status(), 'the draw PUT must succeed').toBe(200);
	};

	await drag(0.5, 0.75); // 12:00 → 18:00
	await expect.poll(mine).toEqual([{ user: a.user.id, date, start: '12:00', end: '18:00' }]);

	await drag(0.25, 0.375); // 06:00 → 09:00, nowhere near the first
	await expect.poll(mine).toEqual([
		{ user: a.user.id, date, start: '06:00', end: '09:00' },
		{ user: a.user.id, date, start: '12:00', end: '18:00' }
	]);
	// Both are on screen, each as its own bar named for its own hours.
	await expect(page.getByRole('button', { name: myBars(date) })).toHaveCount(2);
	await expect(page.getByRole('button', { name: myBarAt(date, '12:00') })).toBeVisible();
	// …and a day of windows is not a day of buttons. The pointer is sitting at
	// the end of the second drag (09:00), so the afternoon window is one nobody
	// is pointing at: its × is mounted — a tab stop, and an action a screen
	// reader can still reach — but transparent and inert, which is also what
	// keeps it from eating a drag aimed at the day underneath.
	const idleX = page.getByRole('button', { name: removeBarAt(date, '12:00') });
	await expect(idleX).toHaveCSS('opacity', '0');
	await expect(idleX).toHaveCSS('pointer-events', 'none');

	// The × removes THAT window and leaves the other alone — the gesture the
	// per-window id exists for, since the only delete that used to exist
	// addressed a whole DATE.
	//
	// It is offered by the window being pointed at, one at a time, so pointing
	// comes first: every bar wearing its own × permanently cannot be laid out,
	// two windows being able to sit 15 minutes — 8px — apart. Hovering the bar
	// is what a hand does before reaching for its button, and it is what makes
	// the button hittable; a click without it fails the "receives pointer
	// events" check rather than removing anything. Both ×s stay in the DOM
	// either way, which is why `getByRole` finds this one at all.
	await page.getByRole('button', { name: myBarAt(date, '06:00') }).hover();
	await page.getByRole('button', { name: removeBarAt(date, '06:00') }).click();
	await expect.poll(mine).toEqual([{ user: a.user.id, date, start: '12:00', end: '18:00' }]);
	await expect(page.getByRole('button', { name: myBars(date) })).toHaveCount(1);
	await expect(page.getByRole('button', { name: myBarAt(date, '12:00') })).toBeVisible();

	// …and the day's own gesture still takes the rest in one go.
	await page.getByRole('button', { name: `Clear your availability on ${date}` }).click();
	await expect.poll(mine).toEqual([]);
});

test('a stranger cannot read the pair, and an overlapping redraw is ONE window', async ({
	request
}) => {
	const a = await mintSession(request, { name: 'Avail A' });
	const b = await mintSession(request, { name: 'Avail B' });
	const stranger = await mintSession(request, { name: 'Avail Stranger' });
	await makeFriends(request, a, b);

	const date = localToday();
	// Draw 09:00–11:00, then draw 09:00–12:00 over the top of it. Two of one
	// person's windows must never cover the same minute once a write has settled
	// the date, so the answer is the single merged 09:00–12:00 — and because the
	// second draw swallows the first, that is the answer under BOTH the
	// one-window-per-day write and the merging one that replaces it. The other
	// half of the contract — two DISJOINT draws standing as two rows — is the
	// second-window step of the graph test above, which needs the merging write
	// to be true; this one holds either way, which is why it lives apart from it.
	for (const [start, end] of [
		['09:00', '11:00'],
		['09:00', '12:00']
	]) {
		const res = await request.put(`${API_URL}/social/availability-marks`, {
			headers: { 'Content-Type': 'application/json', ...auth(a) },
			data: { date, start, end }
		});
		expect(res.ok()).toBe(true);
	}
	const rows = await request.get(
		`${API_URL}/social/availability-marks?friend=${a.user.id}&from=${date}&days=1`,
		{ headers: auth(b) }
	);
	const body = (await rows.json()) as WireMark[];
	expect(drawn(body)).toEqual([{ user: a.user.id, date, start: '09:00', end: '12:00' }]);
	expect(addressable(body), "the friend's view can address the window too").toBe(true);

	// No friendship → no marks; the surface defines who may look.
	const denied = await request.get(
		`${API_URL}/social/availability-marks?friend=${a.user.id}&from=${date}&days=1`,
		{ headers: auth(stranger) }
	);
	expect(denied.status()).toBe(404);
});

test('computed free time is sharing-gated, and shows the friend free without anyone drawing', async ({
	page,
	request
}) => {
	const a = await mintSession(request, { name: 'Free A' });
	const b = await mintSession(request, { name: 'Free B' });
	await seedProfile(request, a.token);
	await seedProfile(request, b.token);
	await makeFriends(request, a, b);

	const date = localToday();
	const freeFor = async (viewer: MintedSession) =>
		(await (
			await request.get(
				`${API_URL}/social/availability-free?friend=${b.user.id}&from=${date}&days=1`,
				{ headers: auth(viewer) }
			)
		).json()) as { user: string; date: string; start: string; end: string }[];

	// Before B shares: A sees only their OWN computed free time, never B's.
	const before = await freeFor(a);
	expect(before.length).toBeGreaterThan(0);
	expect(before.some((f) => f.user === b.user.id)).toBe(false);
	expect(before.every((f) => f.user === a.user.id)).toBe(true);

	// B turns on "share my open hours" → B's computed free becomes visible to A.
	const shared = await request.patch(`${API_URL}/social/friends/${a.user.id}/sharing`, {
		headers: { 'Content-Type': 'application/json', ...auth(b) },
		data: { share: true }
	});
	expect(shared.ok()).toBe(true);
	const after = await freeFor(a);
	const bFree = after.filter((f) => f.user === b.user.id);
	expect(bFree.length).toBeGreaterThan(0);

	// In the UI, hovering inside one of B's computed-free windows names B — with
	// zero manual marks drawn (the whole point: derived from the day plan).
	const mid = bFree[0];
	const midMin = (toMinutes(mid.start) + toMinutes(mid.end)) / 2;
	await formLogin(page, a.email, MOCK_PASSWORD);
	await expectDayView(page);
	await page.goto(`/social/f/${b.user.id}/info`);
	const column = page.getByRole('button', { name: `Drag to mark when you're free on ${date}` });
	await column.scrollIntoViewIfNeeded();
	// Wait for the computed layer to arrive (it generates day plans server-side).
	const box = await column.boundingBox();
	expect(box).not.toBeNull();
	const y = box!.y + (midMin / 1440) * box!.height;
	await expect
		.poll(
			async () => {
				await page.mouse.move(box!.x + box!.width / 2, y);
				await page.mouse.move(box!.x + box!.width / 2 + 1, y);
				const texts = await page
					.locator('.pointer-events-none')
					.filter({ hasText: /·/ })
					.allTextContents();
				return texts.join(' ');
			},
			{ timeout: 15_000 }
		)
		.toContain('Free B');
});

test("a friend's drawn mark shows on MY screen as a bar with their face", async ({
	page,
	request
}) => {
	// Drawing a mark is a statement — "I'm free then" — so it has to be visible
	// as itself on the other side, not dissolved into a tint you must hover to
	// read. Only my own bar used to render; everyone else's was invisible.
	const a = await mintSession(request, { name: 'Bar Watcher' });
	const b = await mintSession(request, { name: 'Bar Drawer' });
	await seedProfile(request, a.token);
	await seedProfile(request, b.token);
	await makeFriends(request, a, b);

	const date = localToday();
	const put = await request.put(`${API_URL}/social/availability-marks`, {
		headers: { 'Content-Type': 'application/json', ...auth(b) },
		data: { date, start: '14:00', end: '17:30' }
	});
	expect(put.ok()).toBe(true);

	await formLogin(page, a.email, MOCK_PASSWORD);
	await expectDayView(page);
	await page.goto(`/social/f/${b.user.id}/info`);

	// Their bar, named and placed — and it is NOT the draggable one (that's mine).
	// (The clock reads 12h or 24h depending on the account's preference.)
	const theirBar = page.getByRole('img', {
		name: new RegExp(`Bar Drawer marked free .*(14:00|2:00 PM).* on ${date}`)
	});
	await expect(theirBar).toBeVisible();
	// Matched against the CURRENT name of my own bars, so this can still fail: a
	// regression that rendered the viewer's lane from someone else's rows would
	// put a draggable bar here, and a matcher left pointing at a name the graph
	// stopped using would have gone quietly vacuous instead of catching it.
	await expect(page.getByRole('button', { name: myBars(date) })).toHaveCount(0);
	// Their face rides at the end of it.
	await expect(theirBar.getByText('BD')).toBeVisible();

	// …and their mark did NOT bleed into the tint. B never turned sharing on, so
	// the only open time here is MINE — the tint must stay at the one-of-two step
	// of the ramp everywhere, including straight through B's bar. Setting time
	// aside is its own signal; washing it into the heat would gloss over the one
	// thing on this graph someone chose to do.
	// The bar is drawn from the fast layer; the tint waits on day-plan
	// generation, so read it only once that has actually landed.
	const column = page.getByRole('button', { name: `Drag to mark when you're free on ${date}` });
	const alphas = () =>
		column.evaluate((el) =>
			[...el.querySelectorAll('div')]
				.map((d) => {
					const m = (d.getAttribute('style') || '').match(/foreground\) (\d+)%/);
					return m ? Number(m[1]) : null;
				})
				.filter((x): x is number => x != null)
		);
	await expect
		.poll(async () => (await alphas()).length, {
			timeout: 15_000,
			message: 'my own open time still tints'
		})
		.toBeGreaterThan(0);
	expect(new Set(await alphas()).size, 'one contributor means exactly one tint level').toBe(1);
});

test('my own free time tints the DM even when the friend does not share (half, not empty)', async ({
	page,
	request
}) => {
	// The bug: a friend DM used to tint ONLY the friend, so my own afternoon free
	// showed nothing — an empty graph even though I'm free. Now I count too, so
	// out of two people my own free alone is half the full tint.
	const a = await mintSession(request, { name: 'Solo A' });
	const b = await mintSession(request, { name: 'Solo B' });
	await seedProfile(request, a.token);
	await seedProfile(request, b.token);
	await makeFriends(request, a, b);
	// B deliberately does NOT share — so only my own computed free is visible.

	const date = localToday();
	await formLogin(page, a.email, MOCK_PASSWORD);
	await expectDayView(page);
	await page.goto(`/social/f/${b.user.id}/info`);
	const column = page.getByRole('button', { name: `Drag to mark when you're free on ${date}` });
	await column.scrollIntoViewIfNeeded();
	// My own day-plan free tints at HALF (1 of 2) — present, and never the full
	// tint (that would claim the friend is free too, which they haven't shared).
	const alphas = async () =>
		column.evaluate((el) =>
			[...el.querySelectorAll('div')]
				.map((d) => {
					const m = (d.getAttribute('style') || '').match(/foreground\) (\d+)%/);
					return m ? Number(m[1]) : null;
				})
				.filter((x): x is number => x != null)
		);
	await expect.poll(async () => (await alphas()).length, { timeout: 15_000 }).toBeGreaterThan(0);
	const seen = await alphas();
	expect(Math.max(...seen)).toBeLessThan(30); // half, never full
});

function toMinutes(hhmm: string): number {
	const [h, m] = hhmm.split(':').map(Number);
	return h * 60 + m;
}

test('a matrix that is still working says so, instead of looking empty', async ({
	page,
	request
}) => {
	// Computing the tint is the slow half: a day plan per person per day, each
	// cold one waiting on a weather call. Bare columns during that window are
	// indistinguishable from "nobody here is ever free", which is a lie the
	// graph tells confidently. Held open here so the state is deterministic
	// rather than a race against a warm cache.
	const a = await mintSession(request, { name: 'Slow Watcher' });
	const b = await mintSession(request, { name: 'Slow Friend' });
	await seedProfile(request, a.token);
	await seedProfile(request, b.token);
	await makeFriends(request, a, b);

	let release: (() => void) | null = null;
	const held = new Promise<void>((r) => (release = r));
	await page.route('**/social/availability-free**', async (route) => {
		await held;
		await route.continue();
	});

	await formLogin(page, a.email, MOCK_PASSWORD);
	await expectDayView(page);
	await page.goto(`/social/f/${b.user.id}/info`);

	const working = page.getByText("Working out when everyone's free");
	await expect(working).toBeVisible();
	// And the columns are visibly unanswered, not blank.
	const column = page.getByRole('button', { name: /Drag to mark when you're free/ }).first();
	await expect(column.locator('.animate-pulse').first()).toBeVisible();

	// Hovering mid-load must not claim nobody is free — it doesn't know yet.
	const box = await column.boundingBox();
	await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height * 0.6);
	await expect(page.getByText('Nobody free then')).toHaveCount(0);

	release!();
	await expect(working).toBeHidden();
	await expect(column.locator('.animate-pulse')).toHaveCount(0);
	// …and the answer it was waiting for actually lands.
	await expect
		.poll(async () =>
			column.evaluate(
				(el) =>
					[...el.querySelectorAll('div')].filter((d) =>
						(d.getAttribute('style') || '').includes('foreground)')
					).length
			)
		)
		.toBeGreaterThan(0);
});
