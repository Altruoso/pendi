// Speech-to-text dictation via the Web Speech API, for the AI chat composer.
//
// Progressive enhancement, NEVER a dependency: the API is absent in Firefox and
// present-but-broken in many mobile WebViews (the Tauri shells) + Chromium
// builds without Google's speech key. We feature-detect to RENDER the button,
// then surface any runtime error to the user (it must never fail silently) and
// fall back to plain typing — Pendi's "AI is a feature, never a gate".
//
// Deliberately NOT persisted: a transient error (a fumbled permission prompt, a
// flaky network) must not permanently hide the affordance across reloads.
//
// On native (Tauri WebView, where Web Speech is unavailable) the same contract is
// satisfied by NativeDictation over a runtime SttBridge — see createDictation().
import { runtime } from '../runtime.js';
import type { SttBridge } from '../stt-bridge.js';

export type DictationState = 'idle' | 'listening' | 'unsupported';

/** Reported to the consumer so a failure is visible (toast), never silent. */
export interface DictationError {
	code: string;
	/** True when the browser genuinely can't dictate (hide the button this session). */
	fatal: boolean;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;
interface SpeechRecognitionLike {
	continuous: boolean;
	interimResults: boolean;
	lang: string;
	maxAlternatives: number;
	start(): void;
	stop(): void;
	abort(): void;
	onresult: ((e: SpeechResultEvent) => void) | null;
	onerror: ((e: { error: string }) => void) | null;
	onend: (() => void) | null;
	onstart: (() => void) | null;
}
interface SpeechResultEvent {
	resultIndex: number;
	results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>;
}

function ctor(): SpeechRecognitionCtor | null {
	if (typeof window === 'undefined') return null;
	const w = window as unknown as {
		SpeechRecognition?: SpeechRecognitionCtor;
		webkitSpeechRecognition?: SpeechRecognitionCtor;
	};
	return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** True when the dictate button should be offered (client-only; gate on browser). */
export function isDictationSupported(): boolean {
	return !!ctor();
}

/** Give up auto-restarting after this many back-to-back empty sessions. */
const MAX_EMPTY_RESTARTS = 4;
/** Only this means the browser truly can't dictate → hide the button (session).
 *  `not-allowed` is recoverable (grant the permission and retry), so it stays. */
const FATAL = new Set(['service-not-allowed']);
/** Codes worth telling the user about (others like no-speech/aborted are noise). */
const REPORTABLE = new Set(['not-allowed', 'service-not-allowed', 'network', 'audio-capture']);

export class Dictation {
	state = $state<DictationState>('idle');
	/** Web Speech backend (may stream audio to a cloud service). */
	readonly native = false;

	#rec: SpeechRecognitionLike | null = null;
	#listening = false;
	#manualStop = false;
	#emptyRestarts = 0; // consecutive restarts that produced no transcript
	#onFinal: (delta: string) => void;
	#onInterim: (text: string) => void;
	#onError?: (e: DictationError) => void;

	constructor(
		onFinal: (delta: string) => void,
		onInterim: (text: string) => void,
		onError?: (e: DictationError) => void,
		lang = 'en-US'
	) {
		this.#onFinal = onFinal;
		this.#onInterim = onInterim;
		this.#onError = onError;
		const SR = ctor();
		if (!SR) {
			this.state = 'unsupported';
			return;
		}
		const rec = new SR();
		rec.continuous = true;
		rec.interimResults = true;
		rec.lang = lang;
		rec.maxAlternatives = 1;
		rec.onstart = () => console.debug('[dictation] started');
		rec.onresult = (e) => {
			// A trailing result can flush AFTER stop() — drop it so it can't
			// re-populate a just-cleared composer or clobber typed-since text.
			if (this.#manualStop || !this.#listening) return;
			this.#emptyRestarts = 0; // we got speech → reset the restart backoff
			let interim = '';
			let finalDelta = '';
			for (let i = e.resultIndex; i < e.results.length; i++) {
				const r = e.results[i];
				if (r.isFinal) finalDelta += r[0].transcript;
				else interim += r[0].transcript;
			}
			console.debug('[dictation] result', { final: finalDelta, interim });
			// Only ever APPEND finalized text; never recompute the whole draft from a
			// stale base, so the user can keep typing between phrases without loss.
			if (finalDelta) this.#onFinal(finalDelta);
			this.#onInterim(interim);
		};
		rec.onerror = (e) => {
			const code = e.error;
			console.debug('[dictation] error', code);
			if (code === 'aborted') return; // we stopped it on purpose
			if (code === 'no-speech') return; // benign → onend handles the restart
			// Any other error ends this session (don't restart into the same wall).
			this.#manualStop = true;
			this.#listening = false;
			const fatal = FATAL.has(code);
			this.state = fatal ? 'unsupported' : 'idle';
			this.#onInterim('');
			if (REPORTABLE.has(code)) this.#onError?.({ code, fatal });
		};
		rec.onend = () => {
			this.#onInterim('');
			console.debug('[dictation] end', {
				listening: this.#listening,
				manualStop: this.#manualStop,
				restarts: this.#emptyRestarts
			});
			if (this.#listening && !this.#manualStop && this.#emptyRestarts < MAX_EMPTY_RESTARTS) {
				this.#emptyRestarts++;
				try {
					rec.start();
				} catch {
					/* a restart raced a stop — ignore */
				}
			} else {
				this.#listening = false;
				if (this.state === 'listening') this.state = 'idle';
			}
		};
		this.#rec = rec;
	}

	start(): void {
		if (!this.#rec || this.state === 'unsupported') return;
		this.#manualStop = false;
		this.#listening = true;
		this.#emptyRestarts = 0;
		this.state = 'listening';
		try {
			this.#rec.start();
		} catch (err) {
			console.debug('[dictation] start threw', err);
		}
	}

	stop(): void {
		this.#manualStop = true;
		this.#listening = false;
		if (this.state === 'listening') this.state = 'idle';
		this.#onInterim('');
		try {
			this.#rec?.stop();
		} catch {
			/* ignore */
		}
	}

	toggle(): void {
		if (this.state === 'listening') this.stop();
		else this.start();
	}

	dispose(): void {
		this.#manualStop = true;
		this.#listening = false;
		try {
			this.#rec?.abort();
		} catch {
			/* ignore */
		}
		this.#rec = null;
	}
}

/** Map the plugin's SttErrorCode onto the chat dictation-error dialog's codes.
 *  null = benign/transient (no dialog). `fatal` hides the button for the session. */
function mapSttError(code: string): { code: string; fatal: boolean } | null {
	switch (code) {
		case 'PERMISSION_DENIED':
		case 'SPEECH_PERMISSION_DENIED':
			return { code: 'not-allowed', fatal: false };
		case 'NOT_AVAILABLE':
			return { code: 'service-not-allowed', fatal: true };
		case 'NETWORK_ERROR':
			return { code: 'network', fatal: false };
		case 'AUDIO_ERROR':
			return { code: 'audio-capture', fatal: false };
		case 'NO_SPEECH':
		case 'TIMEOUT':
		case 'CANCELLED':
		case 'ALREADY_LISTENING':
		case 'NOT_LISTENING':
		case 'BUSY':
			return null; // transient / self-inflicted → ignore
		default:
			return { code: 'unknown', fatal: false };
	}
}

/**
 * Dictation backed by the native STT plugin (Tauri WebView), satisfying the same
 * public surface as `Dictation` so the chat consumer is identical. A final result
 * is appended via onFinal; an interim hypothesis replaces the live hint.
 */
export class NativeDictation {
	state = $state<DictationState>('idle');
	/** On-device / OS speech recognition (no browser cloud service). */
	readonly native = true;

	#bridge: SttBridge;
	#onFinal: (delta: string) => void;
	#onInterim: (text: string) => void;
	#onError?: (e: DictationError) => void;
	#lang: string;
	#listening = false;
	#unsubs: Array<() => void> = [];
	#ready: Promise<void>;
	// A start() does async work (permission prompt, bridge.start); a stop()/dispose()
	// in that window bumps the epoch so the resolving start() bails — and shuts the
	// native mic back off if it had already turned on. Prevents a hot-mic/idle-UI race.
	#epoch = 0;
	#disposed = false;

	constructor(
		bridge: SttBridge,
		onFinal: (delta: string) => void,
		onInterim: (text: string) => void,
		onError?: (e: DictationError) => void,
		lang = 'en-US'
	) {
		this.#bridge = bridge;
		this.#onFinal = onFinal;
		this.#onInterim = onInterim;
		this.#onError = onError;
		this.#lang = lang;
		this.#ready = this.#init();
	}

	async #init(): Promise<void> {
		try {
			this.#unsubs.push(
				await this.#bridge.onResult((r) => {
					if (!this.#listening) return;
					if (r.isFinal) {
						if (r.transcript) this.#onFinal(r.transcript);
						this.#onInterim('');
					} else {
						this.#onInterim(r.transcript);
					}
				})
			);
			this.#unsubs.push(
				await this.#bridge.onError((e) => {
					const mapped = mapSttError(e.code);
					if (!mapped) return;
					this.#listening = false;
					this.state = mapped.fatal ? 'unsupported' : 'idle';
					this.#onInterim('');
					this.#onError?.(mapped);
				})
			);
			if (!(await this.#bridge.isAvailable()) && this.state !== 'listening') {
				this.state = 'unsupported';
			}
		} catch {
			this.state = 'unsupported';
		}
	}

	start(): void {
		if (this.state === 'unsupported' || this.#disposed) return;
		const epoch = ++this.#epoch;
		this.#listening = true;
		this.state = 'listening';
		void (async () => {
			try {
				await this.#ready;
				if (epoch !== this.#epoch) return; // stopped/disposed while warming up
				const granted = await this.#bridge.requestPermission();
				if (epoch !== this.#epoch) return;
				if (!granted) {
					this.#listening = false;
					this.state = 'idle';
					this.#onError?.({ code: 'not-allowed', fatal: false });
					return;
				}
				if (epoch !== this.#epoch) return;
				await this.#bridge.start({ lang: this.#lang, interimResults: true, continuous: true });
				// Stopped/disposed during the async start → shut the mic back off.
				if (epoch !== this.#epoch) void this.#bridge.stop().catch(() => {});
			} catch {
				if (epoch !== this.#epoch) return;
				this.#listening = false;
				if (this.state === 'listening') this.state = 'idle';
				this.#onError?.({ code: 'unknown', fatal: false });
			}
		})();
	}

	stop(): void {
		this.#epoch++; // invalidate any in-flight start()
		this.#listening = false;
		if (this.state === 'listening') this.state = 'idle';
		this.#onInterim('');
		void this.#bridge.stop().catch(() => {});
	}

	toggle(): void {
		if (this.state === 'listening') this.stop();
		else this.start();
	}

	dispose(): void {
		this.#disposed = true;
		this.#epoch++;
		this.#listening = false;
		for (const un of this.#unsubs) {
			try {
				un();
			} catch {
				/* ignore */
			}
		}
		this.#unsubs = [];
		void this.#bridge.stop().catch(() => {});
	}
}

/** Either dictation backend; both share the same surface the chat page uses. */
export type DictationController = Dictation | NativeDictation;

/**
 * Pick the right dictation backend: the native STT bridge when the mobile shell
 * provides one (Web Speech is dead in the WebView), else the browser Web Speech
 * API, else null (no affordance — typing stays the path).
 */
export function createDictation(
	onFinal: (delta: string) => void,
	onInterim: (text: string) => void,
	onError?: (e: DictationError) => void,
	lang = 'en-US'
): DictationController | null {
	const bridge = runtime.stt();
	if (bridge) return new NativeDictation(bridge, onFinal, onInterim, onError, lang);
	if (isDictationSupported()) return new Dictation(onFinal, onInterim, onError, lang);
	return null;
}
