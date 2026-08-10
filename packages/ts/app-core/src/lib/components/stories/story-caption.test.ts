import { describe, expect, it } from 'vitest';
import { FinalizeStoryRequest, STORY_CAPTION_MAX } from '@pendi/types';
import { captionLength, captionOverBy, captionTooLong } from './story-caption.js';

/**
 * The story caption's ceiling, checked where the person can still act on it.
 *
 * The caption used to carry `maxlength`, so a pasted caption lost its tail with
 * nothing on screen and nothing announced. Removing the attribute only helps if
 * the refusal it was hiding actually reaches somebody — and for this field the
 * server cannot be that somebody: `postStory` uploads the media FIRST, so a
 * caption the API rejects costs a completed upload and comes back as a
 * serialized validation array, which `errorMessage` (rightly) will not show.
 *
 * So the check moved to the creator, and the test that matters is not that the
 * check exists but that it draws the SAME line the wire draws. Hence
 * {@link agreesWithTheWire} below, which asks the real request schema rather
 * than restating what it is believed to say.
 */

const parses = (caption: string) =>
	FinalizeStoryRequest.safeParse({
		storyId: 'story:1',
		audience: { allFriends: true, circleIds: [], userIds: [] },
		caption
	}).success;

describe('captionLength', () => {
	it('counts what the wire counts, which is the trimmed caption', () => {
		// `FinalizeStoryRequest.caption` is `.trim()`-ed before its `.max()`, and
		// the creator posts `caption.trim()`. Counting the padding would refuse a
		// caption the server would have taken.
		expect(captionLength('  hello  ')).toBe(5);
		expect(captionLength('\n\thello\n')).toBe(5);
		expect(captionLength('   ')).toBe(0);
	});
});

describe('captionOverBy', () => {
	it('takes a caption of exactly the ceiling', () => {
		expect(captionOverBy('a'.repeat(STORY_CAPTION_MAX))).toBe(0);
	});

	it('takes a full caption wrapped in whitespace the wire trims away', () => {
		expect(captionOverBy(`  ${'a'.repeat(STORY_CAPTION_MAX)}\n`)).toBe(0);
	});

	it('says how far past the ceiling a caption is', () => {
		expect(captionOverBy('a'.repeat(STORY_CAPTION_MAX + 1))).toBe(1);
		expect(captionOverBy('a'.repeat(STORY_CAPTION_MAX + 40))).toBe(40);
	});

	it('counts an emoji caption in the units the ceiling is written in', () => {
		// The realistic long caption. `.max()` measures `String.length`, so a
		// two-unit emoji costs two — the count shown must agree with the rule
		// enforced, or the person is told 140 when the wire has counted 280.
		expect(captionOverBy('🧡'.repeat(STORY_CAPTION_MAX / 2))).toBe(0);
		expect(captionOverBy('🧡'.repeat(STORY_CAPTION_MAX / 2 + 1))).toBe(2);
	});

	it('agreesWithTheWire: the same captions the request schema takes', () => {
		// The point of the whole module. Asked of the real schema, not of a
		// remembered version of it: if the wire's rule ever moves, this fails here
		// rather than in front of somebody who has just uploaded a video.
		const captions = [
			'',
			'   ',
			'a walk that turned into a whole afternoon',
			'a'.repeat(STORY_CAPTION_MAX),
			`  ${'a'.repeat(STORY_CAPTION_MAX)}  `,
			'a'.repeat(STORY_CAPTION_MAX + 1),
			'a'.repeat(STORY_CAPTION_MAX * 2),
			'🧡'.repeat(STORY_CAPTION_MAX / 2),
			'🧡'.repeat(STORY_CAPTION_MAX / 2 + 1)
		];
		for (const caption of captions) {
			expect(captionOverBy(caption) === 0, JSON.stringify(caption.slice(0, 20))).toBe(
				parses(caption)
			);
		}
	});
});

describe('captionTooLong', () => {
	it('states the ceiling the schema enforces, read off the shared constant', () => {
		// Never a number typed twice: a sentence carrying a stale ceiling is worse
		// than none, because it is confidently wrong about the only fact it has.
		expect(captionTooLong).toContain(String(STORY_CAPTION_MAX));
	});

	it('is the one sentence a length ceiling gets in this app', () => {
		// `form-copy.ts`'s `tooLong` — shared so this field cannot grow a second
		// dialect for a refusal eight other fields already word one way.
		expect(captionTooLong).toBe(
			`That caption is a little long — ${STORY_CAPTION_MAX} characters or fewer.`
		);
	});
});
