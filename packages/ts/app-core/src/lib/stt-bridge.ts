/**
 * Native speech-to-text bridge — declared here so app-core stays web-safe (no
 * plugin imports), mirroring `lock-bridge`/`health-bridge`. The mobile shell
 * provides it via initRuntime({ stt }), wrapping a Tauri STT plugin (iOS
 * SFSpeechRecognizer / Android SpeechRecognizer). Web/desktop leave it undefined
 * and AI-chat dictation falls back to the browser Web Speech API — which doesn't
 * work inside the WebView, hence this bridge. Shapes mirror the plugin 1:1.
 */
export interface SttResult {
	/** The current hypothesis (interim) or finalized phrase (final). */
	transcript: string;
	isFinal: boolean;
}

export interface SttStartOptions {
	/** BCP-47 language tag, e.g. "en-US". */
	lang?: string;
	/** Request live partial results (off by default on Android). */
	interimResults?: boolean;
	/** Auto-restart after each finalized phrase, for continuous dictation. */
	continuous?: boolean;
}

export interface SttBridge {
	/** Whether on-device speech recognition is usable here. */
	isAvailable(): Promise<boolean>;
	/** Request mic + speech permission; resolves true when both are granted. */
	requestPermission(): Promise<boolean>;
	start(opts?: SttStartOptions): Promise<void>;
	stop(): Promise<void>;
	/** Subscribe to results; resolves to an unsubscribe fn. */
	onResult(handler: (r: SttResult) => void): Promise<() => void>;
	/** Subscribe to errors (codes mirror the plugin's SttErrorCode). */
	onError(handler: (e: { code: string }) => void): Promise<() => void>;
}
