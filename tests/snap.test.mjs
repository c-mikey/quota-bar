import test from "node:test";
import assert from "node:assert/strict";
import {
  rectsIntersect,
  edgeDistance,
  getSnapStage,
  resolveSnapStage,
  SNAP_CONFIRM_DIP,
  dockContentHeight,
  shiftLeftOfOccupants,
} from "../src/snap.mjs";

test("rectsIntersect detects overlap and gap", () => {
  assert.equal(rectsIntersect({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }), true);
  assert.equal(rectsIntersect({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 }), false);
});

test("edgeDistance is 0 on overlap and reports gap otherwise", () => {
  assert.equal(edgeDistance({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }), 0);
  assert.equal(edgeDistance({ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 0, width: 10, height: 10 }), 10);
  assert.equal(edgeDistance({ x: 0, y: 0, width: 10, height: 10 }, { x: 0, y: 25, width: 10, height: 10 }), 15);
});

test("getSnapStage matches soda thresholds", () => {
  assert.equal(getSnapStage(0), "confirm");
  assert.equal(getSnapStage(SNAP_CONFIRM_DIP - 0.1), "confirm");
  assert.equal(getSnapStage(SNAP_CONFIRM_DIP), "preview");
  assert.equal(getSnapStage(100), "preview");
});

test("resolveSnapStage: taskbar intersect forces confirm", () => {
  const win = { x: 100, y: 1000, width: 200, height: 48 };
  const taskbar = { x: 0, y: 1020, width: 1920, height: 48 };
  const dock = { x: 1400, y: 1024, width: 200, height: 44 };
  assert.equal(resolveSnapStage(win, taskbar, dock), "confirm");
});

test("resolveSnapStage: near dock confirms, far still previews while dragging threshold", () => {
  const dock = { x: 1400, y: 1024, width: 200, height: 44 };
  const near = { x: 1405, y: 900, width: 200, height: 48 };
  // vertical gap to dock: 1024 - (900+48) = 76 > 10 -> preview
  assert.equal(resolveSnapStage(near, null, dock), "preview");
  const close = { x: 1400, y: 1016, width: 200, height: 48 };
  // overlap-ish vertically / gap < 10
  assert.equal(resolveSnapStage(close, null, dock), "confirm");
  assert.equal(resolveSnapStage(close, null, null), null);
});

test("dockContentHeight leaves top/bottom pad", () => {
  assert.equal(dockContentHeight(40), 32); // pad max(3,4)=4 → 40-8=32
  assert.equal(dockContentHeight(48), 38); // pad max(3,5)=5 → 48-10=38
  assert.equal(dockContentHeight(60), 48); // pad 6 → 60-12=48
});

test("shiftLeftOfOccupants moves left of overlapping widget", () => {
  const dock = { x: 1400, y: 1036, width: 350, height: 38 };
  const soda = { x: 1138, y: 1036, width: 388, height: 64 };
  // no overlap → unchanged
  assert.equal(shiftLeftOfOccupants(dock, [{ x: 1800, y: 1036, width: 50, height: 40 }]).x, 1400);
  const overlapping = { x: 1200, y: 1036, width: 350, height: 38 }; // overlaps soda
  const shifted = shiftLeftOfOccupants(overlapping, [soda], 8);
  assert.equal(shifted.x, 1138 - 8 - 350);
  assert.equal(shifted.y, 1036);
});
