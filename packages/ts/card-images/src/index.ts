// Pendi's design system, drawn to a picture on a server.
//
// **What this package is for.** Until now the only thing that could draw Pendi
// was the browser the person's preferences lived in, so anything else that
// wanted to show them their own data — a chat bot, an email, a share sheet —
// had to describe it in words or fake it with a lookalike. This renders the
// real thing: the same tokens app.css defines, resolved for the theme, accent,
// style and typeface that person actually chose, laid out with the same models
// the Svelte components use, rasterised with no DOM and no browser.
//
// **It is not Discord's.** Nothing here knows what a Discord embed is. A card
// is a size, a spec and an appearance; who shows it, and how, is the caller's
// business. The web's share cards and the transactional emails are the next two
// callers and neither should have to route through a chat platform's vocabulary
// to get a picture.
//
// **"Card" here means a picture, and `BotCard` means a structured summary.**
// The two words collide and the things do not: a `BotCard` is fields and a
// title that every platform renders in its own chrome, while a card IMAGE is
// pixels. A reply can carry both — and should, because bot-core's floor is that
// the words stand alone and the picture is an enrichment.
//
// See docs/CARD_IMAGES.md for how the bytes get served and what that costs in
// privacy.

// The drawing seam.
export {
  CARD_RENDER_REVISION,
  type CardDefinition,
  type RenderCardOptions,
  type RenderedCard,
  renderCard,
} from "./render.js";

// The cards themselves, and the registry a URL dispatches through.
export {
  type AllowanceCardSpec,
  allowanceCard,
  type BalanceCardSpec,
  type BalanceCardTense,
  balanceCard,
  CARD_DEFINITIONS,
  type CardKind,
  type ProgressCardSpec,
  progressCard,
  type WatchingCardPerson,
  type WatchingCardPoint,
  type WatchingCardSpec,
  watchingCard,
} from "./cards/index.js";

// A person's appearance, resolved into colours and faces.
export { type CardTheme, MARK_MIN_CONTRAST, cardTheme } from "./theme.js";

// Building an element tree without JSX.
export { box, type CardNode, text } from "./node.js";

// Evaluating app.css's colour language — `var()`, `oklch()`, `color-mix()` —
// outside a browser. Exported because the chart models emit these strings and a
// caller may need to resolve one without drawing a whole card.
export {
  contrastRatio,
  ensureContrast,
  formatRgba,
  type Oklab,
  oklabDistance,
  oklchToRgba,
  quantise,
  relativeLuminance,
  resolveColor,
  resolveRgba,
  rgbaToOklab,
  type Rgba,
  type TokenLookup,
} from "@pendi/engine";

// The typefaces, and which one each `data-app-font` maps to.
export { CARD_FONT_FAMILIES, type CardFont, loadCardFonts } from "./fonts.js";

// The token table itself, generated from app.css. Exported so a caller that
// needs a single colour (an embed's edge, an email's background) can read the
// same value the renderer would, instead of pinning a second copy of it.
export {
  ACCENT_TOKENS,
  FONT_STACKS,
  STYLE_TOKENS,
  THEME_ALIASES,
  THEME_TOKENS,
  type TokenMap,
} from "./theme-tokens.generated.js";
