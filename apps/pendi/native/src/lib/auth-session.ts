import { invoke, isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { TAURI_PLATFORM } from './platform';

type AuthenticationResult = { callbackUrl?: string; cancelled?: boolean };

export async function openAuthSession(url: string): Promise<void> {
	if (TAURI_PLATFORM !== 'ios' || !isTauri()) {
		await openUrl(url);
		return;
	}

	let result: AuthenticationResult;
	try {
		result = await invoke<AuthenticationResult>('plugin:auth-session|authenticate', { url });
	} catch {
		throw new Error('Sign-in couldn’t open. Try again, or use your email.');
	}
	if (result.cancelled) return;
	if (!result.callbackUrl) throw new Error('Sign-in didn’t finish. Try again, or use your email.');
	// ASWebAuthenticationSession consumes the callback instead of sending an OS deep link.
	const { handleDeepLink } = await import('./deep-link');
	await handleDeepLink(result.callbackUrl);
}
