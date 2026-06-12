/**
 * Fritsch–Carlson monotone cubic spline → SVG path. Shared by the energy
 * curve (time runs down the y axis) and the pursuit pace chart (time runs
 * along the x axis): `independent` names the axis the data is ordered by.
 * Monotone interpolation never overshoots — a progress line can't dip on a
 * day nothing happened, and the energy curve can't invent peaks.
 */
export interface XY {
  x: number;
  y: number;
}

export function monotonePath(
  pts: XY[],
  independent: 'x' | 'y' = 'x'
): string {
  const flip = independent === 'y';
  // Normalize to (t = independent, v = dependent) space.
  const p = flip
    ? pts.map(({ x, y }) => ({ t: y, v: x }))
    : pts.map(({ x, y }) => ({ t: x, v: y }));
  const n = p.length;
  const fmt = (t: number, v: number): string =>
    flip ? `${v.toFixed(2)} ${t.toFixed(2)}` : `${t.toFixed(2)} ${v.toFixed(2)}`;
  if (n < 2) return n === 1 ? `M ${fmt(p[0].t, p[0].v)}` : '';

  const dts: number[] = [];
  const secant: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dt = p[i + 1].t - p[i].t || 1e-6;
    dts.push(dt);
    secant.push((p[i + 1].v - p[i].v) / dt);
  }
  const m: number[] = new Array(n);
  m[0] = secant[0];
  m[n - 1] = secant[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (secant[i - 1] * secant[i] <= 0) m[i] = 0;
    else m[i] = (secant[i - 1] + secant[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (secant[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / secant[i];
    const b = m[i + 1] / secant[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * secant[i];
      m[i + 1] = t * b * secant[i];
    }
  }
  let d = `M ${fmt(p[0].t, p[0].v)}`;
  for (let i = 0; i < n - 1; i++) {
    const dt = dts[i];
    const c1t = p[i].t + dt / 3;
    const c1v = p[i].v + (m[i] * dt) / 3;
    const c2t = p[i + 1].t - dt / 3;
    const c2v = p[i + 1].v - (m[i + 1] * dt) / 3;
    d += ` C ${fmt(c1t, c1v)} ${fmt(c2t, c2v)} ${fmt(p[i + 1].t, p[i + 1].v)}`;
  }
  return d;
}
