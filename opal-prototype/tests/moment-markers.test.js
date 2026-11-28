import test from "node:test";
import assert from "node:assert/strict";
import { groupMomentMarkers } from "../src/player/moment-markers.js";

test("crowded waveform moments group by rendered proximity without dropping any", () => {
  const moments = [
    { id: "later", timeMs: 12000 },
    { id: "first", timeMs: 10000 },
    { id: "far", timeMs: 80000 },
    { id: "invalid", timeMs: 120000 },
  ];
  const groups = groupMomentMarkers(moments, 100000, 300, 14);
  assert.deepEqual(groups.map((group) => group.moments.map((moment) => moment.id)), [["first", "later"], ["far"]]);
  assert.equal(groups[0].timeMs, 11000);
});

test("waveform moment groups adapt to available width", () => {
  const moments = [{ id: "a", timeMs: 10000 }, { id: "b", timeMs: 13000 }];
  assert.equal(groupMomentMarkers(moments, 100000, 300).length, 1);
  assert.equal(groupMomentMarkers(moments, 100000, 1200).length, 2);
});

test("invalid duration and out-of-range moment times do not create markers", () => {
  assert.deepEqual(groupMomentMarkers([{ id: "a", timeMs: 10 }], 0, 200), []);
  assert.deepEqual(groupMomentMarkers([{ id: "a", timeMs: -1 }, { id: "b", timeMs: 101 }], 100, 200), []);
});
