// Microphone capture for voice notes: getUserMedia → MediaRecorder for the blob,
// plus an AnalyserNode sampled on a throttled rAF loop for (a) the live waveform
// and (b) a downsampled peak array stored on the message so every viewer renders
// the same bars without decoding the (maybe-undecodable-cross-browser) audio.
//
// Lifecycle is explicit because mic capture leaks loudly: a missed track.stop()
// leaves the OS mic indicator lit, and a missed revokeObjectURL leaks memory.
// dispose() is idempotent and MUST run on teardown.
import { DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES, VOICE_WAVEFORM_BARS } from '@pendi/types';
import { canRecordAudio, pickAudioMime, bareMime } from './audio-mime.js';

/** Options at record time: the user's chosen bitrate + the server upload cap. */
export interface RecordOptions {
	/** Encoder bitrate in kbps (user preference). */
	bitrateKbps?: number;
	/** Server upload cap in bytes; recording auto-stops before exceeding it. */
	maxBytes?: number;
}

export type RecorderState = 'idle' | 'requesting' | 'recording' | 'stopped' | 'error';

export interface Recording {
	/** Bare-mime blob, ready to wrap as a File for upload. */
	blob: Blob;
	/** Object URL for local preview/playback (revoke when done with it). */
	url: string;
	durationMs: number;
	/** VOICE_WAVEFORM_BARS amplitude samples (0–100). */
	waveform: number[];
	mimeType: string;
}

/** Bars shown live while recording (a scrolling window of recent levels). */
const LIVE_BARS = 48;
/** Sample the analyser ~20×/s — lively enough, cheap on battery. */
const SAMPLE_MS = 50;
/** Absolute ceiling so a forgotten recording can't run forever. */
const HARD_MAX_DURATION_MS = 5 * 60 * 1000;
const DEFAULT_BITRATE_BPS = 32_000;

export class VoiceRecorder {
	state = $state<RecorderState>('idle');
	elapsedMs = $state(0);
	/** Recent levels (0–100), oldest→newest, for the live waveform. */
	bars = $state<number[]>([]);
	/** Smoothed current level (0–100) for the reduced-motion meter. */
	level = $state(0);
	error = $state<string | null>(null);
	result = $state<Recording | null>(null);

	#stream: MediaStream | null = null;
	#recorder: MediaRecorder | null = null;
	#audioCtx: AudioContext | null = null;
	#analyser: AnalyserNode | null = null;
	#source: MediaStreamAudioSourceNode | null = null;
	#buf: Uint8Array<ArrayBuffer> | null = null;
	#chunks: Blob[] = [];
	#peaks: number[] = [];
	#raf = 0;
	#lastSample = 0;
	#startedAt = 0;
	#mimeType = 'audio/webm';
	#cancelled = false;
	#stopResolve: ((r: Recording | null) => void) | null = null;
	#bitrateBps = DEFAULT_BITRATE_BPS;
	#maxBytes = DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES;
	#maxDurationMs = HARD_MAX_DURATION_MS;

	get supported(): boolean {
		return canRecordAudio();
	}

	/** Request the mic and begin recording. Call from a user gesture (iOS). */
	async start(opts?: RecordOptions): Promise<void> {
		if (this.state === 'recording' || this.state === 'requesting') return;
		if (!this.supported) {
			this.state = 'error';
			this.error = 'Recording is not supported here.';
			return;
		}
		this.#reset();
		// Cleared HERE, not in #reset(): cancel() calls #reset() and must NOT be able
		// to un-cancel an in-flight getUserMedia (which would leak a live mic).
		this.#cancelled = false;
		this.#bitrateBps = Math.max(8_000, Math.round((opts?.bitrateKbps ?? 32) * 1000));
		this.#maxBytes =
			opts?.maxBytes && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MESSAGE_ATTACHMENT_MAX_BYTES;
		// Auto-stop before the encoded size could exceed the cap (keep 15% headroom
		// for container overhead + VBR spikes), but never beyond the hard ceiling.
		const byCap = Math.floor(((this.#maxBytes * 8) / this.#bitrateBps) * 1000 * 0.85);
		this.#maxDurationMs = Math.min(HARD_MAX_DURATION_MS, Math.max(5_000, byCap));
		this.state = 'requesting';
		try {
			const stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					echoCancellation: true,
					noiseSuppression: true,
					autoGainControl: true,
					channelCount: { ideal: 1 }
				}
			});
			if (this.#cancelled) {
				stream.getTracks().forEach((t) => t.stop());
				return;
			}
			this.#stream = stream;

			const chosen = pickAudioMime();
			this.#recorder = new MediaRecorder(stream, {
				...(chosen ? { mimeType: chosen } : {}),
				audioBitsPerSecond: this.#bitrateBps
			});
			this.#mimeType = bareMime(this.#recorder.mimeType || chosen || 'audio/webm');
			this.#recorder.ondataavailable = (e) => {
				if (e.data?.size) this.#chunks.push(e.data);
			};
			this.#recorder.onstop = () => this.#assemble();

			// Analyser graph — source → analyser only (never → destination: feedback).
			const Ctx =
				window.AudioContext ||
				(window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
			this.#audioCtx = new Ctx();
			if (this.#audioCtx.state === 'suspended') await this.#audioCtx.resume();
			this.#source = this.#audioCtx.createMediaStreamSource(stream);
			this.#analyser = this.#audioCtx.createAnalyser();
			this.#analyser.fftSize = 512;
			this.#source.connect(this.#analyser);
			this.#buf = new Uint8Array(this.#analyser.frequencyBinCount);

			this.#startedAt = Date.now();
			this.#recorder.start();
			this.state = 'recording';
			this.#raf = requestAnimationFrame(this.#tick);
		} catch (err) {
			this.#teardownCapture();
			// If the user cancelled while the permission prompt was up, a later
			// rejection must not resurrect an error over their chosen idle state.
			if (this.#cancelled) return;
			this.state = 'error';
			this.error = describeMicError(err);
		}
	}

	/** Stop and assemble the recording. Resolves with the result (null if empty). */
	stop(): Promise<Recording | null> {
		if (this.state !== 'recording' || !this.#recorder) return Promise.resolve(this.result);
		return new Promise((resolve) => {
			this.#stopResolve = resolve;
			try {
				this.#recorder!.stop(); // fires onstop → #assemble
			} catch {
				this.#assemble();
			}
		});
	}

	/** Abandon the recording (or an in-flight request) and clean everything up. */
	cancel(): void {
		this.#cancelled = true;
		if (this.result?.url) URL.revokeObjectURL(this.result.url);
		this.#teardownCapture();
		this.#reset();
		this.state = 'idle';
	}

	/** Idempotent full teardown for component destroy. */
	dispose(): void {
		this.#cancelled = true;
		if (this.result?.url) URL.revokeObjectURL(this.result.url);
		this.#teardownCapture();
	}

	#tick = () => {
		if (this.state !== 'recording' || !this.#analyser || !this.#buf) return;
		this.#raf = requestAnimationFrame(this.#tick);
		const now = Date.now();
		this.elapsedMs = now - this.#startedAt;
		if (this.elapsedMs >= this.#maxDurationMs) {
			void this.stop();
			return;
		}
		if (now - this.#lastSample < SAMPLE_MS) return;
		this.#lastSample = now;
		this.#analyser.getByteTimeDomainData(this.#buf);
		let peak = 0;
		for (let i = 0; i < this.#buf.length; i++) {
			const dev = Math.abs(this.#buf[i] - 128);
			if (dev > peak) peak = dev;
		}
		const lvl = Math.min(100, Math.round((peak / 128) * 140)); // gentle gain for visible bars
		this.#peaks.push(lvl);
		this.level = Math.round(this.level * 0.6 + lvl * 0.4);
		const next = this.bars.length >= LIVE_BARS ? this.bars.slice(1) : this.bars.slice();
		next.push(lvl);
		this.bars = next;
	};

	#assemble(): void {
		cancelAnimationFrame(this.#raf);
		this.#raf = 0;
		const durationMs = this.#startedAt ? Date.now() - this.#startedAt : 0;
		const blob = new Blob(this.#chunks, { type: this.#mimeType });
		this.#teardownCapture();
		const resolve = this.#stopResolve;
		this.#stopResolve = null;
		if (this.#cancelled || blob.size === 0) {
			this.state = 'idle';
			resolve?.(null);
			return;
		}
		// Safety net: the duration cap should keep us under the limit, but reject
		// rather than fail the upload if VBR pushed the encoded blob over the cap.
		if (blob.size > this.#maxBytes) {
			this.state = 'error';
			this.error = `That recording is too large (max ${Math.max(1, Math.round(this.#maxBytes / (1024 * 1024)))} MB). Try a lower quality in Settings.`;
			resolve?.(null);
			return;
		}
		const waveform = downsample(this.#peaks, VOICE_WAVEFORM_BARS);
		const url = URL.createObjectURL(blob);
		const result: Recording = { blob, url, durationMs, waveform, mimeType: this.#mimeType };
		this.result = result;
		this.elapsedMs = durationMs;
		this.state = 'stopped';
		resolve?.(result);
	}

	/** Tear down capture nodes (keeps `result`). Safe to call repeatedly. */
	#teardownCapture(): void {
		cancelAnimationFrame(this.#raf);
		this.#raf = 0;
		try {
			if (this.#recorder && this.#recorder.state !== 'inactive') this.#recorder.stop();
		} catch {
			/* already stopped */
		}
		this.#stream?.getTracks().forEach((t) => t.stop());
		try {
			this.#source?.disconnect();
			this.#analyser?.disconnect();
		} catch {
			/* not connected */
		}
		if (this.#audioCtx && this.#audioCtx.state !== 'closed') void this.#audioCtx.close();
		this.#recorder = null;
		this.#stream = null;
		this.#source = null;
		this.#analyser = null;
		this.#audioCtx = null;
		this.#buf = null;
	}

	#reset(): void {
		this.#chunks = [];
		this.#peaks = [];
		this.bars = [];
		this.level = 0;
		this.elapsedMs = 0;
		this.error = null;
		this.result = null;
		this.#lastSample = 0;
		this.#startedAt = 0;
	}
}

/** Bucket `samples` into exactly `n` bars (max per bucket), each 0–100. */
function downsample(samples: number[], n: number): number[] {
	if (samples.length === 0) return new Array(n).fill(0);
	if (samples.length <= n) {
		// Pad to n by repeating the tail so short notes still fill the bar row.
		const out = samples.slice();
		while (out.length < n) out.push(samples[samples.length - 1] ?? 0);
		return out.map(clampBar);
	}
	const out: number[] = [];
	const per = samples.length / n;
	for (let i = 0; i < n; i++) {
		const start = Math.floor(i * per);
		const end = Math.floor((i + 1) * per);
		let peak = 0;
		for (let j = start; j < end; j++) if (samples[j] > peak) peak = samples[j];
		out.push(clampBar(peak));
	}
	return out;
}

const clampBar = (v: number): number => Math.max(0, Math.min(100, Math.round(v)));

function describeMicError(err: unknown): string {
	const name = err instanceof Error ? err.name : '';
	switch (name) {
		case 'NotAllowedError':
		case 'SecurityError':
			return 'Mic access is off. Allow it in your settings to record.';
		case 'NotFoundError':
			return 'No microphone was found.';
		case 'NotReadableError':
			return 'The microphone is busy. Close other apps using it and retry.';
		default:
			return "Couldn't start recording.";
	}
}
