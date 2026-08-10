import { z } from 'zod';
import { CreateCircleRequest } from '@pendi/types';

/**
 * What the create-circle form validates against — the request schema, with the
 * one field whose ceiling a person cannot see given words of its own.
 *
 * Outside the component for the reason `comparison-forms.ts` is: this is pure
 * zod with nothing Svelte in it, so a test can read both the bound and the
 * sentence, and the bound itself is READ off `@pendi/types` and restated
 * nowhere.
 */

const emojiWire = CreateCircleRequest.shape.emoji.unwrap();

/**
 * The refusal the emoji box needs, and the reason it cannot be the shared one.
 *
 * `form-copy.ts`'s `tooLong` says "…8 characters or fewer", which is the right
 * sentence everywhere the count is a count. Here it is not: the ceiling is 8
 * UTF-16 code units, and the box shows ONE GLYPH. A person looking at a single
 * 👨‍👩‍👧‍👦 has no way to reach the number 11, so a sentence built on the number is a
 * form talking about its own parser — the exact thing `form-copy.ts` exists to
 * stop, applied to the one field where even its own wording would half-confuse.
 *
 * So this names what the person can see and what they can do about it, and no
 * count appears in it at all. Both ways to overrun say the same thing: one
 * elaborate emoji (a family, a couple, a flag with a modifier) and several
 * plain ones are, to this box, the same "more than fits".
 */
export const EMOJI_TOO_BIG = 'Too much for this little box — try a simpler emoji.';

/**
 * Free text, taken as typed or pasted and then TOLD whether it fits — the same
 * three stages `capped` documents, with stage 2's sentence written here rather
 * than shared:
 *
 *  1. `.trim()`, so the value judged is the value sent.
 *  2. this form's own message, in Pendi's voice.
 *  3. `.pipe()` into the wire field itself, unchanged and unrestated.
 *
 * Piped rather than layered for the reason `comparison-forms.ts` spells out:
 * zod 4 checks do not abort, so a `.max()` layered onto a schema that already
 * has one yields TWO issues for one paste — zod's above ours — and
 * `Form.FieldErrors` renders every entry in that array. A pipe fails on one
 * side or the other, never both.
 *
 * The ceiling is `emojiWire.maxLength`, so a request that one day widens it
 * widens this with it, and one that drops it drops this bound rather than
 * leaving a stale number behind.
 */
const boundedEmoji =
	emojiWire.maxLength === null
		? z.string().trim()
		: z.string().trim().max(emojiWire.maxLength, EMOJI_TOO_BIG);

export const CreateCircleForm = CreateCircleRequest.extend({
	emoji: boundedEmoji.pipe(emojiWire).optional()
});
