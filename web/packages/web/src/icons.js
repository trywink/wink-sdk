// Icons and the mark, from ICONS (absolute paths in a 24×24 box, stroked round; `fill` ones filled).

/* icons:begin */
// biome-ignore format: scripts/icons.py writes it.
const ICONS = {"icons": {"box": 24, "lineCap": "round", "lineJoin": "round", "shapes": {"alert": {"d": "M 12 7 L 12 13 M 12 17 L 12.01 17"}, "capture": {"d": "M 4 8.5 C 4 7.672 4.672 7 5.5 7 L 7.5 7 L 9 5 L 15 5 L 16.5 7 L 18.5 7 C 19.328 7 20 7.672 20 8.5 L 20 17.5 C 20 18.328 19.328 19 18.5 19 L 5.5 19 C 4.672 19 4 18.328 4 17.5 Z M 8.5 13 C 8.5 11.067 10.067 9.5 12 9.5 C 13.933 9.5 15.5 11.067 15.5 13 C 15.5 14.933 13.933 16.5 12 16.5 C 10.067 16.5 8.5 14.933 8.5 13 Z"}, "chat": {"d": "M 4 4 L 14.5 4 C 17.538 4 20 6.462 20 9.5 L 20 14.5 C 20 17.538 17.538 20 14.5 20 L 9.5 20 C 6.462 20 4 17.538 4 14.5 Z"}, "check": {"d": "M 5 12.5 L 9.5 17 L 19 7.5"}, "chevron-left": {"d": "M 15 18 L 9 12 L 15 6"}, "chevron-right": {"d": "M 9 18 L 15 12 L 9 6"}, "close": {"d": "M 7 7 L 17 17 M 17 7 L 7 17"}, "copy": {"d": "M 10 8 L 20 8 C 21.105 8 22 8.895 22 10 L 22 20 C 22 21.105 21.105 22 20 22 L 10 22 C 8.895 22 8 21.105 8 20 L 8 10 C 8 8.895 8.895 8 10 8 Z M 4 16 C 2.9 16 2 15.1 2 14 L 2 4 C 2 2.9 2.9 2 4 2 L 14 2 C 15.1 2 16 2.9 16 4"}, "dot": {"d": "M 8 12 C 8 9.791 9.791 8 12 8 C 14.209 8 16 9.791 16 12 C 16 14.209 14.209 16 12 16 C 9.791 16 8 14.209 8 12 Z", "fill": true}, "draw": {"d": "M 15.5 4.5 L 19.5 8.5 L 9 19 L 5 19 L 5 15 Z M 13.5 6.5 L 17.5 10.5"}, "erase": {"d": "M 4.6 14.6 L 13.8 5.4 C 14.578 4.638 15.822 4.638 16.6 5.4 L 19.5 8.3 C 20.262 9.078 20.262 10.322 19.5 11.1 L 12 19 L 8.5 19 L 4.6 15.1 C 4.385 14.91 4.261 14.637 4.261 14.35 C 4.261 14.063 4.385 13.79 4.6 13.6 Z M 9.5 9.5 L 15 15 M 12 19 L 20 19"}, "play": {"d": "M 8 5.5 C 8 4.5 8.433 4.25 9.3 4.75 L 18.7 10.7 C 19.567 11.233 19.567 11.767 18.7 12.3 L 9.3 18.25 C 8.433 18.75 8 18.5 8 17.5 Z", "fill": true}, "queue": {"d": "M 4 13 L 6.5 6 L 17.5 6 L 20 13 L 20 18 C 20 18.552 19.552 19 19 19 L 5 19 C 4.448 19 4 18.552 4 18 Z M 4 13 L 8.5 13 L 9.5 15 L 14.5 15 L 15.5 13 L 20 13"}, "record": {"d": "M 4 12 C 4 7.582 7.582 4 12 4 C 16.418 4 20 7.582 20 12 C 20 16.418 16.418 20 12 20 C 7.582 20 4 16.418 4 12 Z"}, "reply": {"d": "M 20 18 L 20 16 C 20 13.791 18.209 12 16 12 L 4 12 M 9 17 L 4 12 L 9 7"}, "send": {"d": "M 12 19 L 12 5 M 6 11 L 12 5 L 18 11"}, "stop": {"d": "M 9 7 L 15 7 C 16.105 7 17 7.895 17 9 L 17 15 C 17 16.105 16.105 17 15 17 L 9 17 C 7.895 17 7 16.105 7 15 L 7 9 C 7 7.895 7.895 7 9 7 Z", "fill": true}, "voice": {"d": "M 12 3 L 12 3 C 13.657 3 15 4.343 15 6 L 15 11 C 15 12.657 13.657 14 12 14 L 12 14 C 10.343 14 9 12.657 9 11 L 9 6 C 9 4.343 10.343 3 12 3 Z M 5 11 C 5 14.866 8.134 18 12 18 C 15.866 18 19 14.866 19 11 M 12 18 L 12 21"}}, "stroke": 2}, "mark": {"box": 100, "dot": {"cx": 68.82, "cy": 39.12, "r": 5.94, "rSmall": 7.59}, "smallBelow": 32, "square": "M 11 8 L 70 8 C 82 8 92 18 92 30 L 92 70 C 92 82 82 92 70 92 L 30 92 C 18 92 8 82 8 70 L 8 11 C 8 9 9 8 11 8 Z", "w": "M 31.2 39.78 C 32.96 49.9 35.82 57.38 39.78 62.22 C 42.42 54.74 45.72 48.8 49.68 44.4 C 52.32 51.44 55.62 57.38 59.58 62.22 C 61.34 57.82 62.88 53.86 64.2 50.34", "wStroke": 7.26, "wStrokeSmall": 9.9, "x": "M 38 38 L 64 64 M 64 38 L 38 64", "xStroke": 8}};
/* icons:end */

// A stroke with round ends.
const line = (outline, color, width) =>
  `<path d="${outline}" style="fill:none;stroke:${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

const path = (name, color = "currentColor", width = ICONS.icons.stroke) => {
  const { d, fill } = ICONS.icons.shapes[name];
  return fill ? `<path d="${d}" style="fill:${color}"/>` : line(d, color, width);
};

export const svg = (size, inner, box = "0 0 24 24") =>
  `<svg viewBox="${box}" width="${size}" height="${size}" aria-hidden="true">${inner}</svg>`;
export const icon = (name, size = 24, color, width) => svg(size, path(name, color, width));
export const recordIcon = (size, dot = "var(--wk-accent)") => svg(size, path("record") + path("dot", dot));
// Stops a voice note: the square in its ring, as iOS.
export const stopRing = svg(
  24,
  '<circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
    '<rect x="8.5" y="8.5" width="7" height="7" rx="1.2" fill="currentColor"/>',
);
// The mark (SPECS.md «Compact button»): the speech-bubble pointer (its top-left corner pointed) in markBody, the W
// in markGlyph (11/100 of the size; 15/100 below 32), the dot in accent; the whole 100-box, so 64 draws a 54 body.
// On the left half of the screen its pointed corner goes to the top right, the W and the dot as they
// are: the body is drawn both ways and the stage shows one (`.cn.r`, `.cn.l`; see STYLE).
const body = fill =>
  `<path class="cn r" d="${ICONS.mark.square}" style="fill:${fill}"/>` +
  `<path class="cn l" d="${ICONS.mark.square}" transform="matrix(-1 0 0 1 100 0)" style="fill:${fill}"/>`;
export function markSVG(size) {
  const { smallBelow, w: glyph, wStroke, wStrokeSmall, dot } = ICONS.mark;
  const isSmall = size < smallBelow;
  return svg(
    size,
    body("var(--wk-mark-body)") +
      line(glyph, "var(--wk-mark-glyph)", isSmall ? wStrokeSmall : wStroke) +
      `<circle cx="${dot.cx}" cy="${dot.cy}" r="${isSmall ? dot.rSmall : dot.r}" style="fill:var(--wk-accent)"/>`,
    "0 0 100 100",
  );
}

// «Close»: the mark's body in accent (turned the same way) with the ✕ in onAccent (stroke 8/100).
export const closeSVG = size =>
  svg(size, body("var(--wk-accent)") + line(ICONS.mark.x, "var(--wk-on-accent)", ICONS.mark.xStroke), "0 0 100 100");
// In progress: Ø18, stroke 2.5, the track in surface2 and a quarter in accent.
export const SPINNER =
  '<svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">' +
  '<circle cx="9" cy="9" r="7.75" style="fill:none;stroke:var(--wk-surface-2)" stroke-width="2.5"/>' +
  '<path d="M9 1.25 A7.75 7.75 0 0 1 16.75 9" style="fill:none;stroke:var(--wk-accent)" stroke-width="2.5" stroke-linecap="round"/></svg>';
