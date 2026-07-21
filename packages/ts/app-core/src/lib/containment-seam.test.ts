import { describe, expect, it } from 'vitest';
import {
	PlanBlock,
	type Commitment,
	type OnboardingProfile,
	type Project,
	type ProjectStep
} from '@pendi/types';
import { baselineEnergy, placeProjectBlocks } from '@pendi/engine';
import { resolveContainment, applyHeaderGutter, packGeometry } from '@pendi/ui/containment';

/**
 * The join nobody owned.
 *
 * The engine tests that it writes `parentUid` on a session carved out of its
 * commitment. `@pendi/ui` tests that it resolves a declared parent into a
 * nested box. Neither can test the other — engine does not depend on ui, ui
 * does not depend on engine — so both halves of the issue's headline promise
 * were verified alone and the seam between them was not verified at all. It
 * could have broken for weeks without a red build.
 *
 * This package is the only one depending on engine, ui AND types, which is why
 * the test lives here rather than beside either half.
 *
 * What it asserts is the definition-of-done item verbatim: a project session
 * paired `during` its commitment renders as a CHILD of that commitment, not as
 * a colliding lane beside it. Before this branch it drew as two events
 * fighting over the same column.
 */

const DATE = '2026-06-09';
const SLEEP_MIN = 23 * 60;
const iso = (hhmm: string) => `${DATE}T${hhmm}:00.000Z`;

const workCommitment: Commitment = {
	id: 'c-work',
	type: 'work',
	label: 'Work',
	days: ['MO', 'TU', 'WE', 'TH', 'FR'],
	start: '09:00',
	end: '17:00',
	commuteMin: 0
} as Commitment;

const profile = {
	wakeTime: '07:00',
	sleepTime: '23:00',
	commitments: [workCommitment],
	goals: [],
	essentials: { breaks: [] }
} as unknown as OnboardingProfile;

const project: Project = {
	id: 'P',
	title: 'The report',
	status: 'active',
	nature: ['obligation'],
	commitment: { id: 'c-work', timing: 'during' },
	log: [],
	createdAt: iso('00:00')
} as unknown as Project;

const step: ProjectStep = {
	id: 'P-a',
	projectId: 'P',
	title: 'Draft it',
	order: 0,
	dependsOn: [],
	status: 'todo',
	loggedMin: 0,
	estimateMin: 120,
	createdAt: iso('00:00')
} as unknown as ProjectStep;

const commitBlock = PlanBlock.parse({
	id: 'commit-work-0',
	uid: 'commit-work-0',
	title: 'Work',
	start: iso('09:00'),
	end: iso('17:00'),
	kind: 'work'
});

/** The engine's day, then round-tripped through the schema the API response is
 *  validated with — a field the wire drops fails here rather than silently. */
function placedDay(): PlanBlock[] {
	const curve = baselineEnergy(profile, DATE);
	const { blocks } = placeProjectBlocks(
		[commitBlock],
		profile,
		DATE,
		curve,
		SLEEP_MIN,
		[project],
		{ P: [step] },
		undefined,
		{ refDate: DATE }
	);
	return [commitBlock, ...blocks].map((b) => PlanBlock.parse(b));
}

const minutesOf = (t: string) => {
	const d = new Date(t);
	return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** The timeline's own pipeline, in its own order. */
function layout(blocks: PlanBlock[]) {
	const spans = blocks.map((b) => ({ start: minutesOf(b.start), end: minutesOf(b.end) }));
	const items = blocks.map((b, i) => ({
		uid: b.uid,
		parentUid: b.parentUid,
		start: spans[i]!.start,
		end: spans[i]!.end
	}));
	const containment = resolveContainment(items as never);
	const gutter = applyHeaderGutter(spans, containment as never, { gutter: 20, minSpan: 15 }) as {
		spans?: typeof spans;
		containment?: typeof containment;
	};
	const geometry = packGeometry(
		(gutter.spans ?? spans) as never,
		(gutter.containment ?? containment) as never
	);
	return { containment: containment as unknown as Record<string, unknown[]>, geometry };
}

describe('a during-paired session is a child of its commitment, not a lane beside it', () => {
	const blocks = placedDay();
	const session = blocks.find((b) => b.uid?.startsWith('project-P-'));
	const container = blocks.find((b) => b.uid?.startsWith('commit-'));

	it('the engine names the container on the session it carves out', () => {
		expect(session, 'the engine should place a during-paired session').toBeDefined();
		expect(session?.parentUid).toBe(container?.uid);
	});

	it('the parent survives the schema the wire is validated with', () => {
		// PlanBlock.parse already ran. A field the schema dropped would arrive
		// undefined here and the feature would be invisible to every client,
		// while both halves kept passing their own tests.
		expect(session?.parentUid).toBeTruthy();
	});

	it('the renderer resolves it as a DECLARED child, not one guessed from time', () => {
		const i = blocks.findIndex((b) => b.uid === session?.uid);
		const { containment } = layout(blocks);
		expect((containment.depth as number[])[i]).toBe(1);
		expect((containment.via as string[])[i]).toBe('declared');
	});

	it('the commitment keeps a single column, so the collision is gone not redrawn', () => {
		// The regression this exists to prevent: without containment the packer
		// saw two overlapping intervals and split the commitment into two
		// half-width columns, its own session fighting it for the space.
		const ci = blocks.findIndex((b) => b.uid === container?.uid);
		const { geometry } = layout(blocks);
		expect((geometry[ci] as { cols: number }).cols).toBe(1);
	});

	it('degrades to a sibling when the container is gone, rather than erroring', () => {
		// parentUid is a hint, never an invariant. A commitment deleted out from
		// under a paired project must leave the session on the day.
		const orphaned = blocks.filter((b) => !b.uid?.startsWith('commit-'));
		expect(() => layout(orphaned)).not.toThrow();
		const i = orphaned.findIndex((b) => b.uid === session?.uid);
		expect((layout(orphaned).containment.depth as number[])[i] ?? 0).toBe(0);
	});
});
