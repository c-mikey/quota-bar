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
  readTaskbarTheme,
} from "../src/dock.mjs";
import { resolveSnapStage } from "../src/snap.mjs";
import { defaultCacheDir, loadQuotaFromDir } from "../src/quota/watch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] || path.join(process.cwd(), "capture-out");
fs.mkdirSync(outDir, { recursive: true });

const preload = path.join(__dirname, "..", "src", "preload.cjs");
let stripContentWidth = null;
let stripWindow;
let previewWindow;
let snap;
const theme = readTaskbarTheme();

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
  const psPath = path.join(outDir, "_cap.ps1");
  fs.writeFileSync(psPath, ps, "utf8");
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath], {
    stdio: "inherit",
  });
}

async function shotWin(win, name) {
  const img = await win.webContents.capturePage();
  const file = path.join(outDir, name);
  fs.writeFileSync(file, img.toPNG());
  return file;
}

function pushPresentation(mode) {
  stripWindow.webContents.send("strip:presentation", {
    mode,
    theme: theme.scheme,
    dragging: mode === "dragging",
  });
}

app.whenReady().then(async () => {
  snap = loadQuotaFromDir(process.env.T3_QUOTA_CACHE_DIR || defaultCacheDir());
  ipcMain.handle("quota:get", () => snap);
  ipcMain.handle("strip:getPresentation", () => ({
    mode: "docked",
    theme: theme.scheme,
    dragging: false,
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
    height: 48,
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
  pushPresentation("docked");
  stripWindow.showInactive();

  let docked = dockToTaskbar(stripWindow, { height: 48 });
  reassertTopmost(stripWindow);
  await new Promise((r) => setTimeout(r, 900));
  if (stripContentWidth) {
    stripWindow.setSize(stripContentWidth, 48, false);
    docked = dockToTaskbar(stripWindow, { height: 48 });
    await new Promise((r) => setTimeout(r, 300));
  }
  pushPresentation("docked");
  await new Promise((r) => setTimeout(r, 200));

  const dockBounds = stripWindow.getBounds();
  const taskbar = docked.taskbar || {
    x: dockBounds.x - 40,
    y: dockBounds.y - 4,
    width: dockBounds.width + 220,
    height: dockBounds.height + 12,
  };
  const region = {
    x: Math.max(0, taskbar.x + taskbar.width - 520),
    y: Math.max(0, taskbar.y - 8),
    width: 520,
    height: taskbar.height + 16,
  };
  screenCapture(path.join(outDir, "docked-taskbar.png"), region);
  const stripDocked = await shotWin(stripWindow, "strip-docked.png");

  // Free floating with plate
  const free = {
    x: Math.round(dockBounds.x - 80),
    y: Math.round(dockBounds.y - 120),
    width: dockBounds.width,
    height: dockBounds.height,
  };
  stripWindow.setBounds(free, false);
  promoteFloating(stripWindow);
  pushPresentation("free");
  await new Promise((r) => setTimeout(r, 400));
  const stripFree = await shotWin(stripWindow, "strip-free.png");
  screenCapture(path.join(outDir, "free-desktop.png"), {
    x: free.x - 20,
    y: free.y - 20,
    width: free.width + 40,
    height: free.height + 40,
  });

  // Preview confirm at dock
  const dockRect = computeDockRect(stripWindow, { height: 48 });
  previewWindow.setBounds(
    { x: dockRect.x, y: dockRect.y, width: dockRect.width, height: dockRect.height },
    false
  );
  previewWindow.webContents.send("preview:stage", { stage: "confirm", theme: theme.scheme });
  previewWindow.showInactive();
  promoteFloating(previewWindow);
  await new Promise((r) => setTimeout(r, 300));
  const previewShot = await shotWin(previewWindow, "preview-confirm.png");
  screenCapture(path.join(outDir, "preview-on-taskbar.png"), region);

  const stageNear = resolveSnapStage(free, dockRect.taskbar, {
    x: dockRect.x,
    y: dockRect.y,
    width: dockRect.width,
    height: dockRect.height,
  });
  const stageIntersect = resolveSnapStage(
    { x: dockRect.x, y: dockRect.y, width: dockRect.width, height: dockRect.height },
    dockRect.taskbar,
    { x: dockRect.x, y: dockRect.y, width: dockRect.width, height: dockRect.height }
  );

  fs.writeFileSync(
    path.join(outDir, "meta.json"),
    JSON.stringify(
      {
        theme,
        docked,
        dockBounds,
        free,
        stripContentWidth,
        stageNear,
        stageIntersect,
        providers: snap.providers.map((p) => p.name),
        files: {
          stripDocked,
          stripFree,
          previewShot,
          dockedTaskbar: path.join(outDir, "docked-taskbar.png"),
          freeDesktop: path.join(outDir, "free-desktop.png"),
          previewOnTaskbar: path.join(outDir, "preview-on-taskbar.png"),
        },
      },
      null,
      2
    )
  );
  console.log(JSON.stringify({ ok: true, outDir, theme, docked: !!docked.ok, stageNear, stageIntersect }));
  app.quit();
});
