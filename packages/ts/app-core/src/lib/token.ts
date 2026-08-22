// Bearer-token accessors, delegating to the runtime so each shell decides where
// tokens live: localStorage on web, the Tauri-persisted connection store on
// native.
import { runtime } from './runtime.js';

export function getToken(): string | undefined {
	return runtime.token.get();
}

export function setToken(value: string): void {
	runtime.token.set(value);
}

export function clearToken(): void {
	runtime.token.clear();
}
