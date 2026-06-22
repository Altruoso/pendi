import sharp from 'sharp';

/**
 * Server-side normalization for media-library assets. Every uploaded emoji /
 * sticker / gif is transcoded to WebP at a uniform box so the library stays
 * consistent regardless of what the user uploaded, EXIF is stripped, and
 * animated sources (GIF / animated WebP) keep their animation. This is the one
 * thing neither syr nor syren did — both stored whatever bytes they were given.
 *
 * The input is UNTRUSTED, so the transcode is hardened against decompression /
 * frame bombs: bounded thread pool, a per-call wall-clock timeout, a modest
 * pixel budget, and an explicit frame cap probed before the full decode.
 */

// A single emoji/sticker/gif never needs sharp's full default concurrency;
// capping it keeps a burst of malicious uploads from starving the libuv pool.
sharp.concurrency(2);
sharp.cache(false);

/** Render box (longest edge) per kind. Emoji/stickers are small; gifs larger. */
export const WEBP_BOX = { emoji: 128, sticker: 128, gif: 512 } as const;

/** Decode budget — far below sharp's default, sized for these small outputs. */
const MAX_INPUT_PIXELS = 50_000_000; // ~50 MP per frame
const MAX_FRAMES = 300;
const TIMEOUT_SECONDS = 12;

export interface TranscodeResult {
  webp: Buffer;
  width: number;
  height: number;
}

/**
 * Transcode arbitrary image bytes to a single (possibly animated) WebP that
 * fits within `box`×`box` (never upscaled), preserving aspect ratio and any
 * animation. Throws if the bytes aren't a decodable image.
 */
export async function toWebp(
  input: Buffer,
  box: number,
): Promise<TranscodeResult> {
  // Probe headers first (cheap) and reject a frame bomb before any full decode:
  // `limitInputPixels` only bounds per-frame size, so an animated input with a
  // huge page count would otherwise still cost frames × pixels of work.
  const probe = await sharp(input, {
    animated: true,
    limitInputPixels: MAX_INPUT_PIXELS,
  }).metadata();
  if ((probe.pages ?? 1) > MAX_FRAMES) {
    throw new Error('Too many frames');
  }

  // `animated: true` keeps every frame of an animated GIF / WebP; static
  // sources are unaffected. A wall-clock timeout bounds adversarial inputs.
  const webp = await sharp(input, {
    animated: true,
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .timeout({ seconds: TIMEOUT_SECONDS })
    .rotate() // bake in EXIF orientation, then metadata is dropped on output
    .resize(box, box, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 90, effort: 4 })
    .toBuffer();

  // Read back the output's metadata for the dimensions the client renders at.
  // For animated WebP, `pageHeight` is the single-frame height (`height` is the
  // full sprite-sheet); for static images it's just `height`.
  const meta = await sharp(webp, { animated: true }).metadata();
  const width = meta.width ?? box;
  const height = meta.pageHeight ?? meta.height ?? box;
  return { webp, width, height };
}
