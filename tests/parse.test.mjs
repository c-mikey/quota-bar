import test from "node:test";
import assert from "node:assert/strict";
import { usableQuotaEntry, buildProviderView, buildQuotaSnapshot } from "../src/quota/parse.mjs";

const now = Date.parse("2026-12-28T05:00:00.000Z");

test("usableQuotaEntry drops disabled / unauthenticated / expired windows", () => {
  assert.equal(usableQuotaEntry({ enabled: false, usageLimits: { windows: [{ id: "a", usedPercent: 1, resetsAt: "2027-01-01T00:00:00.000Z" }] } }, now), null);
  assert.equal(
    usableQuotaEntry(
      {
        enabled: true,
        installed: true,
        auth: { status: "unauthenticated" },
        usageLimits: { windows: [{ id: "a", usedPercent: 1, resetsAt: "2027-01-01T00:00:00.000Z" }] },
      },
      now
    ),
    null
  );
  const expired = usableQuotaEntry(
    {
      enabled: true,
      installed: true,
      usageLimits: {
        windows: [{ id: "gemini-5h", kind: "session", usedPercent: 0, resetsAt: "2026-12-28T04:00:00.000Z", windowDurationMins: 300 }],
      },
    },
    now
  );
  assert.equal(expired, null);
});

test("buildProviderView maps remaining and dual rings", () => {
  const view = buildProviderView(
    {
      displayName: "Antigravity",
      enabled: true,
      installed: true,
      instanceId: "antigravity",
      usageLimits: {
        windows: [
          { id: "gemini-5h", kind: "session", label: "Session", usedPercent: 0, resetsAt: "2026-12-28T09:54:47.000Z", windowDurationMins: 300 },
          { id: "gemini-weekly", kind: "weekly", label: "Weekly", usedPercent: 31.3928484916687, resetsAt: "2026-12-29T12:47:48.000Z", windowDurationMins: 10080 },
          { id: "3p-5h", kind: "session", label: "Claude and GPT session", usedPercent: 0, windowDurationMins: 300 },
          { id: "3p-weekly", kind: "weekly", label: "Claude and GPT weekly", usedPercent: 0, windowDurationMins: 10080 },
        ],
      },
    },
    "antigravity.json",
    now
  );
  assert.ok(view);
  assert.equal(view.name, "Antigravity");
  assert.equal(view.weekRemaining, 69);
  assert.equal(view.fiveRemaining, 100);
  assert.equal(view.rows.length, 4);
  assert.ok(view.rows.every((r) => Number.isInteger(r.remaining)));
  assert.equal(view.rows[0].label, "Gemini · 5H");
  assert.equal(view.rows[1].label, "Gemini · 7D");
  assert.ok(view.rows.some((r) => r.label === "Claude/GPT · 5H"));
  assert.ok(!JSON.stringify(view).includes("示例"));
});

test("buildQuotaSnapshot skips providers without quota windows", () => {
  const snap = buildQuotaSnapshot(
    [
      {
        fileName: "githubCopilot.json",
        entry: { displayName: "GitHub Copilot", enabled: false, installed: false, status: "disabled" },
      },
      {
        fileName: "codex.json",
        entry: {
          displayName: "Codex",
          enabled: true,
          installed: true,
          instanceId: "codex",
          usageLimits: {
            windows: [{ id: "primary", kind: "weekly", label: "Weekly", usedPercent: 10, resetsAt: "2027-01-04T01:18:16.000Z", windowDurationMins: 10080 }],
          },
        },
      },
    ],
    now
  );
  assert.equal(snap.providers.length, 1);
  assert.equal(snap.providers[0].name, "Codex");
  assert.equal(snap.providers[0].weekRemaining, 90);
  assert.equal(snap.providers[0].fiveRemaining, null);
});
