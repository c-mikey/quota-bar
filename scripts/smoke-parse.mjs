import path from "node:path";
import os from "node:os";
import { loadQuotaFromDir } from "../src/quota/watch.mjs";

const dir = process.env.T3_QUOTA_CACHE_DIR || path.join(os.homedir(), ".t3", "caches");
const snap = loadQuotaFromDir(dir);
console.log(JSON.stringify({ cacheDir: dir, count: snap.providers.length, providers: snap.providers.map((p) => ({
  name: p.name,
  week: p.weekRemaining,
  five: p.fiveRemaining,
  rows: p.rows.map((r) => ({ label: r.label, remaining: r.remaining, bucket: r.bucket })),
})) }, null, 2));
