import { VOICE_WAVEFORM_BARS } from '@pendi/types';

/** mm:ss for a voice-note length/position (rounds up so 0–999ms reads 0:01). */
export function formatVoiceDuration(ms: number): string {
	const total = Math.max(0, Math.round(ms / 1000));
	const m = Math.floor(total / 60);
	const s = total % 60;
	return `${m}:${s.toString().padStart(2, '0')}`;
}

/** A calm default waveform for notes that arrive without precomputed peaks. */
export const DEFAULT_WAVE: number[] = Array.from({ length: VOICE_WAVEFORM_BARS }, (_, i) =>
	Math.round(30 + 22 * Math.abs(Math.sin((i / VOICE_WAVEFORM_BARS) * Math.PI * 3)))
);
