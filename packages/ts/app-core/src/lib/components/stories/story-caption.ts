import { STORY_CAPTION_MAX } from '@pendi/types';
import { tooLong } from '../../form-copy.js';

/**
 * A story caption's length, counted the way the server counts it.
 *
 * `FinalizeStoryRequest.caption` is `z.string().trim().max(STORY_CAPTION_MAX)` —
 * trimmed BEFORE the ceiling — and the creator posts `caption.trim()`, so the
 * whitespace around a caption is not part of it on either side of the wire.
 * Counting it here would refuse a caption the server would have taken, which is
 * the same disagreement in the other direction.
 */
export const captionLength = (caption: string): number => caption.trim().length;

/** How far past the ceiling a caption is, or 0 when it fits. */
export const captionOverBy = (caption: string): number =>
	Math.max(0, captionLength(caption) - STORY_CAPTION_MAX);

/**
 * What the creator says when a caption is past the ceiling.
 *
 * The number is read off `STORY_CAPTION_MAX` — the same constant the wire
 * schema's `.max()` is written from — so the sentence cannot come to disagree
 * with the rule it describes, and the wording is `form-copy.ts`'s one sentence
 * for a length ceiling rather than a second one invented here.
 *
 * It exists because a story caption is the one free-text field in this package
 * with no client-side schema behind it: the caption travels as a bare argument
 * to `postStory`, so a caption too long is refused only by the API, AFTER the
 * media has finished uploading, in a serialized validation array that
 * `errorMessage` (rightly) will not show. Without this the person would be told
 * the story didn't go out, with no way to learn why, over and over.
 */
export const captionTooLong = tooLong('caption', STORY_CAPTION_MAX);
