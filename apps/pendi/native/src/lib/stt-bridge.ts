import { addPluginListener } from '@tauri-apps/api/core';
import type { SttBridge } from '@pendi/app-core';
import { IS_MOBILE, TAURI_PLATFORM } from './platform';

/**
 * Native speech-to-text bridge for AI-chat dictation — wraps tauri-plugin-stt
 * (iOS SFSpeechRecognizer / Android SpeechRecognizer). Mobile-only: the plugin
 * import is dynamic so it's dead-code-eliminated from desktop builds, where
 * dictation uses the browser Web Speech API instead (the WebView is exactly
 * where Web Speech dies, which is why this exists). iOS gets offline on-device
 * recognition; Android needs interimResults:true to emit live partials.
 */
export async function nativeSttBridge(): Promise<SttBridge | undefined> {
	if (!IS_MOBILE) return undefined;
	let stt: typeof import('tauri-plugin-stt-api');
	try {
		stt = await import('tauri-plugin-stt-api');
	} catch {
		return undefined; // plugin not compiled into this binary
	}
	const onDevice = TAURI_PLATFORM === 'ios';
	return {
		async isAvailable() {
			try {
				return (await stt.isAvailable()).available;
			} catch {
				return false;
			}
		},
		async requestPermission() {
			try {
				const p = await stt.requestPermission();
				// Android has only RECORD_AUDIO (no separate speech grant), so it may
				// report speechRecognition:'unknown' even when usable — accept anything
				// that isn't an explicit denial.
				return p.microphone === 'granted' && p.speechRecognition !== 'denied';
			} catch {
				return false;
			}
		},
		async start(opts) {
			await stt.startListening({
				language: opts?.lang ?? 'en-US',
				interimResults: opts?.interimResults ?? true,
				continuous: opts?.continuous ?? true,
				onDevice
			});
		},
		async stop() {
			await stt.stopListening();
		},
		// tauri-plugin-stt-api@0.2.0's onResult/onError mis-detect Tauri's Android
		// WebView (no window.Android, no sync os.platform) and subscribe to the
		// DESKTOP "plugin:stt:result" channel, while native emits via
		// addPluginListener("stt", …) — so on Android no result/error ever lands.
		// We already know we're on mobile here, so listen on the mobile channel
		// directly (iOS emits on the same channel, so it's correct for both).
		async onResult(handler) {
			const sub = await addPluginListener(
				'stt',
				'result',
				(r: { transcript: string; isFinal: boolean }) =>
					handler({ transcript: r.transcript, isFinal: r.isFinal })
			);
			return () => {
				try {
					void sub.unregister();
				} catch {
					/* already removed */
				}
			};
		},
		async onError(handler) {
			const sub = await addPluginListener('stt', 'error', (e: { code: string }) =>
				handler({ code: e.code })
			);
			return () => {
				try {
					void sub.unregister();
				} catch {
					/* already removed */
				}
			};
		}
	};
}
