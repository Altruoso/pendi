/**
 * The single id→href map: where a reference to a record of `table` should
 * link. Tables with dedicated routes get them; everything else deep-links
 * into the generic data browser, which opens the record dialog via `?open=`.
 * Dumb lookup only — no fetching, no business logic.
 */
export function refHref(table: string | undefined, key: unknown): string | undefined {
	if (!table || key == null || key === '') return undefined;
	const k = typeof key === 'string' ? key : JSON.stringify(key);
	switch (table) {
		case 'user':
			return `/users/${encodeURIComponent(k)}`;
		case 'circle':
			return `/circles/${encodeURIComponent(k)}`;
		case 'feed':
			return `/feeds/${encodeURIComponent(k)}`;
		default:
			return `/data/${encodeURIComponent(table)}?open=${encodeURIComponent(JSON.stringify(key))}`;
	}
}
