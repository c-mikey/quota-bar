import { attachFlameCanvas } from "./flame.js";

const panel = document.getElementById("panel");
const body = document.getElementById("body");
const cleanups = [];

function clearFlames() {
  while (cleanups.length) {
    try { cleanups.pop()(); } catch { /* ignore */ }
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// T3 reset dot: share of the window still left, measured from the left end.
// Needs both resetsAt and windowDurationMins; otherwise no dot.
function timeLeftPercent(row, now) {
  const mins = Number(row?.windowDurationMins);
  if (!row?.resetsAt || !Number.isFinite(mins) || mins <= 0) return null;
  const reset = Date.parse(row.resetsAt);
  if (!Number.isFinite(reset)) return null;
  const duration = mins * 60000;
  const elapsed = (duration - (reset - now)) / duration;
  return Math.round(Math.max(0, Math.min(1, 1 - elapsed)) * 100);
}

function resetMark(row, now) {
  const left = timeLeftPercent(row, now);
  if (left == null) return null;
  // Snap the 6px dot center to a whole device pixel so the dot stays sharp.
  // Display scale is 100% here, so one device pixel is 1 CSS px.
  // The center stays at least 4px from either end, concentric with the 4px rounded cap.
  const dpr = window.devicePixelRatio || 1;
  const px = "calc(1px / " + dpr + ")";
  const raw = "clamp(4px, " + left + "%, calc(100% - 4px))";
  const at = "round(nearest, " + raw + ", " + px + ")";
  return { left, at };
}

const tip = document.createElement("div");
tip.className = "reset-tip";
tip.hidden = true;
panel.appendChild(tip);
let hoverBar = null;

function formatResetLeft(row, now) {
  if (!row?.resetsAt) return null;
  const reset = Date.parse(row.resetsAt);
  if (!Number.isFinite(reset)) return null;
  let ms = reset - now;
  if (ms < 0) ms = 0;
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return days + "d" + hours + "h";
  return hours + "h" + mins + "m";
}

function rowForBar(bar) {
  const bars = [...body.querySelectorAll(".bar")];
  const i = bars.indexOf(bar);
  if (i < 0 || !lastSnapshot) return null;
  const rows = (lastSnapshot.providers || []).flatMap((p) => p.rows || []);
  return rows[i] || null;
}

function hideResetTip() {
  hoverBar = null;
  tip.hidden = true;
}

function showResetTip(bar) {
  const row = rowForBar(bar);
  const now = Date.now();
  const mark = row ? resetMark(row, now) : null;
  const text = row && mark ? formatResetLeft(row, now) : null;
  const tick = bar.querySelector(".reset-tick");
  if (!mark || !text || !tick) {
    hideResetTip();
    return;
  }
  hoverBar = bar;
  tip.textContent = text;
  tip.hidden = false;
  const panelRect = panel.getBoundingClientRect();
  const barRect = bar.getBoundingClientRect();
  const tickRect = tick.getBoundingClientRect();
  const dotX = tickRect.left + tickRect.width / 2 - panelRect.left;
  const tipW = tip.offsetWidth;
  const tipH = tip.offsetHeight;
  let left = dotX - tipW / 2;
  left = Math.max(6, Math.min(left, panelRect.width - tipW - 6));
  const top = barRect.top - panelRect.top - 4 - tipH;
  tip.style.left = Math.round(left) + "px";
  tip.style.top = Math.round(top) + "px";
}

body.addEventListener("pointerover", (e) => {
  const bar = e.target.closest?.(".bar");
  if (!bar || !body.contains(bar)) return;
  showResetTip(bar);
});

body.addEventListener("pointerout", (e) => {
  const bar = e.target.closest?.(".bar");
  if (!bar || hoverBar !== bar) return;
  const next = e.relatedTarget;
  if (next && bar.contains(next)) return;
  hideResetTip();
});
let lastSnapshot = null;

function render(snapshot) {
  hideResetTip();
  lastSnapshot = snapshot;
  clearFlames();
  const providers = snapshot?.providers || [];
  if (!providers.length) {
    body.innerHTML = '<div class="empty">暂无可用额度。请确认 T3 已登录并写入 ~/.t3/caches。</div>';
    reportSize();
    return;
  }
  const html = [];
  const now = Date.now();
  for (const p of providers) {
    html.push('<div class="gname">' + escapeHtml(p.name) + "</div>");
    for (const row of p.rows) {
      const kind = row.bucket === "five" ? "five" : "week";
      html.push(
        '<div class="row">' +
          '<span class="lab"><i class="sw ' +
          kind +
          '"></i>' +
          escapeHtml(row.label) +
          "</span>" +
          '<div class="bar">' +
          '<div class="bar-clip"><canvas data-kind="' +
          kind +
          '" data-pct="' +
          row.remaining +
          '"' +
          "></canvas></div>" +
          (resetMark(row, now)
            ? '<i class="reset-tick" style="left:' +
              resetMark(row, now).at +
              '" title="窗口剩余时间 ' +
              resetMark(row, now).left +
              '%"></i>'
            : "") +
          "</div>" +
          '<span class="n">' +
          row.remaining +
          "%</span>" +
          "</div>"
      );
    }
  }
  body.innerHTML = html.join("");
  body.querySelectorAll("canvas").forEach((canvas) => {
    const kind = canvas.getAttribute("data-kind");
    const pct = () => Number(canvas.getAttribute("data-pct") || "0");
    cleanups.push(attachFlameCanvas(canvas, kind, pct));
  });
  reportSize();
}

function reportSize() {
  // 面板高度随内容，窗口据此收紧
  // offsetHeight 不受开合动画的 transform 影响
  window.quotaApi?.reportPopupSize?.({ height: panel.offsetHeight });
}

window.quotaApi?.onUpdate((snap) => render(snap));
window.quotaApi?.onPopupState((state) => {
  panel.dataset.open = state?.open ? "1" : "0";
});
window.quotaApi?.get().then(render);

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.quotaApi?.closePopup();
});

function applyBackdrop(dataUrl) {
  if (!dataUrl) return;
  const img = new Image();
  img.onload = () => {
    const pad = 28;
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.filter = "blur(16px) saturate(1.08)";
    ctx.drawImage(img, -pad, -pad, img.width + pad * 2, img.height + pad * 2);
    panel.style.backgroundImage =
      "linear-gradient(rgba(32, 32, 34, 0.94), rgba(32, 32, 34, 0.94)), url(" +
      canvas.toDataURL("image/png") +
      ")";
    panel.style.backgroundSize = "cover";
    panel.style.backgroundPosition = "center";
  };
  img.src = dataUrl;
}

window.quotaApi?.onBackdrop?.((dataUrl) => applyBackdrop(dataUrl));
// The dot moves with time even when quota data does not change.
// Update only the marks so the flame animation is not restarted.
setInterval(() => {
  if (!lastSnapshot) return;
  const rows = (lastSnapshot.providers || []).flatMap((p) => p.rows || []);
  const bars = body.querySelectorAll(".bar");
  if (bars.length !== rows.length) return;
  const now = Date.now();
  bars.forEach((bar, i) => {
    const mark = resetMark(rows[i], now);
    let tick = bar.querySelector(".reset-tick");
    if (!mark) {
      tick?.remove();
      return;
    }
    if (!tick) {
      tick = document.createElement("i");
      tick.className = "reset-tick";
      bar.appendChild(tick);
    }
    tick.style.left = mark.at;
    tick.title = "窗口剩余时间 " + mark.left + "%";
  });
  if (hoverBar && hoverBar.isConnected) showResetTip(hoverBar);
  else if (hoverBar) hideResetTip();
}, 30000);
