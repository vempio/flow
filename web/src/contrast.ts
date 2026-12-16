/** Parses a CSS colour as the browser reports it (`rgb(...)`, `rgba(...)`, `#rgb`, `#rrggbb`); null for none or transparent. */
export function parseColour(css: string | null | undefined): [number, number, number] | null {
  if (!css) return null;
  const s = css.trim().toLowerCase();
  let m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return a < 0.5 ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]) {
  const [R, G, B] = [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

/** WCAG contrast ratio between two colours. */
export function contrast(a: [number, number, number], b: [number, number, number]) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The text colour to use on a box: the one it already has if it reads well on the fill (4.5:1), otherwise
 * whichever of the light and dark candidates contrasts more. Null when nothing needs changing, including
 * boxes without a solid fill, whose text sits on the page background the theme was made for.
 */
export function legibleText(fill: string, text: string, light: string, dark: string): string | null {
  const f = parseColour(fill), t = parseColour(text);
  if (!f) return null;
  if (t && contrast(f, t) >= 4.5) return null;
  return contrast(f, parseColour(light)!) >= contrast(f, parseColour(dark)!) ? light : dark;
}
