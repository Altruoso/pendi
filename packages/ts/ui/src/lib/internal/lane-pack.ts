/**
 * Column packing for overlapping time intervals (calendar day-view layout).
 * Pure: takes intervals in minutes, returns each one's column index and the
 * number of columns in its overlap cluster, so the timeline can render
 * simultaneous events side by side (`left = col/cols`, `width = 1/cols`).
 */
export interface Lane {
	col: number;
	cols: number;
}

interface Iv {
	start: number;
	end: number;
	i: number;
}

export function lanePack(items: { start: number; end: number }[]): Lane[] {
	const result: Lane[] = items.map(() => ({ col: 0, cols: 1 }));
	const order: Iv[] = items
		.map((it, i) => ({ start: it.start, end: Math.max(it.end, it.start), i }))
		.sort((a, b) => a.start - b.start || a.end - b.end);

	let cluster: Iv[] = [];
	let clusterEnd = -Infinity;

	const flush = () => {
		if (!cluster.length) return;
		const colEnds: number[] = []; // last end time placed in each column
		for (const ev of cluster) {
			let placed = colEnds.findIndex((end) => end <= ev.start);
			if (placed === -1) {
				placed = colEnds.length;
				colEnds.push(ev.end);
			} else {
				colEnds[placed] = ev.end;
			}
			result[ev.i].col = placed;
		}
		const cols = colEnds.length;
		for (const ev of cluster) result[ev.i].cols = cols;
		cluster = [];
		clusterEnd = -Infinity;
	};

	for (const ev of order) {
		if (cluster.length && ev.start >= clusterEnd) flush();
		cluster.push(ev);
		clusterEnd = Math.max(clusterEnd, ev.end);
	}
	flush();
	return result;
}
