import { app, BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dockToTaskbar, reassertTopmost } from "../src/dock.mjs";
import { defaultCacheDir, loadQuotaFromDir } from "../src/quota/watch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] || path.join(process.cwd(), "capture-out");
fs.mkdirSync(outDir, { recursive: true });

const preload = path.join(__dirname, "..", "src", "preload.cjs");
let stripContentWidth = null;
let popupContentHeight = null;
let stripWindow;
let popupWindow;
let snap;

async function shot(win, name) {
  const img = await win.webContents.capturePage();
  const file = path.join(outDir, name);
  fs.writeFileSync(file, img.toPNG());
  return file;
}

app.whenReady().then(async () => {
  snap = loadQuotaFromDir(process.env.T3_QUOTA_CACHE_DIR || defaultCacheDir());
  ipcMain.handle("quota:get", () => snap);
  ipcMain.on("strip:size", (_e, size) => {
    const w = Math.round(Number(size?.width));
    if (Number.isFinite(w) && w >= 80) stripContentWidth = w;
  });
  ipcMain.on("popup:size", (_e, size) => {
    const h = Math.round(Number(size?.height));
    if (Number.isFinite(h) && h >= 40) popupContentHeight = h;
  });

  stripWindow = new BrowserWindow({
    width: Math.max(160, 70 + snap.providers.length * 110),
    height: 48,
    frame: false,
    transparent: true,
    show: false,
    skipTaskbar: true,
    focusable: false,
    backgroundColor: "#00000000",
    webPreferences: { preload, contextIsolation: true, sandbox: true },
  });
  popupWindow = new BrowserWindow({
    width: 440,
    height: 420,
    frame: false,
    transparent: true,
    show: false,
    skipTaskbar: true,
    backgroundColor: "#00000000",
    webPreferences: { preload, contextIsolation: true, sandbox: true },
  });

  await stripWindow.loadFile(path.join(__dirname, "..", "src", "ui", "strip.html"));
  await popupWindow.loadFile(path.join(__dirname, "..", "src", "ui", "popup.html"));
  stripWindow.webContents.send("quota:update", snap);
  popupWindow.webContents.send("quota:update", snap);

  stripWindow.showInactive();
  let docked = { ok: false };
  if (process.platform === "win32") {
    try {
      docked = dockToTaskbar(stripWindow, { height: 48 });
      reassertTopmost(stripWindow);
    } catch (err) {
      docked = { ok: false, reason: String(err) };
    }
  }
  await new Promise((r) => setTimeout(r, 1000));
  if (stripContentWidth) {
    stripWindow.setSize(stripContentWidth, 48, false);
    if (process.platform === "win32") dockToTaskbar(stripWindow, { height: 48 });
    await new Promise((r) => setTimeout(r, 300));
  }
  const stripPath = await shot(stripWindow, "strip.png");

  const b = stripWindow.getBounds();
  const popupHeight = popupContentHeight ?? 420;
  popupWindow.setBounds({ x: b.x + b.width - 440, y: b.y - 14 - popupHeight, width: 440, height: popupHeight });
  popupWindow.webContents.send("popup:state", { open: true });
  popupWindow.show();
  await new Promise((r) => setTimeout(r, 800));
  const popupPath = await shot(popupWindow, "popup.png");

  fs.writeFileSync(
    path.join(outDir, "meta.json"),
    JSON.stringify(
      {
        stripBounds: stripWindow.getBounds(),
        popupBounds: popupWindow.getBounds(),
        docked,
        providers: snap.providers.map((p) => p.name),
        stripContentWidth,
        popupContentHeight,
      },
      null,
      2
    )
  );
  console.log(JSON.stringify({ stripPath, popupPath, outDir, docked }));
  app.quit();
});
