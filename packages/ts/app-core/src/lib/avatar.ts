// Profile-avatar upload/serve helpers. The API stores the image in a SurrealDB
// bucket (or inline) and only serves it to the authenticated owner, so we fetch
// the bytes with the bearer token and hand the UI a local object URL to display.
import { runtime } from './runtime.js';
import { getToken } from './token.js';

const authHeaders = (): Record<string, string> => {
	const t = getToken();
	return t ? { Authorization: `Bearer ${t}` } : {};
};

const apiUrl = () => runtime.apiUrl().replace(/\/+$/, '');
const doFetch = (...args: Parameters<typeof fetch>) => runtime.fetchImpl()(...args);

/** Upload/replace the avatar (raw image bytes; Content-Type carries the MIME). */
export async function uploadAvatar(file: File): Promise<void> {
	const res = await doFetch(`${apiUrl()}/profile/avatar`, {
		method: 'POST',
		headers: { ...authHeaders(), 'Content-Type': file.type },
		body: file
	});
	if (!res.ok) {
		const msg =
			res.status === 503 ? 'Avatar storage is not enabled on the server' : await res.text();
		throw new Error(msg || 'Upload failed');
	}
}

/** Fetch the current avatar as an object URL, or null when none is set. */
export async function fetchAvatarUrl(): Promise<string | null> {
	const res = await doFetch(`${apiUrl()}/profile/avatar`, { headers: authHeaders() });
	if (res.status === 404) return null;
	if (!res.ok) throw new Error('Could not load avatar');
	return URL.createObjectURL(await res.blob());
}

/**
 * Fetch the current avatar as a `data:` URL, or null when none is set. The
 * native account button (Liquid Glass overlay) decodes bitmaps natively from
 * base64 / data URLs — an object URL won't do.
 */
export async function fetchAvatarDataUrl(): Promise<string | null> {
	const res = await doFetch(`${apiUrl()}/profile/avatar`, { headers: authHeaders() });
	if (res.status === 404) return null;
	if (!res.ok) throw new Error('Could not load avatar');
	const blob = await res.blob();
	return await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(reader.error);
		reader.onload = () => resolve(reader.result as string);
		reader.readAsDataURL(blob);
	});
}

/** Remove the avatar. */
export async function deleteAvatar(): Promise<void> {
	const res = await doFetch(`${apiUrl()}/profile/avatar`, {
		method: 'DELETE',
		headers: authHeaders()
	});
	if (!res.ok && res.status !== 404) throw new Error('Could not remove avatar');
}
