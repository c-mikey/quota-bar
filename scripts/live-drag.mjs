import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import {
  dockToTaskbar,
  computeDockRect,
  reassertTopmost,
  promoteFloating,
  getCursorPos,
  isLeftButtonDown,
  readTaskbarTheme,
} from "../src/dock.mjs";
import { resolveSnapStage } from "../src/snap.mjs";
import { defaultCacheDir, loadQuotaFromDir } from "../src/quota/watch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(process.cwd(), "capture-out");
fs.mkdirSync(outDir, { recursive: true });
const preload = path.join(__dirname, "..", "src", "preload.cjs");
const STRIP_HEIGHT = 48;
const theme = readTaskbarTheme();

function mouseMove(x, y) {
  execFileSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x}, ${y})`,
  ]);
}
function mouseDown() {
  execFileSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `Add-Type @"
using System;
using System.Runtime.InteropServices;
public class M {
  [DllImport("user32.dll")] public static extern void mouse_event(int f, int dx, int dy, int d, int e);
}
"@; [M]::mouse_event(0x0002, 0, 0, 0, 0)`,
  ]);
}
function mouseUp() {
  execFileSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `Add-Type @"
using System;
using System.Runtime.InteropServices;
public class M {
  [DllImport("user32.dll")] public static extern void mouse_event(int f, int dx, int dy, int d, int e);
}
"@; [M]::mouse_event(0x0004, 0, 0, 0, 0)`,
  ]);
}
function screenCapture(file, rect) {
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = New-Object System.Drawing.Rectangle ${rect.x}, ${rect.y}, ${rect.width}, ${rect.height}
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${file.replace(/'/g, "''")}')
$g.Dispose(); $bmp.Dispose()
`;
  const psPath = path.join(outDir, "_cap2.ps1");
  fs.writeFileSync(psPath, ps, "utf8");
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath]);
}

let stripWindow;
let previewWindow;
let stripContentWidth = null;
let stripMode = "docked";
let snapStage = null;
let dragState = null;
let dragTimer = null;
let stripBounds = null;
let snap;

function pushPresentation() {
  const mode = stripMode === "dragging" ? "free" : stripMode;
  stripWindow.webContents.send("strip:presentation", {
    mode,
    theme: theme.scheme,
    dragging: stripMode === "dragging",
  });
}
function parkPreview() {
  previewWindow.setBounds({ x: -32000, y: -32000, width: 200, height: 48 }, false);
  previewWindow.hide();
  snapStage = null;
  previewWindow.webContents.send("preview:stage", { stage: null, theme: theme.scheme });
}
function showPreview(stage) {
  const docked = computeDockRect(stripWindow, { height: STRIP_HEIGHT });
  if (!docked.ok) return parkPreview();
  snapStage = stage;
  previewWindow.setBounds(
    { x: docked.x, y: docked.y, width: docked.width, height: docked.height },
    false
  );
  previewWindow.webContents.send("preview:stage", { stage, theme: theme.scheme });
  if (!previewWindow.isVisible()) previewWindow.showInactive();
  promoteFloating(previewWindow);
}
function layoutDocked() {
  const width = stripContentWidth || 320;
  stripWindow.setSize(width, STRIP_HEIGHT, false);
  const docked = dockToTaskbar(stripWindow, { height: STRIP_HEIGHT });
  if (docked.ok) {
    stripWindow.setBounds(
      { x: docked.x, y: docked.y, width: docked.width, height: docked.height },
      false
    );
    stripBounds = { x: docked.x, y: docked.y, width: docked.width, height: docked.height };
  }
}
function beginDrag() {
  const bounds = stripWindow.getBounds();
  const cursor = getCursorPos();
  dragState = { grabOffsetX: cursor.x - bounds.x, grabOffsetY: cursor.y - bounds.y };
  stripMode = "dragging";
  stripBounds = { x: bounds.x, y: bounds.y, width: stripContentWidth || bounds.width, height: STRIP_HEIGHT };
  promoteFloating(stripWindow);
  pushPresentation();
  showPreview("preview");
}
function tickDrag() {
  if (!isLeftButtonDown()) {
    endDrag();
    return;
  }
  const cursor = getCursorPos();
  const width = stripContentWidth || stripBounds.width;
  const x = Math.round(cursor.x - dragState.grabOffsetX);
  const y = Math.round(cursor.y - dragState.grabOffsetY);
  stripWindow.setBounds({ x, y, width, height: STRIP_HEIGHT }, false);
  stripBounds = { x, y, width, height: STRIP_HEIGHT };
  const docked = computeDockRect(stripWindow, { height: STRIP_HEIGHT });
  const stage = resolveSnapStage(
    stripBounds,
    docked.ok ? docked.taskbar : null,
    docked.ok ? { x: docked.x, y: docked.y, width: docked.width, height: docked.height } : null
  );
  if (stage) showPreview(stage);
  else parkPreview();
}
function endDrag() {
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
  const docked = computeDockRect(stripWindow, { height: STRIP_HEIGHT });
  const stage = resolveSnapStage(
    stripBounds,
    docked.ok ? docked.taskbar : null,
    docked.ok ? { x: docked.x, y: docked.y, width: docked.width, height: docked.height } : null
  );
  parkPreview();
  if (stage === "confirm") {
    stripMode = "docked";
    layoutDocked();
  } else {
    stripMode = "free";
    promoteFloating(stripWindow);
  }
  pushPresentation();
}

app.whenReady().then(async () => {
  snap = loadQuotaFromDir(process.env.T3_QUOTA_CACHE_DIR || defaultCacheDir());
  ipcMain.handle("quota:get", () => snap);
  ipcMain.handle("strip:getPresentation", () => ({
    mode: stripMode === "dragging" ? "free" : stripMode,
    theme: theme.scheme,
    dragging: stripMode === "dragging",
  }));
  ipcMain.on("strip:size", (_e, size) => {
    const w = Math.round(Number(size?.width));
    if (Number.isFinite(w) && w >= 80) stripContentWidth = w;
  });
  ipcMain.on("strip:click", () => {});
  ipcMain.on("strip:dragStart", () => {});
  ipcMain.on("popup:close", () => {});
  ipcMain.on("popup:size", () => {});

  stripWindow = new BrowserWindow({
    width: 360,
    height: STRIP_HEIGHT,
    frame: false,
    transparent: true,
    show: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: { preload, contextIsolation: true, sandbox: true },
  });
  previewWindow = new BrowserWindow({
    width: 200,
    height: 48,
    x: -32000,
    y: -32000,
    frame: false,
    transparent: true,
    show: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: { preload, contextIsolation: true, sandbox: true },
  });
  previewWindow.setIgnoreMouseEvents(true);
  await stripWindow.loadFile(path.join(__dirname, "..", "src", "ui", "strip.html"));
  await previewWindow.loadFile(path.join(__dirname, "..", "src", "ui", "preview.html"));
  stripWindow.webContents.send("quota:update", snap);
  pushPresentation();
  stripWindow.showInactive();
  layoutDocked();
  reassertTopmost(stripWindow);
  await new Promise((r) => setTimeout(r, 1000));
  if (stripContentWidth) layoutDocked();
  await new Promise((r) => setTimeout(r, 300));

  const docked0 = computeDockRect(stripWindow, { height: STRIP_HEIGHT });
  const region = {
    x: Math.max(0, (docked0.taskbar?.x || 0) + (docked0.taskbar?.width || 1920) - 560),
    y: Math.max(0, (docked0.taskbar?.y || 1040) - 160),
    width: 560,
    height: 200,
  };
  screenCapture(path.join(outDir, "live-1-docked.png"), region);

  // Drag out far above taskbar (should stay free)
  const b = stripBounds;
  mouseMove(b.x + 8, b.y + 20);
  await new Promise((r) => setTimeout(r, 100));
  mouseDown();
  beginDrag();
  dragTimer = setInterval(tickDrag, 16);
  for (let i = 0; i < 12; i++) {
    mouseMove(b.x + 8 - 40, b.y + 20 - 30 * (i + 1));
    await new Promise((r) => setTimeout(r, 40));
  }
  screenCapture(path.join(outDir, "live-2-dragging.png"), region);
  mouseUp();
  await new Promise((r) => setTimeout(r, 200));
  const modeAfterFar = stripMode;
  screenCapture(path.join(outDir, "live-3-free.png"), region);

  // Drag back near dock (should confirm snap)
  const cur = stripWindow.getBounds();
  mouseMove(cur.x + 8, cur.y + 20);
  await new Promise((r) => setTimeout(r, 80));
  mouseDown();
  beginDrag();
  dragTimer = setInterval(tickDrag, 16);
  const target = computeDockRect(stripWindow, { height: STRIP_HEIGHT });
  for (let i = 0; i < 10; i++) {
    const t = (i + 1) / 10;
    const x = Math.round(cur.x + (target.x - cur.x) * t);
    const y = Math.round(cur.y + (target.y - cur.y) * t);
    mouseMove(x + 8, y + 20);
    await new Promise((r) => setTimeout(r, 40));
  }
  screenCapture(path.join(outDir, "live-4-confirm.png"), region);
  mouseUp();
  await new Promise((r) => setTimeout(r, 250));
  const modeAfterSnap = stripMode;
  screenCapture(path.join(outDir, "live-5-snapped.png"), region);

  fs.writeFileSync(
    path.join(outDir, "live-meta.json"),
    JSON.stringify({ theme, modeAfterFar, modeAfterSnap, stripBounds, docked0 }, null, 2)
  );
  console.log(JSON.stringify({ ok: true, modeAfterFar, modeAfterSnap }));
  app.quit();
});
