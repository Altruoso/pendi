import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { zod4Client } from 'sveltekit-superforms/adapters';
import { CreateProjectRequest, CreateProjectStepRequest, OnboardingProfile } from '@pendi/types';
import { initRuntime } from './runtime.js';
import { CreateCircleForm, EMOJI_TOO_BIG } from './components/circles/circle-form.js';

/**
 * The boot seam, and what a person actually reads because of it.
 *
 * Four forms in this package hand `zod4Client` a request schema and render
 * `Form.FieldErrors` under it, with no error map of their own — the Life tab's
 * bio, a project's description, a step's note, a circle's name. Every one of
 * them answered a long paste as a parser ("Too big: expected string to have
 * <=500 characters"), and not one of them was doing anything wrong: there was
 * nowhere to put the sentence that was not one form's private business.
 *
 * `initRuntime` is that place. Both shells call it at module scope before any
 * page mounts, and it is the one function the API never calls — which is the
 * whole design: the server keeps zod's operator and bound in its logs, and the
 * client asks for words instead.
 *
 * These run the REAL validator each form hands superforms rather than a
 * re-implementation, because the claim is about composition: a global map is
 * only as true as the message that survives the adapter.
 */
const STOCK_ZOD = /^Too (big|small)\b|^Invalid input\b/i;

/** Process-wide config, so no test may leave it installed for the next file. */
afterEach(() => z.config({ customError: undefined }));

const boot = () => initRuntime({ apiUrl: () => 'http://localhost:3000' });

/** What superforms would put under one field, through the form's own validator. */
async function fieldError(
	schema: Parameters<typeof zod4Client>[0],
	data: unknown,
	path: string
): Promise<string | undefined> {
	const result = await zod4Client(schema).validate(data as never);
	return result.success
		? undefined
		: result.issues.find((i) => (i.path ?? []).join('.') === path)?.message;
}

/** The smallest profile that parses, so `bio` is the only thing under test. */
const A_PROFILE = {
	name: 'Sam',
	age: 30,
	sex: 'female',
	wake: '07:00',
	sleep: '23:00',
	location: { label: 'Pune' }
} as const;

const BIO_MAX = OnboardingProfile.shape.bio.unwrap().maxLength;
const DESCRIPTION_MAX = CreateProjectRequest.shape.description.unwrap().maxLength;
const NOTE_MAX = CreateProjectStepRequest.shape.note.unwrap().maxLength;

// The sentences are written out in full rather than built with `tooLong`, and
// only the ceiling is read off the schema. Asserting `tooLong('note', max)`
// would move both sides of the comparison together: a mutant that changed the
// shared sentence would leave every case here green while every form in the app
// said something else.
const CASES = [
	{
		what: 'a long paste into “About your life right now”',
		max: BIO_MAX,
		schema: OnboardingProfile,
		path: 'bio',
		at: (n: number) => ({ ...A_PROFILE, bio: 'x'.repeat(n) }),
		says: (max: number) => `That bit about your life is a little long — ${max} characters or fewer.`
	},
	{
		what: 'a project description that ran on',
		max: DESCRIPTION_MAX,
		schema: CreateProjectRequest,
		path: 'description',
		at: (n: number) => ({ title: 'Thesis', description: 'x'.repeat(n) }),
		says: (max: number) => `That description is a little long — ${max} characters or fewer.`
	},
	{
		what: 'a note on a project step',
		max: NOTE_MAX,
		schema: CreateProjectStepRequest,
		path: 'note',
		at: (n: number) => ({ title: 'Draft the outline', note: 'x'.repeat(n) }),
		says: (max: number) => `That note is a little long — ${max} characters or fewer.`
	},
	{
		what: 'a circle named at length',
		max: CreateCircleForm.shape.name.maxLength,
		schema: CreateCircleForm,
		path: 'name',
		at: (n: number) => ({ name: 'x'.repeat(n) }),
		says: (max: number) => `That name is a little long — ${max} characters or fewer.`
	}
] as const;

describe('the forms whose hard stop came off', () => {
	for (const c of CASES) {
		describe(c.what, () => {
			it('still has a ceiling behind it', () => {
				// The `maxlength` attribute came off these inputs on purpose, so the
				// schema's `.max()` is load-bearing UI. Relaxed while tidying a type,
				// it would leave the form accepting whatever it was handed.
				expect(c.max).toEqual(expect.any(Number));
			});

			it("answers in Pendi's words once the shell has booted", async () => {
				boot();
				const said = await fieldError(c.schema, c.at((c.max as number) + 1), c.path);
				expect(said).toBe(c.says(c.max as number));
				expect(said).not.toMatch(STOCK_ZOD);
			});

			it('takes everything up to the ceiling, so only the wording changed', async () => {
				boot();
				expect(await fieldError(c.schema, c.at(c.max as number), c.path)).toBeUndefined();
			});

			it('answers as a parser until a shell boots, which is what the API keeps', async () => {
				expect(await fieldError(c.schema, c.at((c.max as number) + 1), c.path)).toMatch(STOCK_ZOD);
			});
		});
	}

	it('asks for a circle name rather than counting characters', async () => {
		boot();
		const said = await fieldError(CreateCircleForm, { name: '' }, 'name');
		expect(said).toBe('Give it a name.');
		expect(said).not.toMatch(STOCK_ZOD);
	});

	it('leaves the emoji box saying the one thing a count cannot say', async () => {
		// The composition that had to be checked rather than assumed. This box's
		// ceiling is 8 UTF-16 units against an input showing ONE GLYPH, so its
		// sentence deliberately carries no number — and the shared one would put
		// the count back. A message written onto the check outranks any global map
		// in zod, which is what makes the app-wide install safe; here is the field
		// that proves it.
		boot();
		const said = await fieldError(CreateCircleForm, { name: 'Crew', emoji: '👨‍👩‍👧‍👦' }, 'emoji');
		expect(said).toBe(EMOJI_TOO_BIG);
		expect(said).not.toMatch(/\d/);
	});
});
