// The dev gallery is a CLIENT-ONLY measurement harness: it reads its whole board
// state out of `location.search` (so the audit script can name an exact board),
// mounts WebGL and canvas widgets, and its entire value is what the browser
// actually lays out. Server-rendering it would hydrate over a differently-sized
// board and make the first scan a measurement of a page that no longer exists.
//
// Not published — `src/routes` is outside the package's `files`.
export const ssr = false;
export const prerender = false;
