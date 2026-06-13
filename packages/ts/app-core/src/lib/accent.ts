/**
 * The live accent (`--primary`) resolved to a plain sRGB `#rrggbb` — what the
 * native layer (tab-bar tint, sheet badges) needs. A canvas round-trip
 * normalizes ANY computed color space (oklch / oklab / lab / display-p3 / rgb)
 * to 8-bit sRGB, which string parsing can't reliably do in a WKWebView.
 */
export function accentHex(): string | undefined {
	try {
		const probe = document.createElement('span');
		probe.style.cssText = 'color:var(--primary);position:absolute;opacity:0;pointer-events:none';
		document.body.appendChild(probe);
		const computed = getComputedStyle(probe).color.trim();
		probe.remove();
		if (!computed) return undefined;
		const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
		if (!ctx) return undefined;
		ctx.fillStyle = '#000';
		ctx.fillStyle = computed;
		ctx.fillRect(0, 0, 1, 1);
		const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
		const h = (n: number) => n.toString(16).padStart(2, '0');
		return `#${h(r)}${h(g)}${h(b)}`;
	} catch {
		return undefined;
	}
}
