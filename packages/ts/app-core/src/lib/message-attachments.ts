// Client helper for user-uploaded message attachments: validate → probe
// dimensions → presign → direct PUT to S3 (with progress) → return both the
// server input (a `key` reference) and a local preview (object URL) so the
// optimistic bubble renders instantly before the presigned GET arrives.
// Mirrors the Stories upload pipeline (stories.svelte.ts putWithProgress).
import { LIBRARY_MAX_BYTES, LIBRARY_UPLOAD_MIME, type SendAttachment } from '@pendi/types';
import { api } from './api.js';

export const MESSAGE_ATTACH_MIME = [
	'image/jpeg',
	'image/png',
	'image/webp',
	'image/gif',
	'video/mp4',
	'video/webm',
	'application/pdf'
] as const;
/** Client-side guard; the server enforces its own MESSAGE_ATTACHMENT_MAX_BYTES. */
export const MESSAGE_ATTACH_MAX_BYTES = 25 * 1024 * 1024;

export type AttachmentKind = 'image' | 'video' | 'file';

export function attachmentKind(mime: string): AttachmentKind {
	if (mime.startsWith('image/')) return 'image';
	if (mime.startsWith('video/')) return 'video';
	return 'file';
}

export function isAttachmentAccepted(file: File): string | null {
	if (!(MESSAGE_ATTACH_MIME as readonly string[]).includes(file.type)) {
		return 'That file type isn’t supported.';
	}
	if (file.size > MESSAGE_ATTACH_MAX_BYTES) {
		return 'That file is too large (max 25 MB).';
	}
	return null;
}

/** Validate → probe dims → presign → PUT. Returns the server send-input (a
 *  `key` reference); the caller builds the local preview from the File itself. */
export async function uploadAttachment(
	file: File,
	onProgress?: (fraction: number) => void
): Promise<SendAttachment> {
	const rejection = isAttachmentAccepted(file);
	if (rejection) throw new Error(rejection);

	const kind = attachmentKind(file.type);
	const dims = await probeDimensions(file, kind);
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
		size: file.size
	};
}

/** Allowed source types for an emoji/sticker/gif library upload (pre-transcode). */
export function isLibraryAssetAccepted(file: File): string | null {
	if (!LIBRARY_UPLOAD_MIME.has(file.type)) {
		return 'Use a PNG, JPEG, GIF, or WebP image.';
	}
	if (file.size > LIBRARY_MAX_BYTES) {
		return 'That image is too large (max 8 MB).';
	}
	return null;
}

/** Validate → presign → PUT a raw library asset. Returns the temp `rawKey` the
 *  server transcodes to WebP in `createLibraryItem`. */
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
				: reject(new Error(`Upload failed (${xhr.status})`));
		xhr.onerror = () => reject(new Error('Upload failed'));
		xhr.send(body);
	});
}
