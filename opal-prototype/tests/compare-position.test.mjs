import test from "node:test";
import assert from "node:assert/strict";
import { createComparePosition, installCompareKeys } from "../src/alpha-six/compare-position.js";

test("frame updates notify only timeline subscribers, preserve exact positions, and unsubscribe cleanly", () => {
  const position = createComparePosition(500);
  const times = [], waves = [];
  const stopTime = position.subscribe(() => times.push(position.getSnapshot()));
  const stopWave = position.subscribe(() => waves.push(position.getSnapshot()));
  for (const ms of [501, 501, 517, 534, 1000, 250]) position.set(ms);
  assert.deepEqual(times, [501, 517, 534, 1000, 250]);
  assert.deepEqual(waves, times);
  stopTime(); stopWave(); position.set(300);
  assert.equal(position.getSnapshot(), 300);
  assert.equal(times.length, 5);
});

test("Compare installs one keyboard listener while handlers and loop boundaries stay current", () => {
  let listener, installs = 0, removals = 0, actions = [];
  const target = { addEventListener(name, fn) { installs++; listener = fn; }, removeEventListener(name, fn) { assert.strictEqual(fn, listener); removals++; } };
  const handlers = label => ({ selectSide: value => actions.push([label, value]), toggle: () => actions.push([label, "toggle"]), start: 0, end: 1000, setLoop: change => actions.push([label, change(false)]) });
  let current = handlers("before");
  const cleanup = installCompareKeys(target, () => current);
  const key = (key, props = {}) => listener({ key, target: { closest: () => false }, preventDefault() { actions.push("prevented"); }, ...props });
  key("a");
  current = handlers("after");
  key("b"); key("ArrowLeft"); key("ArrowRight"); key(" "); key("l");
  assert.deepEqual(actions.filter(Array.isArray), [["before", 0], ["after", 1], ["after", 0], ["after", 1], ["after", "toggle"], ["after", true]]);
  assert.equal(installs, 1);
  actions = [];
  for (const selector of ["input", "textarea", "select", "[contenteditable]"]) {
    key("a", { target: { closest: value => value.includes(selector) } });
    key("ArrowLeft", { target: { closest: value => value.includes(selector) } });
    key("ArrowRight", { target: { closest: value => value.includes(selector) } });
  }
  key(" ", { target: { closest: value => value === "button" } });
  key("a", { ctrlKey: true }); key("b", { metaKey: true }); key("l", { altKey: true });
  key("ArrowLeft", { ctrlKey: true }); key("ArrowRight", { metaKey: true }); key("ArrowLeft", { altKey: true });
  current = { ...current, start: null }; key("l");
  assert.deepEqual(actions, []);
  cleanup(); assert.equal(removals, 1);
});
