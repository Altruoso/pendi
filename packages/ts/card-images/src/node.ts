// The element tree a card returns, and two helpers for building one.
//
// Plain objects rather than JSX. satori accepts either, and JSX would mean a
// tsx pipeline, a pragma and a runtime dependency in a package whose entire job
// is to have no framework in it. The helpers below cost twelve lines and make a
// card body read about the same.
//
// One satori rule worth knowing before writing a card: **a `div` with more than
// one child must be `display: flex`** (satori implements a flex-and-block subset
// of CSS via Yoga, and this is the case it refuses rather than guesses at).
// {@link box} sets it for you; {@link text} deliberately does not, because a
// text node's children are a string.

/** A satori element. `props.children` may be a string, a node, or an array. */
export interface CardNode {
  type: string;
  props: {
    style?: Record<string, string | number>;
    children?:
      | CardNode
      | (CardNode | false | null | undefined)[]
      | string
      | number;
    [key: string]: unknown;
  };
}

/** A flex container. Children may be conditional — falsy ones are dropped, so a
 *  card can write `cond && box(…)` without a filter at every call site. */
export function box(
  style: Record<string, string | number>,
  ...children: (CardNode | false | null | undefined)[]
): CardNode {
  const kept = children.filter((c): c is CardNode => Boolean(c));
  return {
    type: "div",
    props: {
      style: { display: "flex", ...style },
      children: kept,
    },
  };
}

/** A run of text. */
export function text(
  style: Record<string, string | number>,
  content: string | number,
): CardNode {
  return { type: "div", props: { style, children: content } };
}
