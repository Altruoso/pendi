import { STORY_CAPTION_MAX } from '@pendi/types';
import { tooLong } from '../../form-copy.js';

/**
 * A story caption's length, counted the way the server counts it.
 * `FinalizeStoryRequest.caption` trims BEFORE its ceiling and the creator posts
 * `caption.trim()`, so counting the surrounding whitespace here would refuse a
 * caption the server would have taken.
 */
export const captionLength = (caption: string): number => caption.trim().length;

/** How far past the ceiling a caption is, or 0 when it fits. */
export const captionOverBy = (caption: string): number =>
	Math.max(0, captionLength(caption) - STORY_CAPTION_MAX);

/**
 * What the creator says when a caption is past the ceiling.
 *
 * A story caption is the one free-text field in this package with no client-side
 * schema behind it — it travels as a bare argument to `postStory` — so without this
 * the only refusal comes from the API, AFTER the media has finished uploading, in a
 * serialized validation array `errorMessage` rightly will not show.
 */
export const captionTooLong = tooLong('caption', STORY_CAPTION_MAX);
