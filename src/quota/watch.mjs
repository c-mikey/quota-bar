import fs from "node:fs";
import path from "node:path";
import { buildQuotaSnapshot } from "./parse.mjs";

export function defaultCacheDir() {
  const home = process.env.USERPROFILE || process.env.HOME || "";
  return path.join(home, ".t3", "caches");
}

function readJsonSafe(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function loadQuotaFromDir(cacheDir = defaultCacheDir(), now = Date.now()) {
  if (!cacheDir || !fs.existsSync(cacheDir)) {
    return buildQuotaSnapshot([], now);
  }
  const names = fs
    .readdirSync(cacheDir)
    .filter((name) => name.toLowerCase().endsWith(".json"))
    .sort();
  const entries = [];
  for (const fileName of names) {
    const entry = readJsonSafe(path.join(cacheDir, fileName));
    if (entry && typeof entry === "object") entries.push({ fileName, entry });
  }
  return buildQuotaSnapshot(entries, now);
}

export function watchQuotaDir(cacheDir, onChange, { intervalMs = 2000 } = {}) {
  let stopped = false;
  let lastKey = "";
  const tick = () => {
    if (stopped) return;
    const snap = loadQuotaFromDir(cacheDir);
    const key = JSON.stringify(snap.providers);
    if (key !== lastKey) {
      lastKey = key;
      onChange(snap);
    }
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  let watcher = null;
  try {
    if (fs.existsSync(cacheDir)) {
      watcher = fs.watch(cacheDir, { persistent: true }, () => tick());
    }
  } catch {
    watcher = null;
  }
  return () => {
    stopped = true;
    clearInterval(timer);
    try {
      watcher?.close?.();
    } catch {
      /* ignore */
    }
  };
}
