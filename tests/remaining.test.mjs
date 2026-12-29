import test from "node:test";
import assert from "node:assert/strict";
import { remainingPercent } from "../src/quota/remaining.mjs";

test("remainingPercent rounds 100 - usedPercent", () => {
  assert.equal(remainingPercent(0), 100);
  assert.equal(remainingPercent(100), 0);
  assert.equal(remainingPercent(31.3928484916687), 69);
  assert.equal(remainingPercent(10), 90);
  assert.equal(remainingPercent(3.2), 97);
});

test("remainingPercent rejects non-finite", () => {
  assert.equal(remainingPercent(NaN), null);
  assert.equal(remainingPercent(Infinity), null);
  assert.equal(remainingPercent(undefined), null);
});
