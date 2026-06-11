// Bearer-token accessors, delegating to the runtime so each shell decides
// where tokens live (web: localStorage default; native: the Tauri-persisted
// connection store). Kept as named functions so call-sites stay unchanged.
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
