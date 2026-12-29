export const WEEK = ["#22d3ee", "#3b82f6"];
export const FIVE = ["#e879f9", "#8b5cf6"];

export function gradientCss(colors) {
  return "linear-gradient(135deg, " + colors[0] + ", " + colors[1] + ")";
}

export function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

export function lerpColor(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}
