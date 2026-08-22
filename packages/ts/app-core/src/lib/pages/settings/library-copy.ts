/**
 * What a failed Library action is allowed to say — fallbacks in `errorMessage`'s
 * sense, read only when the failure carried no reason worth reading.
 *
 * Two of the three land in an INLINE slot rather than a toast, so each names its
 * own half of the page: "add to your library" and "add to your Showcase" are two
 * different uploads with two different size limits, and somebody staring at the
 * wrong one cannot tell.
 */
export const LIBRARY_ERROR = {
	addItem: "Couldn't add that to your library just now.",
	/** "Export" on a saved item — a tree becomes a .glb, everything else its bytes. */
	exportItem: "Couldn't export that just now.",
	addShowcaseMedia: "Couldn't add that to your Showcase just now."
} as const;
