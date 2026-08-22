import sharp from 'sharp';

/**
 * Every uploaded asset becomes a WebP in a uniform box, EXIF stripped and any
 * animation intact. The input is UNTRUSTED, so the transcode is hardened against
 * decompression and frame bombs: a bounded thread pool, a wall-clock timeout, a
 * pixel budget, and a frame cap probed BEFORE the full decode.
 */

// Capped so a burst of malicious uploads cannot starve the libuv pool.
sharp.concurrency(2);
sharp.cache(false);

/** Longest edge, in pixels. */
export const WEBP_BOX = { emoji: 128, sticker: 128, gif: 512 } as const;

/** Far below sharp's default, sized for outputs this small. */
const MAX_INPUT_PIXELS = 50_000_000; // ~50 MP per frame
const MAX_FRAMES = 300;
const TIMEOUT_SECONDS = 12;

export interface TranscodeResult {
  webp: Buffer;
  width: number;
  height: number;
}

/** Fits inside `box`×`box`, never upscaled. Throws on undecodable bytes. */
export async function toWebp(
  input: Buffer,
  box: number,
): Promise<TranscodeResult> {
  // `limitInputPixels` bounds per-FRAME size only, so an animated input with a
  // huge page count still costs frames × pixels. The cheap header probe is what
  // catches that before any full decode.
  const probe = await sharp(input, {
    animated: true,
    limitInputPixels: MAX_INPUT_PIXELS,
  }).metadata();
  if ((probe.pages ?? 1) > MAX_FRAMES) {
    throw new Error('Too many frames');
  }

  const webp = await sharp(input, {
    animated: true,
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .timeout({ seconds: TIMEOUT_SECONDS })
    .rotate() // bake in EXIF orientation, then metadata is dropped on output
    .resize(box, box, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 90, effort: 4 })
    .toBuffer();

  // On an animated WebP `height` is the whole sprite sheet; the client renders
  // one FRAME, which is `pageHeight`.
  const meta = await sharp(webp, { animated: true }).metadata();
  const width = meta.width ?? box;
  const height = meta.pageHeight ?? meta.height ?? box;
  return { webp, width, height };
}
