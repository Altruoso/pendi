// Pendi's design system, drawn to a picture on a server: the same tokens
// app.css defines, resolved for the theme, accent, style and typeface a person
// chose, rasterised with no DOM and no browser. docs/CARD_IMAGES.md covers how
// the bytes get served and what that costs in privacy.
//
// **Nothing here knows what a Discord embed is.** A card is a size, a spec and
// an appearance; who shows it, and how, is the caller's business.
//
// **"Card" here means a PICTURE, and `BotCard` means a structured summary.** The
// words collide and the things do not, and a reply can carry both — bot-core's
// floor is that the words stand alone and the picture is an enrichment.
export {
  CARD_RENDER_REVISION,
  type CardDefinition,
  type RenderCardOptions,
  type RenderedCard,
  renderCard,
} from "./render.js";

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

export { type CardTheme, MARK_MIN_CONTRAST, cardTheme } from "./theme.js";

export { box, type CardNode, text } from "./node.js";

// Exported because the chart models emit app.css colour strings and a caller
// may need to resolve one without drawing a whole card.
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

export { CARD_FONT_FAMILIES, type CardFont, loadCardFonts } from "./fonts.js";

// Exported so a caller needing a single colour — an embed's edge, an email's
// background — reads the same value the renderer would rather than pinning a
// second copy of it.
export {
  ACCENT_TOKENS,
  FONT_STACKS,
  STYLE_TOKENS,
  THEME_ALIASES,
  THEME_TOKENS,
  type TokenMap,
} from "./theme-tokens.generated.js";
