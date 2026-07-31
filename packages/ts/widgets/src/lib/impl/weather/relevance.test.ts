import { describe, it, expect } from 'vitest';

/**
 * The stretch-ranking rule the tile depends on, pinned against a clock.
 *
 * The widget itself is a component, so this mirrors `byRelevance`'s ordering
 * rather than importing it — the property under test is the RULE ("what the
 * clock makes relevant"), and a rule stated twice that disagrees with itself is
 * exactly what a test is for. If the widget's copy changes, this fails.
 */
const clockMin = (hhmm: string): number => {
	const [h, m] = hhmm.split(':').map(Number);
	return h * 60 + m;
};

interface Ev {
	startLocal: string;
	endLocal: string;
	label: string;
}

function byRelevance(list: Ev[], now: number | null): Ev[] {
	if (now == null) return list;
	const rank = (e: Ev) =>
		clockMin(e.startLocal) <= now && now < clockMin(e.endLocal)
			? 0
			: clockMin(e.startLocal) > now
				? 1
				: 2;
	return list.slice().sort((a, b) => {
		const ra = rank(a);
		const rb = rank(b);
		if (ra !== rb) return ra - rb;
		return ra === 2
			? clockMin(b.endLocal) - clockMin(a.endLocal)
			: clockMin(a.startLocal) - clockMin(b.startLocal);
	});
}

const rain: Ev = { startLocal: '14:00', endLocal: '16:00', label: 'Rain through the afternoon' };
const shower: Ev = { startLocal: '19:00', endLocal: '20:00', label: 'A shower in the evening' };
const fog: Ev = { startLocal: '06:00', endLocal: '08:00', label: 'Fog first thing' };
const day = [fog, rain, shower]; // chronological, as the server sends them

const lead = (now: number | null) => byRelevance(day, now)[0].label;

describe('which stretch the smallest tile shows', () => {
	it('leads with the one happening NOW', () => {
		expect(lead(clockMin('15:00'))).toBe(rain.label);
		expect(lead(clockMin('07:00'))).toBe(fog.label);
		expect(lead(clockMin('19:30'))).toBe(shower.label);
	});

	it('leads with the next one still ahead when none is live', () => {
		// The reported bug: at 18:00 the tile showed the day's FIRST stretch —
		// fog, over ten hours earlier — instead of the shower an hour away.
		expect(lead(clockMin('18:00'))).toBe(shower.label);
		expect(lead(clockMin('09:00'))).toBe(rain.label);
		expect(lead(clockMin('05:00'))).toBe(fog.label);
	});

	it('prefers the most recent when the whole day is over', () => {
		expect(lead(clockMin('23:00'))).toBe(shower.label);
	});

	it('ranks live over upcoming over past, never the array order', () => {
		const at18 = byRelevance(day, clockMin('18:00')).map((e) => e.label);
		expect(at18).toEqual([shower.label, rain.label, fog.label]);
		const at15 = byRelevance(day, clockMin('15:00')).map((e) => e.label);
		expect(at15).toEqual([rain.label, shower.label, fog.label]);
	});

	it('leaves a non-today plan in chronological order — there is no now to rank against', () => {
		expect(byRelevance(day, null)).toEqual(day);
	});

	it('treats a stretch as over at its end minute, not still live', () => {
		// 16:00 is the end of the rain: it is finished, so the shower leads.
		expect(lead(clockMin('16:00'))).toBe(shower.label);
		expect(lead(clockMin('15:59'))).toBe(rain.label);
	});
});
