import test from "node:test";
import assert from "node:assert/strict";
import { carouselSlots } from "../src/carousel-slots.js";
const projects = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}` }));
test("one to four projects share a navigable five-slot ring with empty sleeves", () => {
  for (let count = 1; count < 5; count++) {
    const centres = [];
    for (let cursor = -5; cursor < 10; cursor++) {
      const slots = carouselSlots(projects.slice(0, count), cursor);
      const visible = slots.filter((slot) => Math.abs(slot.offset) <= 2);
      assert.equal(visible.length, 5);
      const real = visible.filter((slot) => slot.project);
      assert.equal(real.length, count);
      assert.equal(new Set(real.map((slot) => slot.project.id)).size, count);
      assert.equal(visible.filter((slot) => slot.create).length, 1);
      const centre = slots.find((slot) => slot.offset === 0);
      const index = ((cursor % 5) + 5) % 5;
      assert.equal(centre.project?.id, projects.slice(0, count)[index]?.id);
      if (!centre.project) assert.equal(centre.create, true);
      if (cursor >= 0 && cursor < 5) centres.push(centre.project);
    }
    assert.equal(centres.filter(Boolean).length, count);
  }
});
test("five or more projects retain the continuous artwork loop and buffers", () => {
  for (const count of [5, 6, 8]) {
    const slots = carouselSlots(projects.slice(0, count), -2);
    assert.equal(slots.length, 7);
    assert.equal(new Set(slots.filter((slot) => Math.abs(slot.offset) <= 2).map((slot) => slot.project.id)).size, 5);
    assert.equal(slots.some((slot) => slot.create), false);
  }
});
test("an empty library has five sleeves and one central create action", () => {
  const slots = carouselSlots([]);
  assert.equal(slots.length, 5);
  assert.equal(slots.filter((slot) => slot.create).length, 1);
  assert.equal(slots.find((slot) => slot.create).offset, 0);
});
