import { app, BrowserWindow, desktopCapturer, ipcMain, nativeImage, screen } from "electron";
import koffi from "koffi";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  dockToTaskbar,
  computeDockRect,
  nativeWindowDipRect,
  reassertTopmost,
  promoteFloating,
  taskbarMetrics,
  isLeftButtonDown,
  readTaskbarTheme,
  screenshotOverlayActive,
} from "./dock.mjs";
import { resolveSnapStage } from "./snap.mjs";
import { defaultCacheDir, loadQuotaFromDir, watchQuotaDir } from "./quota/watch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === "win32";

let stripWindow = null;
let popupWindow = null;
let previewWindow = null;
let stopWatch = null;
let dockTimer = null;
let themeTimer = null;
let dragTimer = null;
let latestSnapshot = { now: Date.now(), providers: [] };
let popupOpen = false;
let stripBounds = null;
let stripContentWidth = null;
let popupContentHeight = null;

/** @type {'docked' | 'free' | 'dragging'} */
let stripMode = "docked";
/** @type {'dark' | 'light'} */
let themeScheme = "dark";
/** @type {'confirm' | 'preview' | null} */
let snapStage = null;
/** @type {{ grabOffsetX: number, grabOffsetY: number } | null} */
let dragState = null;
const STRIP_HEIGHT_FALLBACK = 40;

function preloadPath() {
  return path.join(__dirname, "preload.cjs");
}

function stripHeight() {
  if (isWin && stripWindow && !stripWindow.isDestroyed()) {
    const target = computeDockRect(stripWindow, { width: stripWidth() });
    if (target.ok) return target.height;
  }
  return STRIP_HEIGHT_FALLBACK;
}

function stripWidth() {
  const providerCount = latestSnapshot.providers.length;
  return stripContentWidth ?? Math.max(200, 90 + providerCount * 130);
}

function createStrip() {
  stripWindow = new BrowserWindow({
    width: 360,
    height: STRIP_HEIGHT_FALLBACK,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  stripWindow.setAlwaysOnTop(true, "screen-saver");
  stripWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  stripWindow.loadFile(path.join(__dirname, "ui", "strip.html"));
  stripWindow.once("ready-to-show", () => {
    stripWindow.showInactive();
    layoutStrip();
    pushSnapshot();
    pushPresentation();
  });
}

function createPopup() {
  popupWindow = new BrowserWindow({
    width: 440,
    height: 420,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    focusable: true,
    show: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  popupWindow.setAlwaysOnTop(true, "screen-saver");
  popupWindow.loadFile(path.join(__dirname, "ui", "popup.html"));
  popupWindow.on("blur", () => {
    if (popupOpen) closePopup();
  });
}

function createPreview() {
  previewWindow = new BrowserWindow({
    width: 200,
    height: STRIP_HEIGHT_FALLBACK,
    x: -32000,
    y: -32000,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    show: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  previewWindow.setAlwaysOnTop(true, "screen-saver");
  previewWindow.setIgnoreMouseEvents(true);
  previewWindow.loadFile(path.join(__dirname, "ui", "preview.html"));
}


function dockTargetPlausible(target) {
  if (!target?.ok) return false;
  const shellH = target.shellBottom - target.shellTop;
  if (!(shellH >= 32 && shellH <= 160)) return false;
  return screen.getAllDisplays().some((display) => {
    const b = display.bounds;
    const bottom = b.y + b.height;
    return (
      Math.abs(target.shellBottom - bottom) <= 8 &&
      target.trayLeft >= b.x - 2 &&
      target.trayLeft <= b.x + b.width + 2
    );
  });
}

// While a screenshot overlay is up, the strip and popup must not paint above it
// and must not take clicks. Opacity 0 keeps the windows alive (no blur/close),
// and ignoring mouse events lets the selection drag reach the overlay.
let captureSuppressed = false;
let captureTimer = null;

function applyCaptureSuppression(win, suppressed) {
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(suppressed);
  win.setOpacity(suppressed ? 0 : 1);
}

function syncCaptureSuppression() {
  if (!isWin) return;
  const active = screenshotOverlayActive();
  if (active === captureSuppressed) return;
  captureSuppressed = active;
  applyCaptureSuppression(stripWindow, active);
  applyCaptureSuppression(popupWindow, active);
  applyCaptureSuppression(previewWindow, active);
  if (!active) {
    if (stripWindow && !stripWindow.isDestroyed()) {
      stripWindow.setAlwaysOnTop(true, "screen-saver");
      if (stripMode === "docked") layoutStrip();
    }
    if (popupOpen) layoutPopup();
  }
}

function layoutStrip() {
  if (!stripWindow || stripWindow.isDestroyed()) return;
  const width = stripWidth();
  const height = stripHeight();

  if (stripMode === "free" || stripMode === "dragging") {
    const cur = stripWindow.getBounds();
    const x = stripBounds?.x ?? cur.x;
    const y = stripBounds?.y ?? cur.y;
    stripWindow.setBounds({ x, y, width, height }, false);
    stripBounds = { x, y, width, height };
    if (isWin) promoteFloating(stripWindow);
    return;
  }

  if (!isWin) {
    stripWindow.setSize(width, height, false);
    const display = screen.getPrimaryDisplay();
    const wa = display.workArea;
    const x = wa.x + wa.width - width - 160;
    const y = wa.y + wa.height - 52;
    stripWindow.setPosition(x, y, false);
    stripBounds = { x, y, width, height };
    return;
  }
  // Screenshot tools can shift or misreport the tray notify rect. Holding an
  // already docked strip avoids moving it and leaving a ghost in the capture.
  if (stripBounds && screenshotOverlayActive()) {
    return;
  }

  // Dock in DIP. Frameless Electron often paints taller than the content height
  // we ask for, so clamp with the native window rect and treat "already docked"
  // as x/width match plus vertically inside the taskbar band.
  const target = computeDockRect(stripWindow, { height, width });
  if (target.ok && !dockTargetPlausible(target) && (stripBounds || screenshotOverlayActive())) {
    return;
  }
  if (target.ok) {
    const nativeNow = nativeWindowDipRect(stripWindow) || stripWindow.getBounds();
    // The painted strip is the renderer, which stays at the requested content
    // height and is pinned to the top of the native window. The native window
    // itself cannot shrink below ~64px, so it may extend past the taskbar.
    // Match x/y of that painted origin, not whether the oversized window sits
    // inside the taskbar band.
    const alreadyDocked =
      Math.abs(Math.round(nativeNow.x) - target.x) <= 1 &&
      Math.abs(Math.round(nativeNow.y) - target.y) <= 1 &&
      Math.abs(Math.round(nativeNow.width) - target.width) <= 1;
    if (alreadyDocked) {
      stripBounds = {
        x: Math.round(nativeNow.x),
        y: Math.round(nativeNow.y),
        width: Math.round(nativeNow.width),
        height: Math.round(nativeNow.height),
      };
      return;
    }

    // Keep the painted content centered in the taskbar. Do not slide the
    // oversized native window up to pin its bottom to the taskbar bottom:
    // the rings live at the top of that window, so lifting it pushes them
    // onto or above the taskbar's top edge.
    const y = target.y;
    const docked = dockToTaskbar(stripWindow, { height: target.height, width });
    if (docked.ok) {
      stripWindow.setBounds({ x: target.x, y, width, height: target.height }, false);
      const finalNative = nativeWindowDipRect(stripWindow) || stripWindow.getBounds();
      stripBounds = {
        x: Math.round(finalNative.x),
        y: Math.round(finalNative.y),
        width: Math.round(finalNative.width),
        height: Math.round(finalNative.height),
      };
      return;
    }
  }
  const metrics = taskbarMetrics();
  const display = screen.getPrimaryDisplay();
  const bounds = display.bounds;
  const x = bounds.x + bounds.width - width - 180;
  const y = (metrics?.shell?.top ?? bounds.y + bounds.height - 48) + 2;
  // metrics.shell is native/physical; convert roughly via primary scale when present.
  const scale = display.scaleFactor || 1;
  const shellTopDip = metrics?.shell?.top != null ? metrics.shell.top / scale : bounds.y + bounds.height - 48;
  const yDip = Math.round(shellTopDip + 2);
  stripWindow.setPosition(x, yDip, false);
  stripBounds = { x, y: yDip, width, height };
}

function layoutPopup() {
  if (!popupWindow || popupWindow.isDestroyed() || !stripBounds) return;
  if (isWin && popupWindow.isVisible() && screenshotOverlayActive()) return;
  const width = 440;
  const height =
    popupContentHeight ??
    Math.min(
      520,
      80 + latestSnapshot.providers.reduce((n, p) => n + 28 + p.rows.length * 28, 0)
    );
  const x = Math.round(stripBounds.x + stripBounds.width - width);
  const y = Math.round(stripBounds.y - 14 - height);
  popupWindow.setBounds({ x, y, width, height }, false);
}

function parkPreview() {
  if (!previewWindow || previewWindow.isDestroyed()) return;
  previewWindow.setBounds({ x: -32000, y: -32000, width: 200, height: stripHeight() }, false);
  if (previewWindow.isVisible()) previewWindow.hide();
  snapStage = null;
  previewWindow.webContents.send("preview:stage", { stage: null, theme: themeScheme });
}

function showPreviewAtDock(stage) {
  if (!previewWindow || previewWindow.isDestroyed() || !stripWindow) return;
  const docked = computeDockRect(stripWindow, { height: stripHeight() });
  if (!docked.ok) {
    parkPreview();
    return;
  }
  snapStage = stage;
  previewWindow.setBounds(
    { x: docked.x, y: docked.y, width: docked.width, height: docked.height },
    false
  );
  previewWindow.webContents.send("preview:stage", { stage, theme: themeScheme });
  if (!previewWindow.isVisible()) previewWindow.showInactive();
  if (isWin) promoteFloating(previewWindow);
}

function pushSnapshot() {
  const payload = latestSnapshot;
  if (stripWindow && !stripWindow.isDestroyed()) {
    stripWindow.webContents.send("quota:update", payload);
  }
  if (popupWindow && !popupWindow.isDestroyed()) {
    popupWindow.webContents.send("quota:update", payload);
  }
  if (stripMode === "docked") layoutStrip();
  else if (stripWindow && !stripWindow.isDestroyed()) {
    // keep free/dragging position; only refresh width
    const b = stripWindow.getBounds();
    const width = stripWidth();
    if (b.width !== width) {
      stripWindow.setBounds({ x: b.x, y: b.y, width, height: b.height }, false);
      stripBounds = { x: b.x, y: b.y, width, height: b.height };
    }
  }
  if (popupOpen) layoutPopup();
}

function pushPresentation() {
  const mode = stripMode === "dragging" ? "free" : stripMode;
  const payload = { mode, theme: themeScheme, dragging: stripMode === "dragging" };
  if (stripWindow && !stripWindow.isDestroyed()) {
    stripWindow.webContents.send("strip:presentation", payload);
  }
}

function refreshTheme() {
  if (!isWin) {
    themeScheme = "dark";
    return;
  }
  const theme = readTaskbarTheme();
  if (theme.scheme !== themeScheme) {
    themeScheme = theme.scheme;
    pushPresentation();
    if (previewWindow && !previewWindow.isDestroyed() && snapStage) {
      previewWindow.webContents.send("preview:stage", { stage: snapStage, theme: themeScheme });
    }
  }
}

// desktopCapturer.getSources took about 320-380ms per call on the taskbar PC,
// and openPopup waited for it before show(), so the popup appeared late.
// A GDI BitBlt of just the popup rect takes about 15-20ms and matched the
// desktopCapturer image, so Windows captures that way and shows right after the click.
let gdi = null;
function gdiApi() {
  if (gdi) return gdi;
  const user32 = koffi.load("user32.dll");
  const gdi32 = koffi.load("gdi32.dll");
  gdi = {
    GetDC: user32.func("GetDC", "uintptr", ["uintptr"]),
    ReleaseDC: user32.func("ReleaseDC", "int", ["uintptr", "uintptr"]),
    CreateCompatibleDC: gdi32.func("CreateCompatibleDC", "uintptr", ["uintptr"]),
    CreateCompatibleBitmap: gdi32.func("CreateCompatibleBitmap", "uintptr", ["uintptr", "int", "int"]),
    SelectObject: gdi32.func("SelectObject", "uintptr", ["uintptr", "uintptr"]),
    BitBlt: gdi32.func("BitBlt", "bool", ["uintptr", "int", "int", "int", "int", "uintptr", "int", "int", "uint"]),
    GetDIBits: gdi32.func("GetDIBits", "int", ["uintptr", "uintptr", "uint", "uint", "void *", "void *", "uint"]),
    DeleteObject: gdi32.func("DeleteObject", "bool", ["uintptr"]),
    DeleteDC: gdi32.func("DeleteDC", "bool", ["uintptr"]),
  };
  return gdi;
}

function captureBehindPopupGdi(bounds) {
  const api = gdiApi();
  const px = screen.dipToScreenRect(null, bounds);
  const w = Math.max(1, px.width);
  const h = Math.max(1, px.height);
  const sdc = api.GetDC(0);
  if (!sdc) return null;
  const mdc = api.CreateCompatibleDC(sdc);
  const bmp = api.CreateCompatibleBitmap(sdc, w, h);
  const old = api.SelectObject(mdc, bmp);
  const SRCCOPY = 0x00cc0020;
  const CAPTUREBLT = 0x40000000;
  const ok = api.BitBlt(mdc, 0, 0, w, h, sdc, px.x, px.y, SRCCOPY | CAPTUREBLT);
  api.SelectObject(mdc, old);
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(w, 4);
  header.writeInt32LE(-h, 8); // top-down
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const bits = Buffer.alloc(w * h * 4);
  const lines = ok ? api.GetDIBits(mdc, bmp, 0, h, bits, header, 0) : 0;
  api.DeleteObject(bmp);
  api.DeleteDC(mdc);
  api.ReleaseDC(0, sdc);
  if (!lines) return null;
  for (let i = 3; i < bits.length; i += 4) bits[i] = 255;
  const image = nativeImage.createFromBitmap(bits, { width: w, height: h });
  return image.isEmpty() ? null : image.toDataURL();
}

async function captureBehindPopup() {
  if (!popupWindow || popupWindow.isDestroyed()) return null;
  const bounds = popupWindow.getBounds();
  if (isWin) {
    try {
      const fast = captureBehindPopupGdi(bounds);
      if (fast) return fast;
    } catch {
      // fall through to desktopCapturer
    }
  }
  const display = screen.getDisplayMatching(bounds);
  const scale = display.scaleFactor || 1;
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: {
      width: Math.max(1, Math.round(display.size.width * scale)),
      height: Math.max(1, Math.round(display.size.height * scale)),
    },
  });
  const source =
    sources.find((item) => String(item.display_id) === String(display.id)) || sources[0];
  if (!source || source.thumbnail.isEmpty()) return null;
  const image = source.thumbnail;
  const size = image.getSize();
  const x = Math.round((bounds.x - display.bounds.x) * scale);
  const y = Math.round((bounds.y - display.bounds.y) * scale);
  const width = Math.round(bounds.width * scale);
  const height = Math.round(bounds.height * scale);
  const crop = {
    x: Math.max(0, Math.min(size.width - 1, x)),
    y: Math.max(0, Math.min(size.height - 1, y)),
    width: Math.max(1, Math.min(width, size.width - Math.max(0, x))),
    height: Math.max(1, Math.min(height, size.height - Math.max(0, y))),
  };
  return image.crop(crop).toDataURL();
}
async function openPopup() {
  if (!popupWindow || popupWindow.isDestroyed()) return;
  if (stripMode === "dragging") return;
  popupOpen = true;
  layoutPopup();
  let backdrop = null;
  try {
    backdrop = await captureBehindPopup();
  } catch {
    backdrop = null;
  }
  if (!popupOpen || !popupWindow || popupWindow.isDestroyed()) return;
  if (backdrop) popupWindow.webContents.send("popup:backdrop", backdrop);
  popupWindow.webContents.send("popup:state", { open: true });
  popupWindow.show();
  if (stripWindow && !stripWindow.isDestroyed()) {
    stripWindow.webContents.send("strip:active", { active: true });
  }
}

function closePopup() {
  popupOpen = false;
  if (popupWindow && !popupWindow.isDestroyed()) {
    popupWindow.webContents.send("popup:state", { open: false });
    setTimeout(() => {
      if (!popupOpen && popupWindow && !popupWindow.isDestroyed()) popupWindow.hide();
    }, 220);
  }
  if (stripWindow && !stripWindow.isDestroyed()) {
    stripWindow.webContents.send("strip:active", { active: false });
  }
}

function togglePopup() {
  if (popupOpen) closePopup();
  else openPopup();
}

function beginDrag(offset) {
  if (!stripWindow || stripWindow.isDestroyed()) return;
  if (stripMode === "dragging") return;
  closePopup();
  const bounds = stripWindow.getBounds();
  // Electron screen points are DIP; native GetCursorPos is physical and breaks at scale≠1.
  const cursor = screen.getCursorScreenPoint();
  dragState = {
    grabOffsetX: cursor.x - bounds.x,
    grabOffsetY: cursor.y - bounds.y,
  };
  stripMode = "dragging";
  stripBounds = { ...bounds };
  if (isWin) promoteFloating(stripWindow);
  pushPresentation();
  showPreviewAtDock("preview");
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = setInterval(tickDrag, 16);
}

function tickDrag() {
  if (!stripWindow || stripWindow.isDestroyed() || !dragState) {
    endDrag();
    return;
  }
  if (!isLeftButtonDown()) {
    endDrag();
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  if (!cursor) return;
  const width = stripWidth();
  const height = stripHeight();
  const x = Math.round(cursor.x - dragState.grabOffsetX);
  const y = Math.round(cursor.y - dragState.grabOffsetY);
  stripWindow.setBounds({ x, y, width, height }, false);
  stripBounds = { x, y, width, height };

  const docked = computeDockRect(stripWindow, { height });
  const taskbar = docked.ok ? docked.taskbar : null;
  const dockRect = docked.ok
    ? { x: docked.x, y: docked.y, width: docked.width, height: docked.height }
    : null;
  const stage = resolveSnapStage(stripBounds, taskbar, dockRect);
  if (stage) showPreviewAtDock(stage);
  else parkPreview();
}

function endDrag() {
  if (dragTimer) {
    clearInterval(dragTimer);
    dragTimer = null;
  }
  const bounds =
    stripWindow && !stripWindow.isDestroyed()
      ? stripWindow.getBounds()
      : stripBounds;
  dragState = null;

  const docked =
    stripWindow && !stripWindow.isDestroyed()
      ? computeDockRect(stripWindow, { height: bounds?.height || stripHeight() })
      : { ok: false };
  const taskbar = docked.ok ? docked.taskbar : null;
  const dockRect = docked.ok
    ? { x: docked.x, y: docked.y, width: docked.width, height: docked.height }
    : null;
  const stage = bounds ? resolveSnapStage(bounds, taskbar, dockRect) : null;
  parkPreview();

  if (stage === "confirm") {
    stripMode = "docked";
    layoutStrip();
  } else {
    stripMode = "free";
    if (bounds) {
      stripBounds = { ...bounds };
      if (stripWindow && !stripWindow.isDestroyed()) {
        stripWindow.setBounds(stripBounds, false);
        if (isWin) promoteFloating(stripWindow);
      }
    }
  }
  pushPresentation();
  if (popupOpen) layoutPopup();
}

ipcMain.handle("quota:get", () => latestSnapshot);
ipcMain.handle("strip:getPresentation", () => ({
  mode: stripMode === "dragging" ? "free" : stripMode,
  theme: themeScheme,
  dragging: stripMode === "dragging",
}));
ipcMain.on("strip:click", () => {
  if (stripMode === "dragging") return;
  if (isWin && (captureSuppressed || screenshotOverlayActive())) return;
  togglePopup();
});
ipcMain.on("popup:close", () => closePopup());
ipcMain.on("strip:dragStart", (_e, offset) => beginDrag(offset || {}));
ipcMain.on("strip:size", (_e, size) => {
  const w = Math.round(Number(size?.width));
  if (!Number.isFinite(w) || w < 80) return;
  if (w === stripContentWidth) return;
  stripContentWidth = w;
  if (stripMode === "docked") layoutStrip();
  else pushSnapshot();
  if (popupOpen) layoutPopup();
});
ipcMain.on("popup:size", (_e, size) => {
  const h = Math.round(Number(size?.height));
  if (!Number.isFinite(h) || h < 40) return;
  if (h === popupContentHeight) return;
  popupContentHeight = h;
  if (popupOpen) layoutPopup();
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (stripWindow && !stripWindow.isDestroyed()) {
      stripWindow.showInactive();
      if (stripMode === "docked") layoutStrip();
    }
  });

  app.whenReady().then(() => {
    const cacheDir = process.env.T3_QUOTA_CACHE_DIR || defaultCacheDir();
    latestSnapshot = loadQuotaFromDir(cacheDir);
    refreshTheme();
    createStrip();
    createPopup();
    createPreview();
    stopWatch = watchQuotaDir(cacheDir, (snap) => {
      latestSnapshot = snap;
      pushSnapshot();
    });
    if (isWin) {
      dockTimer = setInterval(() => {
        if (!stripWindow || stripWindow.isDestroyed()) return;
        if (captureSuppressed) return;
        if (stripMode === "docked") {
          layoutStrip();
          reassertTopmost(stripWindow);
        } else {
          reassertTopmost(stripWindow);
        }
        if (popupOpen) {
          layoutPopup();
          reassertTopmost(popupWindow);
        }
        if (stripMode === "dragging" && previewWindow && !previewWindow.isDestroyed() && snapStage) {
          promoteFloating(previewWindow);
        }
      }, 250);
      themeTimer = setInterval(refreshTheme, 2000);
      captureTimer = setInterval(syncCaptureSuppression, 120);
    }
  });

  app.on("window-all-closed", (e) => {
    e.preventDefault();
  });

  app.on("before-quit", () => {
    if (dockTimer) clearInterval(dockTimer);
    if (themeTimer) clearInterval(themeTimer);
    if (captureTimer) clearInterval(captureTimer);
    if (dragTimer) clearInterval(dragTimer);
    if (stopWatch) stopWatch();
  });
}
