import { parseDate } from '@internationalized/date';
import { HYDRATION_CUP_ML, HYDRATION_GOAL_ML_DEFAULT } from '@pendi/types';
import { api } from './api.js';

/**
 * Per-day water intake, shared by the Tree widget's hydration graph and (for
 * logging) the Reflect tab. One anchor date is the "centre" the widget plots
 * around (the viewed day); `add` writes to that date. Persists to the same
 * per-(user,date) store the Reflect tab reads (CycleActuals.hydrationMl), so the
 * two surfaces stay in sync. Reads degrade quietly to an empty trend.
 */
class HydrationStore {
	/** Intake (ml) by date over the loaded window, oldest first, up to the anchor. */
	history = $state<{ date: string; ml: number }[]>([]);
	/** The viewed day the widget centres on (and that `add` writes to). */
	anchor = $state('');
	/** Daily target (ml). Static for now; the editor can override per placement. */
	goalMl = $state(HYDRATION_GOAL_ML_DEFAULT);
	readonly cupMl = HYDRATION_CUP_ML;

	#loadedKey = '';

	todayMl = $derived(this.history.find((h) => h.date === this.anchor)?.ml ?? 0);

	/** Load the trend ending on `anchorDate` (idempotent per date). */
	async load(anchorDate: string, windowDays = 10): Promise<void> {
		this.anchor = anchorDate;
		const key = `${anchorDate}:${windowDays}`;
		if (this.#loadedKey === key) return;
		this.#loadedKey = key;
		const from = parseDate(anchorDate).subtract({ days: windowDays }).toString();
		try {
			this.history = await api.getHydration(from, anchorDate);
		} catch {
			// Server-required mode while signed out, or offline — keep the trend empty.
			this.#loadedKey = '';
		}
	}

	/** Add ml to the anchor day's total (optimistic; reverts if the write fails). */
	add(ml: number): void {
		const date = this.anchor;
		if (!date) return;
		const prev = this.history.find((h) => h.date === date)?.ml ?? 0;
		const next = Math.max(0, prev + ml);
		this.#set(date, next);
		api.logCycleActuals({ date, hydrationMl: next }).catch(() => this.#set(date, prev));
	}

	#set(date: string, ml: number): void {
		const i = this.history.findIndex((h) => h.date === date);
		if (i === -1) {
			this.history = [...this.history, { date, ml }].sort((a, b) => a.date.localeCompare(b.date));
		} else {
			const next = this.history.slice();
			next[i] = { date, ml };
			this.history = next;
		}
	}
}

export const hydration = new HydrationStore();
