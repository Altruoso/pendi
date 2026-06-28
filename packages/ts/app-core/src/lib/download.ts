// Trigger a browser "save file" for an in-memory blob. A plain anchor with the
// `download` attribute is unreliable for cross-origin urls (the attribute is ignored,
// so the browser navigates instead of saving) — so callers fetch the bytes first
// (e.g. via runtime.assetBytes, which also routes through the native shell's
// transport) and hand a Blob here. Mirrors the studio's own downloadBlob helper.
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.rel = 'noopener';
	a.style.display = 'none';
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 2000);
}
