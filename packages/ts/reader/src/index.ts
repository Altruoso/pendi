/**
 * @pendi/reader — the framework-neutral RSS/Atom reader shared by both doors.
 * The pure item mapper (`mapRawItems` + helpers) and the repo orchestration
 * (`createReader`) are carved out of the hosted `FeedsService` so the on-device
 * client can run byte-identical reader logic over the WebView `DOMParser`,
 * while the server keeps `rss-parser` as its tokenizer. The feed transport
 * (fetch + tokenize + sanitize) is injected per door.
 */
export * from "./mapper.js";
export * from "./reader.js";
