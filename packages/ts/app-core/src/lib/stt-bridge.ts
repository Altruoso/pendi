/**
 * Native speech-to-text, declared here so app-core stays web-safe: it imports no
 * plugin, and the mobile shell supplies the implementation through `initRuntime`.
 * The browser Web Speech API that web/desktop fall back to does not work inside
 * the WebView, which is why this bridge exists.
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
	isAvailable(): Promise<boolean>;
	/** Mic AND speech permission; true only when both are granted. */
	requestPermission(): Promise<boolean>;
	start(opts?: SttStartOptions): Promise<void>;
	stop(): Promise<void>;
	/** Resolves to an unsubscribe fn. */
	onResult(handler: (r: SttResult) => void): Promise<() => void>;
	/** Codes mirror the plugin's `SttErrorCode`. */
	onError(handler: (e: { code: string }) => void): Promise<() => void>;
}
