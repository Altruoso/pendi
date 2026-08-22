/**
 * What a failed save from the project and step editors is allowed to say —
 * fallbacks in `errorMessage`'s sense, read only when the failure carried no reason
 * worth reading. Both modals write to our own API, which authors the reasons that
 * matter here, and those still win.
 *
 * ONE sentence each, never a title plus a description: `errorMessage` always
 * returns a string, so a two-part toast prints the operation twice.
 *
 * Dependency-free on purpose — `vitest.config.ts` runs without SvelteKit's
 * resolution, so the test imports this relatively.
 */
export const EDITOR_ERROR = {
	saveProject: "Couldn't save that project just now.",
	saveStep: "Couldn't save that step just now."
} as const;
