// User-uploaded message attachments: validate, probe, presign, then PUT straight
// to S3. The caller gets back a `key` reference for the server and builds its own
// object URL, so the optimistic bubble renders before the presigned GET arrives.
import {
	DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES,
	LIBRARY_MAX_BYTES,
	LIBRARY_MEDIA_MAX_BYTES,
	LIBRARY_MEDIA_UPLOAD_MIME,
	LIBRARY_UPLOAD_MIME,
	type LibraryItem,
	type SendAttachment
} from '@pendi/types';
import { api } from './api.js';
import { runtime } from './runtime.js';

export const MESSAGE_ATTACH_MIME = [
	'image/jpeg',
	'image/png',
	'image/webp',
	'image/gif',
	'video/mp4',
	'video/webm',
	'application/pdf',
	// Recorder output is normalized to a bare mime (no `;codecs=…`) before
	// presigning, so it matches this allowlist on the server too.
	'audio/webm',
	'audio/ogg',
	'audio/mp4',
	'audio/aac',
	'audio/mpeg',
	'audio/wav'
] as const;
/** The guard until the real cap is fetched. The server enforces the authoritative
 *  one regardless. */
export const MESSAGE_ATTACH_MAX_BYTES = DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES;

// The live cap, so the client gates uploads — and sizes voice recordings — against
// the SAME limit the server enforces.
let maxUploadBytes = MESSAGE_ATTACH_MAX_BYTES;
let limitLoaded = false;

export function getMaxUploadBytes(): number {
	return maxUploadBytes;
}
export function setMaxUploadBytes(n: number): void {
	if (Number.isFinite(n) && n > 0) maxUploadBytes = n;
}
export async function loadUploadLimit(): Promise<number> {
	if (limitLoaded) return maxUploadBytes;
	try {
		const cfg = await api.getMediaConfig();
		setMaxUploadBytes(cfg.maxUploadBytes);
		limitLoaded = true;
	} catch {
		/* keep the default cap until the next attempt */
	}
	return maxUploadBytes;
}

export function formatBytes(n: number): string {
	if (n >= 1024 * 1024) {
		const mb = n / (1024 * 1024);
		return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
	}
	return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export type AttachmentKind = 'image' | 'video' | 'audio' | 'file';

export function attachmentKind(mime: string): AttachmentKind {
	if (mime.startsWith('image/')) return 'image';
	if (mime.startsWith('video/')) return 'video';
	if (mime.startsWith('audio/')) return 'audio';
	return 'file';
}

/** Sampled at record time, carried through to the player. */
export interface VoiceMeta {
	durationMs: number;
	/** Precomputed amplitude peaks. Recorded notes only; an upload has none. */
	waveform?: number[];
}

export function isAttachmentAccepted(file: File): string | null {
	if (!(MESSAGE_ATTACH_MIME as readonly string[]).includes(file.type)) {
		return 'That file type isn’t supported.';
	}
	if (file.size > maxUploadBytes) {
		return `That file is too large (max ${formatBytes(maxUploadBytes)}).`;
	}
	return null;
}

/** Returns the server send-input, a `key` reference; the caller builds the local
 *  preview from the File itself. `voice` is audio-only. */
export async function uploadAttachment(
	file: File,
	onProgress?: (fraction: number) => void,
	voice?: VoiceMeta
): Promise<SendAttachment> {
	const rejection = isAttachmentAccepted(file);
	if (rejection) throw new Error(rejection);

	const kind = attachmentKind(file.type);
	const dims = await probeDimensions(file, kind);
	// A recorded note brings its own duration and peaks; a paperclip-uploaded audio
	// file has neither, so probe at least the duration for the player.
	let durationMs = voice?.durationMs;
	const waveform = voice?.waveform;
	if (kind === 'audio' && durationMs == null) durationMs = await probeAudioDuration(file);
	const presign = await api.presignMessageAttachment({
		contentType: file.type,
		size: file.size
	});
	await putWithProgress(presign.uploadUrl, presign.requiredHeaders, file, onProgress);

	return {
		source: 'upload',
		kind,
		key: presign.key,
		mimeType: file.type,
		...(dims.width ? { width: dims.width } : {}),
		...(dims.height ? { height: dims.height } : {}),
		filename: file.name,
		size: file.size,
		...(kind === 'audio'
			? {
					...(durationMs != null ? { durationMs } : {}),
					...(waveform?.length ? { waveform } : {})
				}
			: {})
	};
}

export function isLibraryAssetAccepted(file: File): string | null {
	if (!LIBRARY_UPLOAD_MIME.has(file.type)) {
		return 'Use a PNG, JPEG, GIF, or WebP image.';
	}
	if (file.size > LIBRARY_MAX_BYTES) {
		return 'That image is too large (max 8 MB).';
	}
	return null;
}

/** Returns the TEMP `rawKey`, which `createLibraryItem` transcodes to WebP. */
export async function uploadLibraryRaw(
	file: File,
	onProgress?: (fraction: number) => void
): Promise<string> {
	const rejection = isLibraryAssetAccepted(file);
	if (rejection) throw new Error(rejection);
	const presign = await api.presignLibraryUpload({
		contentType: file.type,
		size: file.size
	});
	await putWithProgress(presign.uploadUrl, presign.requiredHeaders, file, onProgress);
	return presign.rawKey;
}

/** A Showcase `media` upload is stored as-is, with no transcode, so animated and
 *  alpha formats and video survive — and it carries its own larger cap. */
export function isLibraryMediaAccepted(file: File): string | null {
	if (!LIBRARY_MEDIA_UPLOAD_MIME.has(file.type)) {
		return 'Use an image (PNG, JPEG, GIF, WebP) or a video (MP4, WebM).';
	}
	if (file.size > LIBRARY_MEDIA_MAX_BYTES) {
		return `That file is too large (max ${formatBytes(LIBRARY_MEDIA_MAX_BYTES)}).`;
	}
	return null;
}

/** `rawKey` is already the PERMANENT key here, since media is not transcoded. The
 *  metadata rides along because the server never decodes the bytes. */
export interface LibraryMediaUpload {
	rawKey: string;
	mimeType: string;
	width?: number;
	height?: number;
	durationMs?: number;
}

export async function uploadLibraryMedia(
	file: File,
	onProgress?: (fraction: number) => void
): Promise<LibraryMediaUpload> {
	const rejection = isLibraryMediaAccepted(file);
	if (rejection) throw new Error(rejection);
	const probe = await probeMedia(file);
	const presign = await api.presignLibraryUpload({
		contentType: file.type,
		size: file.size,
		kind: 'media'
	});
	await putWithProgress(presign.uploadUrl, presign.requiredHeaders, file, onProgress);
	return {
		rawKey: presign.rawKey,
		mimeType: file.type,
		...(probe.width ? { width: probe.width } : {}),
		...(probe.height ? { height: probe.height } : {}),
		...(probe.durationMs != null ? { durationMs: probe.durationMs } : {})
	};
}

/** The mode-agnostic Showcase `media` save. On-device has no S3, so the bytes go
 *  inline to `api.saveMedia` instead of through a presigned PUT. */
export async function saveLibraryMediaItem(
	file: File,
	onProgress?: (fraction: number) => void
): Promise<LibraryItem> {
	const rejection = isLibraryMediaAccepted(file);
	if (rejection) throw new Error(rejection);
	if (runtime.mode() === 'on-device') {
		const probe = await probeMedia(file);
		const bytes = await file.arrayBuffer();
		const item = await api.saveMedia({
			bytes,
			mimeType: file.type,
			...(probe.width ? { width: probe.width } : {}),
			...(probe.height ? { height: probe.height } : {}),
			...(probe.durationMs != null ? { durationMs: probe.durationMs } : {})
		});
		// The inline store has no incremental hook — complete the bar once it lands.
		onProgress?.(1);
		return item;
	}
	const up = await uploadLibraryMedia(file, onProgress);
	return api.createLibraryItem({
		rawKey: up.rawKey,
		kind: 'media',
		scope: 'user',
		keywords: [],
		mimeType: up.mimeType,
		...(up.width ? { width: up.width } : {}),
		...(up.height ? { height: up.height } : {}),
		...(up.durationMs != null ? { durationMs: up.durationMs } : {})
	});
}

/** Best-effort: resolves EMPTY on failure or timeout rather than rejecting. */
function probeMedia(file: File): Promise<{ width?: number; height?: number; durationMs?: number }> {
	if (!file.type.startsWith('video/')) return probeDimensions(file, 'image');
	return new Promise((resolve) => {
		const url = URL.createObjectURL(file);
		let done = false;
		const finish = (r: { width?: number; height?: number; durationMs?: number }) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			URL.revokeObjectURL(url);
			resolve(r);
		};
		const timer = setTimeout(() => finish({}), 5000);
		const v = document.createElement('video');
		v.preload = 'metadata';
		v.onloadedmetadata = () => {
			const d = v.duration;
			finish({
				width: v.videoWidth || undefined,
				height: v.videoHeight || undefined,
				durationMs: isFinite(d) && d > 0 ? Math.round(d * 1000) : undefined
			});
		};
		v.onerror = () => finish({});
		v.src = url;
	});
}

function probeDimensions(
	file: File,
	kind: AttachmentKind
): Promise<{ width?: number; height?: number }> {
	if (kind === 'image') {
		return new Promise((resolve) => {
			const url = URL.createObjectURL(file);
			const img = new Image();
			img.onload = () => {
				resolve({ width: img.naturalWidth, height: img.naturalHeight });
				URL.revokeObjectURL(url);
			};
			img.onerror = () => {
				URL.revokeObjectURL(url);
				resolve({});
			};
			img.src = url;
		});
	}
	if (kind === 'video') {
		return new Promise((resolve) => {
			const url = URL.createObjectURL(file);
			const v = document.createElement('video');
			v.onloadedmetadata = () => {
				resolve({ width: v.videoWidth, height: v.videoHeight });
				URL.revokeObjectURL(url);
			};
			v.onerror = () => {
				URL.revokeObjectURL(url);
				resolve({});
			};
			v.src = url;
		});
	}
	return Promise.resolve({});
}

/** Clip length in ms, or `undefined` where the browser reports no finite duration
 *  — a header-less WebM, typically. */
function probeAudioDuration(file: File): Promise<number | undefined> {
	return new Promise((resolve) => {
		const url = URL.createObjectURL(file);
		let done = false;
		const finish = (ms?: number) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			URL.revokeObjectURL(url);
			resolve(ms);
		};
		// Don't let a metadata event that never fires hang the upload (or leak the URL).
		const timer = setTimeout(() => finish(undefined), 5000);
		const a = document.createElement('audio');
		a.preload = 'metadata';
		a.onloadedmetadata = () => {
			const d = a.duration;
			finish(isFinite(d) && d > 0 ? Math.round(d * 1000) : undefined);
		};
		a.onerror = () => finish(undefined);
		a.src = url;
	});
}

function putWithProgress(
	url: string,
	headers: Record<string, string>,
	body: Blob,
	onProgress?: (fraction: number) => void
): Promise<void> {
	return new Promise((resolve, reject) => {
		const xhr = new XMLHttpRequest();
		xhr.open('PUT', url, true);
		for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
		xhr.upload.onprogress = (e) => {
			if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
		};
		xhr.onload = () =>
			xhr.status >= 200 && xhr.status < 300
				? resolve()
				: // The status rides on the error, not in its message: the picker renders
					// `err.message` straight to the user, and a number is not an answer.
					reject(Object.assign(new Error('Upload failed'), { status: xhr.status }));
		xhr.onerror = () => reject(new Error('Upload failed'));
		xhr.send(body);
	});
}
