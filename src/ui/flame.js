import { hexToRgb, lerpColor, WEEK, FIVE } from "./theme.js";

/**
 * 方案四 火焰暗流.
 * 底色是方案 C 的亮渐变；火焰是从认可样张纹理里取出的浅色丝纹，叠在底色上。
 * 丝纹在填充右侧更密，向左慢慢变稀并消失；中间更密，靠近上下边更稀。
 * 丝纹随时间从右向左流动，右端没有球、白点或光晕。
 */
const masks = {};

function loadMask(kind) {
  if (masks[kind]) return masks[kind];
  const state = { data: null, w: 0, h: 0 };
  masks[kind] = state;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const cx = c.getContext("2d", { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    const px = cx.getImageData(0, 0, c.width, c.height).data;
    const data = new Float32Array(c.width * c.height);
    for (let i = 0; i < data.length; i++) data[i] = px[i * 4] / 255;
    state.data = data;
    state.w = c.width;
    state.h = c.height;
  };
  img.src = new URL("./strand-" + kind + ".png", import.meta.url).href;
  return state;
}

function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function sampleMask(mask, u, v) {
  const fx = u * mask.w - 0.5;
  const fy = v * mask.h - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const xa = ((x0 % mask.w) + mask.w) % mask.w;
  const xb = (xa + 1) % mask.w;
  const ya = Math.max(0, Math.min(mask.h - 1, y0));
  const yb = Math.max(0, Math.min(mask.h - 1, y0 + 1));
  const a = mask.data[ya * mask.w + xa];
  const b = mask.data[ya * mask.w + xb];
  const c = mask.data[yb * mask.w + xa];
  const d = mask.data[yb * mask.w + xb];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}

const GAIN = 1.8;
const SPEED = 0.06; // 纹理宽度 / 秒，方向向左

export function paintFlame(ctx, width, height, timeSec, kind) {
  const colors = kind === "five" ? FIVE : WEEK;
  const c0 = hexToRgb(colors[0]);
  const c1 = hexToRgb(colors[1]);
  const mask = loadMask(kind);
  const img = ctx.createImageData(width, height);
  const data = img.data;
  // 丝纹按填充宽度等比铺开，和样张一样随条子长度伸缩
  const texAspect = mask.w ? mask.w / mask.h : 1400 / 84;
  const shift = timeSec * SPEED;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const envY = Math.pow(Math.sin(Math.PI * v), 0.9);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const base = lerpColor(c0, c1, u);
      let a = 0;
      if (mask.data) {
        const envX = Math.pow(smooth(0.18, 1.0, u), 1.6);
        // 横向按高度比例取样，保持丝纹形状不被拉长
        const tu = u + shift;
        const m = sampleMask(mask, tu, v);
        a = Math.min(1, m * envX * envY * GAIN);
      }
      const i = (y * width + x) * 4;
      data[i] = Math.round(base[0] + (255 - base[0]) * a);
      data[i + 1] = Math.round(base[1] + (255 - base[1]) * a);
      data[i + 2] = Math.round(base[2] + (255 - base[2]) * a);
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function attachFlameCanvas(canvas, kind, getPct) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let raf = 0;
  const start = performance.now();
  loadMask(kind);
  const draw = (now) => {
    const track = canvas.parentElement;
    const pct = Math.max(0, Math.min(100, Number(getPct()) || 0));
    const cssW = Math.max(1, track?.clientWidth || canvas.clientWidth || 1);
    const cssH = Math.max(8, track?.clientHeight || 8);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const fillW = Math.max(1, Math.round((cssW * pct) / 100));
    const w = Math.max(1, Math.round(fillW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.style.width = fillW + "px";
    canvas.style.height = cssH + "px";
    if (pct > 0) paintFlame(ctx, w, h, (now - start) / 1000, kind);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
    raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(raf);
}
