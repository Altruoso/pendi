// The chat's "Edit in form" hand-off. A card's Edit button files an intent
// here; the Life page flips to the owning sub-tab and the owning section
// consumes it (opening its editor prefilled). The chat never imports an
// editor — this store is the only coupling, so the manual forms stay the
// independent door AI.md requires.
import type { ChatCardAnchor } from '@pendi/types';

export type LifeEditRequest = {
	anchor: ChatCardAnchor;
	/** Server id where the anchor has one (media/pursuit/exam/rhythm/todo). */
	entityId?: string;
	/** Human handle for label-keyed profile anchors (commitment/amenity/practice). */
	label?: string;
};

export const lifeIntent = $state<{ current: LifeEditRequest | null }>({ current: null });

export function requestLifeEdit(req: LifeEditRequest): void {
	lifeIntent.current = req;
}

/** One-shot: returns and clears the pending intent if it matches. Sections
 *  call this from an $effect so an intent filed before mount still lands. */
export function consumeLifeIntent(
	anchor: ChatCardAnchor | readonly ChatCardAnchor[]
): LifeEditRequest | null {
	const cur = lifeIntent.current;
	if (!cur) return null;
	const wanted = Array.isArray(anchor) ? anchor : [anchor];
	if (!wanted.includes(cur.anchor)) return null;
	lifeIntent.current = null;
	return cur;
}
