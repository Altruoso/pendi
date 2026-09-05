// Email bodies are built as HTML strings, so anything a person typed has to go
// through here on the way in. A display name is free text — `<img src=x
// onerror=…>` is a valid thing to type into it — and an unescaped one runs in
// whatever the recipient's client renders.

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Also correct inside a quoted attribute: `&` and both quote characters are
 *  exactly what an `href` needs escaped. */
export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/**
 * A header is one line by definition, so a subject built around something a
 * person typed gets folded to one here. A newline in it either breaks the
 * message or, on a transport that forwards the value verbatim, lets whoever
 * typed it append headers of their own.
 */
export const headerLine = (s: string, max = 120): string =>
  s.replace(/\s+/g, ' ').trim().slice(0, max);
