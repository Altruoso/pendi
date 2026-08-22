// The dev gallery is a CLIENT-ONLY measurement harness: its whole value is what the
// browser really lays out, so server-rendering it would hydrate over a
// differently-sized board and make the first scan measure a page that is gone.
export const ssr = false;
export const prerender = false;
