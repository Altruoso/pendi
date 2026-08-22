// Takes a Blob rather than a URL because a plain anchor's `download` attribute is
// IGNORED cross-origin, and the browser navigates instead of saving. Callers fetch
// the bytes first (`runtime.assetBytes` also routes through the native transport).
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
