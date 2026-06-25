// MIME selection for MediaRecorder. Safari/iOS cannot WRITE WebM — it needs
// audio/mp4 (AAC) — while Chrome/Firefox/Android default to audio/webm;codecs=opus.
// So we feature-detect with MediaRecorder.isTypeSupported rather than hardcode.

const CANDIDATES = [
	'audio/webm;codecs=opus', // Chrome, Firefox, Android (and Safari 18.4+)
	'audio/webm',
	'audio/mp4;codecs=mp4a.40.2', // Safari / iOS (AAC-LC)
	'audio/mp4',
	'audio/ogg;codecs=opus', // older Firefox
	'audio/aac'
] as const;

/** True when this browser can capture mic audio at all. */
export function canRecordAudio(): boolean {
	return (
		typeof navigator !== 'undefined' &&
		!!navigator.mediaDevices?.getUserMedia &&
		typeof MediaRecorder !== 'undefined'
	);
}

/** The best supported recorder MIME, or undefined to let MediaRecorder pick. */
export function pickAudioMime(): string | undefined {
	if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return undefined;
	return CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t));
}

/**
 * Drop any `;codecs=…` parameter so the mime matches the server's exact-match
 * allowlist and the S3-presign Content-Type (which is signature-bound). E.g.
 * `audio/webm;codecs=opus` → `audio/webm`.
 */
export function bareMime(mime: string): string {
	return mime.split(';')[0].trim().toLowerCase();
}
