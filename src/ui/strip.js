import { doubleRing } from "./rings.js";

const strip = document.getElementById("strip");
const items = document.getElementById("items");
const ripple = document.getElementById("ripple");
const dragHandle = document.getElementById("dragHandle");

let dragging = false;

function applyPresentation(state) {
  if (!state) return;
  strip.dataset.mode = state.mode === "free" ? "free" : "docked";
  strip.dataset.theme = state.theme === "light" ? "light" : "dark";
  strip.dataset.dragging = state.dragging ? "1" : "0";
  dragging = !!state.dragging;
}

function reportSize() {
  const cs = getComputedStyle(strip);
  const px = (v) => parseFloat(v) || 0;
  const legend = strip.querySelector(".legend");
  const width =
    px(cs.paddingLeft) +
    px(cs.paddingRight) +
    px(cs.borderLeftWidth) +
    px(cs.borderRightWidth) +
    (legend ? legend.getBoundingClientRect().width : 0) +
    px(cs.columnGap) +
    items.getBoundingClientRect().width;
  window.quotaApi?.reportStripSize?.({ width: Math.ceil(width) + 2 });
}

function render(snapshot) {
  const providers = snapshot?.providers || [];
  if (!providers.length) {
    items.innerHTML = '<span class="empty">暂无额度数据</span>';
  } else {
    items.innerHTML = providers
      .map((p) => {
        const ring = doubleRing(p.weekRemaining ?? 0, p.fiveRemaining);
        return (
          '<div class="item">' +
          ring +
          '<span class="name" title="' +
          escapeAttr(p.name) +
          '">' +
          escapeHtml(p.name) +
          "</span></div>"
        );
      })
      .join("");
  }
  reportSize();
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

function pulseRipple(ev) {
  const node = document.getElementById("ripple");
  const rect = strip.getBoundingClientRect();
  const x = ev?.clientX != null ? ev.clientX - rect.left : rect.width / 2;
  const y = ev?.clientY != null ? ev.clientY - rect.top : rect.height / 2;
  node.hidden = false;
  node.style.left = x + "px";
  node.style.top = y + "px";
  node.style.animation = "none";
  void node.offsetWidth;
  node.style.animation = "";
  clearTimeout(pulseRipple.timer);
  pulseRipple.timer = setTimeout(() => {
    node.hidden = true;
  }, 400);
}

strip.addEventListener("click", (ev) => {
  if (dragging) return;
  if (ev.target === dragHandle || dragHandle.contains(ev.target)) return;
  pulseRipple(ev);
  window.quotaApi?.clickStrip();
});

dragHandle.addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0) return;
  ev.preventDefault();
  ev.stopPropagation();
  window.quotaApi?.startDrag?.({
    grabOffsetX: ev.clientX,
    grabOffsetY: ev.clientY,
  });
});

window.quotaApi?.onUpdate((snap) => render(snap));
window.quotaApi?.onStripActive((state) => {
  strip.classList.toggle("active", !!state?.active);
});
window.quotaApi?.onPresentation?.(applyPresentation);
window.quotaApi?.getPresentation?.().then(applyPresentation);
window.quotaApi?.get().then(render);
if (document.fonts?.ready) document.fonts.ready.then(reportSize);
