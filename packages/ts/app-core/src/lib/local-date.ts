/**
 * Today's (or a given date's) calendar date as a LOCAL `YYYY-MM-DD`.
 * `Date.prototype.toISOString()` is UTC, so it can be a day off for users
 * behind/ahead of UTC near midnight — use this for any user-facing "today".
 */
export function localDateStr(date: Date = new Date()): string {
	return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
