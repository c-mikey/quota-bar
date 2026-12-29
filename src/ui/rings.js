import { WEEK, FIVE } from "./theme.js";

let uid = 0;

export function doubleRing(weekly, session) {
  const id = "g" + ++uid;
  const ro = 16;
  const ri = 9.4;
  const co = 2 * Math.PI * ro;
  const ci = 2 * Math.PI * ri;
  const weekPct = Math.max(0, Math.min(100, weekly ?? 0));
  const inner =
    session == null
      ? ""
      : [
          '<circle cx="21" cy="21" r="' + ri + '" fill="none" stroke="#3a3a3e" stroke-width="3.1"/>',
          '<circle cx="21" cy="21" r="' +
            ri +
            '" fill="none" stroke="url(#' +
            id +
            'i)" stroke-width="3.1" stroke-linecap="round"',
          ' stroke-dasharray="' +
            (ci * Math.max(0, Math.min(100, session))) / 100 +
            " " +
            ci +
            '" transform="rotate(-90 21 21)"/>',
        ].join("");
  return [
    '<svg width="42" height="42" viewBox="0 0 42 42" aria-hidden="true">',
    "<defs>",
    '<linearGradient id="' + id + 'o" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0" stop-color="' + WEEK[0] + '"/>',
    '<stop offset="1" stop-color="' + WEEK[1] + '"/>',
    "</linearGradient>",
    '<linearGradient id="' + id + 'i" x1="0" y1="0" x2="1" y2="1">',
    '<stop offset="0" stop-color="' + FIVE[0] + '"/>',
    '<stop offset="1" stop-color="' + FIVE[1] + '"/>',
    "</linearGradient>",
    "</defs>",
    '<circle cx="21" cy="21" r="' + ro + '" fill="none" stroke="#3a3a3e" stroke-width="3.4"/>',
    '<circle cx="21" cy="21" r="' +
      ro +
      '" fill="none" stroke="url(#' +
      id +
      'o)" stroke-width="3.4" stroke-linecap="round"',
    ' stroke-dasharray="' + (co * weekPct) / 100 + " " + co + '" transform="rotate(-90 21 21)"/>',
    inner,
    "</svg>",
  ].join("");
}
