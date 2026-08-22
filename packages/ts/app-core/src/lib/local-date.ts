/** A LOCAL `YYYY-MM-DD`, for any user-facing "today": `toISOString()` is UTC, and
 *  so is a day out either side of midnight for anybody not on it. */
export function localDateStr(date: Date = new Date()): string {
	return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
