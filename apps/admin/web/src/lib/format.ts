/** Format an ISO date/datetime for compact display, or a dash when empty. */
export function fmtDate(value: unknown): string {
	if (value == null || value === '') return '—';
	const d = new Date(String(value));
	if (Number.isNaN(d.getTime())) return String(value);
	return d.toLocaleString(undefined, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

/** A short "3d ago" / "in 2h" relative label. */
export function relTime(value: unknown): string {
	if (value == null || value === '') return 'never';
	const t = new Date(String(value)).getTime();
	if (Number.isNaN(t)) return String(value);
	const diff = t - Date.now();
	const abs = Math.abs(diff);
	const units: [number, Intl.RelativeTimeFormatUnit][] = [
		[31536000000, 'year'],
		[2592000000, 'month'],
		[86400000, 'day'],
		[3600000, 'hour'],
		[60000, 'minute']
	];
	const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
	for (const [ms, unit] of units) {
		if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
	}
	return 'just now';
}

export function truncate(value: string, n = 64): string {
	return value.length > n ? value.slice(0, n - 1) + '…' : value;
}

/** Render any cell value as plain text (objects → compact JSON). */
export function cellText(value: unknown): string {
	if (value == null || value === '') return '—';
	if (typeof value === 'object') {
		try {
			return truncate(JSON.stringify(value), 80);
		} catch {
			return '[object]';
		}
	}
	return String(value);
}

export function prettyJson(value: unknown): string {
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}
