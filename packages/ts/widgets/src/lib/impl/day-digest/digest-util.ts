// Small date helpers for the "This day" digest. Filtering is by the user's LOCAL
// day (not the stored UTC string), so an episode/reminder lands on the day they'd
// actually see it on the clock.

/** Local YYYY-MM-DD for an ISO datetime. */
export function localDay(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local clock time for an ISO datetime, honoring the 12/24h preference. */
export function clockOf(iso: string | undefined, hour12 = true): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12 });
}

/** A YYYY-MM-DD shifted by n days. */
export function addDays(date: string, n: number): string {
	const d = new Date(`${date}T00:00:00`);
	d.setDate(d.getDate() + n);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
