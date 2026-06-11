import type { OnboardingProfile } from '@pendi/types';
import type { NativeBackend } from '../backend';

/** The one user of an embedded database. */
const LOCAL_USER = 'local';

let booted: Promise<NativeBackend> | null = null;

/**
 * Local-only profiles: an embedded SurrealDB (wasm engine, IndexedDB
 * persistence) behind the same @pendi/data repositories the server uses.
 * Dynamic imports keep the wasm bundle out of the remote-mode startup path.
 */
export function makeLocalBackend(): Promise<NativeBackend> {
	booted ??= boot();
	return booted;
}

async function boot(): Promise<NativeBackend> {
	const [{ createLocalDb }, { createWasmEngines }] = await Promise.all([
		import('@pendi/data'),
		import('@surrealdb/wasm')
	]);
	const { repos } = await createLocalDb({ engines: { ...createWasmEngines() } });
	return {
		kind: 'local',
		getProfile: () => repos.profiles.get(LOCAL_USER),
		saveProfile: async (profile: OnboardingProfile) => {
			await repos.profiles.save(LOCAL_USER, profile);
		}
	};
}
