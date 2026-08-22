// The chat's "Edit in form" hand-off: a card files an intent here and the owning
// Life section consumes it. The chat never imports an editor — this store is the
// only coupling, so the manual forms stay the independent door AI.md requires.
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

/** One-shot: returns and CLEARS a matching intent. Called from an `$effect`, so
 *  an intent filed before the section mounted still lands. */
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
