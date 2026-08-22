import { z } from 'zod';
import { CreateCircleRequest } from '@pendi/types';

/** What the create-circle form validates against — the request schema, with the
 *  one field whose ceiling a person cannot see given words of its own. */

const emojiWire = CreateCircleRequest.shape.emoji.unwrap();

/**
 * Not `form-copy.ts`'s shared `tooLong`, which counts characters: the ceiling
 * here is 8 UTF-16 code units and the box shows ONE GLYPH, so a person looking at
 * a single 👨‍👩‍👧‍👦 has no way to reach the number 11. No count appears in this at
 * all — one elaborate emoji and several plain ones are, to this box, the same
 * "more than fits".
 */
export const EMOJI_TOO_BIG = 'Too much for this little box — try a simpler emoji.';

/**
 * The three stages `capped` documents, with stage 2's sentence written here.
 * PIPED rather than layered for the reason `comparison-forms.ts` spells out: zod
 * 4 checks do not abort, so a `.max()` layered onto a schema that already has one
 * yields TWO issues for one paste and `Form.FieldErrors` renders both.
 *
 * The ceiling is read off `emojiWire`, so a request that drops it drops this
 * bound rather than leaving a stale number.
 */
const boundedEmoji =
	emojiWire.maxLength === null
		? z.string().trim()
		: z.string().trim().max(emojiWire.maxLength, EMOJI_TOO_BIG);

export const CreateCircleForm = CreateCircleRequest.extend({
	emoji: boundedEmoji.pipe(emojiWire).optional()
});
