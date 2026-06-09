// Bearer-token holder for the signed-in account, persisted in localStorage.
// Kept separate from the reactive auth store so the API client can read it
// without a circular import.
const KEY = 'pendi_token';

let token: string | undefined =
	typeof localStorage !== 'undefined' ? (localStorage.getItem(KEY) ?? undefined) : undefined;

export function getToken(): string | undefined {
	return token;
}

export function setToken(value: string): void {
	token = value;
	if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, value);
}

export function clearToken(): void {
	token = undefined;
	if (typeof localStorage !== 'undefined') localStorage.removeItem(KEY);
}
