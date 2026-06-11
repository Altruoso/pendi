// Bionic reading (ported from hazyquill): bold the leading fixation of each
// word — multiple letters, scaled to word length — to guide the eye.

const WORD_RE = /[\p{L}\p{N}'’]+/gu;

/** Trailing characters left unbolded for a word of the given length. */
function unboldedTail(length: number): number {
	const thresholds = [5, 8, 13, 17, 23, 27];
	for (let i = 0; i < thresholds.length; i++) {
		if (length < thresholds[i]) return i + 1;
	}
	return Math.floor(length / 6);
}

/** Number of leading chars to bold for a word (0 for pure numbers). */
function boldPrefixLength(word: string): number {
	if (word.length === 1) return 1;
	if (!Number.isNaN(Number(word))) return 0; // don't bold pure numbers
	return word.length - unboldedTail(word.length);
}

function escapeHtml(s: string): string {
	return s.replace(
		/[&<>"]/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string
	);
}

/**
 * Bionic-format a PLAIN string into safe HTML: every character is escaped, and
 * the leading fixation of each word is wrapped in <b class="bionic">. Use for
 * plain text (titles, summaries, labels). For HTML strings use applyBionic.
 */
export function bionicText(text: string | null | undefined): string {
	if (!text) return '';
	let out = '';
	let last = 0;
	let m: RegExpExecArray | null;
	WORD_RE.lastIndex = 0;
	while ((m = WORD_RE.exec(text))) {
		out += escapeHtml(text.slice(last, m.index));
		const word = m[0];
		const bold = boldPrefixLength(word);
		if (bold > 0) {
			out += `<b class="bionic">${escapeHtml(word.slice(0, bold))}</b>${escapeHtml(word.slice(bold))}`;
		} else {
			out += escapeHtml(word);
		}
		last = m.index + word.length;
	}
	out += escapeHtml(text.slice(last));
	return out;
}

/**
 * Bionic-format already-sanitized HTML: walks text nodes so markup is never
 * touched; skips code/pre/links. Browser-only (returns input during SSR).
 */
export function applyBionic(html: string): string {
	if (typeof window === 'undefined' || !html) return html;
	const doc = new DOMParser().parseFromString(html, 'text/html');
	const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
	const textNodes: Text[] = [];
	let node: Node | null;
	while ((node = walker.nextNode())) textNodes.push(node as Text);

	for (const textNode of textNodes) {
		const text = textNode.textContent ?? '';
		if (!text.trim()) continue;
		if (textNode.parentElement?.closest('code, pre, a')) continue;

		const frag = doc.createDocumentFragment();
		let last = 0;
		let m: RegExpExecArray | null;
		WORD_RE.lastIndex = 0;
		while ((m = WORD_RE.exec(text))) {
			const word = m[0];
			if (m.index > last) frag.appendChild(doc.createTextNode(text.slice(last, m.index)));
			const bold = boldPrefixLength(word);
			if (bold > 0) {
				const b = doc.createElement('b');
				b.className = 'bionic';
				b.textContent = word.slice(0, bold);
				frag.appendChild(b);
			}
			if (bold < word.length) frag.appendChild(doc.createTextNode(word.slice(bold)));
			last = m.index + word.length;
		}
		if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
		textNode.replaceWith(frag);
	}
	return doc.body.innerHTML;
}
