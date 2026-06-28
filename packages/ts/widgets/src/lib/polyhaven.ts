// Poly Haven (https://polyhaven.com) — free CC0 HDRIs + PBR textures, no API key.
// The tree environment editor browses these and pulls the chosen file's URL into
// the placement config (skyHdrUrl / groundTexUrl); the scene loads it at render.
// Everything is client-side fetch against the public API + CDN.

const API = 'https://api.polyhaven.com';

export type PhType = 'hdris' | 'textures';

export interface PhAsset {
	id: string;
	name: string;
	/** Small square preview from the Poly Haven CDN. */
	thumb: string;
}

/** A square thumbnail for an asset id (CDN, cache-friendly). */
export function thumbUrl(id: string, px = 160): string {
	return `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?height=${px}`;
}

/** The catalogue for a type, newest-ish first (the API returns an id→meta map). */
export async function listAssets(type: PhType): Promise<PhAsset[]> {
	const res = await fetch(`${API}/assets?type=${type}`);
	if (!res.ok) throw new Error(`Poly Haven list failed (${res.status})`);
	const data = (await res.json()) as Record<string, { name?: string }>;
	return Object.entries(data).map(([id, v]) => ({ id, name: v?.name ?? id, thumb: thumbUrl(id) }));
}

type FileLeaf = { url?: string } | undefined;
type ResMap = Record<string, { jpg?: FileLeaf; hdr?: FileLeaf; png?: FileLeaf }> | undefined;

function pickRes<T>(map: Record<string, T> | undefined, res: string): T | undefined {
	if (!map) return undefined;
	return map[res] ?? map['1k'] ?? map[Object.keys(map)[0]];
}

/** Resolve an HDRI's equirect .hdr URL at a sensible resolution. */
export async function hdriUrl(id: string, res = '2k'): Promise<string | null> {
	const r = await fetch(`${API}/files/${id}`);
	if (!r.ok) return null;
	const files = (await r.json()) as { hdri?: ResMap };
	return pickRes(files.hdri, res)?.hdr?.url ?? null;
}

export interface PhTexture {
	diffuse?: string;
	normal?: string;
	rough?: string;
}

/** Resolve a PBR texture's diffuse / normal / rough map URLs (jpg) at a resolution. */
export async function textureUrls(id: string, res = '1k'): Promise<PhTexture> {
	const r = await fetch(`${API}/files/${id}`);
	if (!r.ok) return {};
	const f = (await r.json()) as { Diffuse?: ResMap; nor_gl?: ResMap; Rough?: ResMap };
	const url = (m: ResMap): string | undefined => pickRes(m, res)?.jpg?.url;
	return { diffuse: url(f.Diffuse), normal: url(f.nor_gl), rough: url(f.Rough) };
}
