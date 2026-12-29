import { remainingPercent } from "./remaining.mjs";

/** Mirror of native-quota-boundary usableQuotaEntry, for standalone taskbar use. */
export function usableQuotaEntry(entry, now = Date.now()) {
  if (
    !entry ||
    entry.enabled === false ||
    entry.installed === false ||
    entry.isAvailable === false ||
    entry.status === "disabled" ||
    entry.availability === "unavailable" ||
    entry.snapshot?.availability === "unavailable" ||
    entry.auth?.status === "unauthenticated" ||
    entry.snapshot?.auth?.status === "unauthenticated"
  ) {
    return null;
  }
  const limits = entry.usageLimits ?? entry.snapshot?.usageLimits;
  if (!limits || limits.unavailable || !Array.isArray(limits.windows)) return null;
  const windows = limits.windows.filter((window) => {
    if (!window || !Number.isFinite(window.usedPercent) || window.id === "custom_api") return false;
    if (window.resetsAt) {
      const reset = Date.parse(window.resetsAt);
      if (!Number.isFinite(reset) || reset <= now) return false;
    }
    return true;
  });
  return windows.length ? { ...entry, usageLimits: { ...limits, windows } } : null;
}

function classifyWindow(window) {
  const kind = String(window.kind || "").toLowerCase();
  const id = String(window.id || "").toLowerCase();
  const label = String(window.label || "");
  const mins = window.windowDurationMins;
  const isWeekly =
    kind === "weekly" ||
    id.includes("weekly") ||
    /week|weekly|7\s*d|周/i.test(label) ||
    mins === 10080;
  const isSession =
    kind === "session" ||
    id.includes("5h") ||
    id.includes("session") ||
    /5\s*h|session|5\s*小时|五小时/i.test(label) ||
    mins === 300;
  if (isWeekly) return "week";
  if (isSession) return "five";
  if (Number.isFinite(mins) && mins >= 1440) return "week";
  if (Number.isFinite(mins) && mins <= 720) return "five";
  return "week";
}

function windowLabel(window, bucket) {
  const raw = String(window.label || "").trim();
  const id = String(window.id || "").toLowerCase();
  let prefix = "";
  if (id.includes("gemini")) prefix = "Gemini";
  else if (id.includes("3p") || /claude|gpt/.test(id)) prefix = "Claude/GPT";

  if (!raw) {
    const short = bucket === "five" ? "5H" : "7D";
    return prefix ? prefix + " · " + short : short;
  }

  let text = raw
    .replace(/Claude and GPT/gi, "Claude/GPT")
    .replace(/Gemini Models/gi, "Gemini")
    .replace(/\bWeekly\b/gi, "7D")
    .replace(/\bSession\b/gi, "5H")
    .replace(/\b5-hour\b/gi, "5H")
    .replace(/\b5 hour\b/gi, "5H");
  text = text.replace(/\s+/g, " ").trim();

  if (/^(5H|7D)$/i.test(text)) {
    const short = text.toUpperCase();
    if (prefix) return prefix + " · " + short;
    return short;
  }

  if (/5H|7D/i.test(text) && !text.includes("·")) {
    text = text.replace(/\s*(5H|7D)/i, " · $1");
  }
  if (!/7D|5H/i.test(text)) {
    text = text + (bucket === "five" ? " · 5H" : " · 7D");
  }
  return text.trim();
}

/** Build display model for one provider cache file. No example placeholders. */
export function buildProviderView(entry, fileName, now = Date.now()) {
  const safe = usableQuotaEntry(entry, now);
  if (!safe) return null;
  const name =
    String(safe.displayName || safe.instanceId || safe.driver || fileName.replace(/\.json$/i, "")).trim() ||
    fileName;
  const rows = [];
  let weekRemaining = null;
  let fiveRemaining = null;
  for (const window of safe.usageLimits.windows) {
    const remaining = remainingPercent(window.usedPercent);
    if (remaining == null) continue;
    const bucket = classifyWindow(window);
    rows.push({
      id: String(window.id || bucket + "-" + rows.length),
      bucket,
      label: windowLabel(window, bucket),
      remaining,
      usedPercent: window.usedPercent,
      resetsAt: window.resetsAt ?? null,
      windowDurationMins: Number.isFinite(window.windowDurationMins) ? window.windowDurationMins : null,
    });
    if (bucket === "week") {
      weekRemaining = weekRemaining == null ? remaining : Math.min(weekRemaining, remaining);
    } else if (bucket === "five") {
      fiveRemaining = fiveRemaining == null ? remaining : Math.min(fiveRemaining, remaining);
    }
  }
  if (!rows.length) return null;
  return {
    id: String(safe.instanceId || safe.driver || fileName),
    name,
    fileName,
    weekRemaining,
    fiveRemaining,
    rows,
  };
}

export function buildQuotaSnapshot(entries, now = Date.now()) {
  const providers = [];
  for (const { fileName, entry } of entries) {
    const view = buildProviderView(entry, fileName, now);
    if (view) providers.push(view);
  }
  const rank = (p) => {
    const n = p.name.toLowerCase();
    const id = p.id.toLowerCase();
    if (id.startsWith("antigravity") || n.includes("antigravity")) return 0;
    if (id.includes("codex") || n.includes("codex")) return 1;
    if (id.includes("claude") || n.includes("claude")) return 2;
    return 10;
  };
  providers.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en"));
  return { now, providers };
}
