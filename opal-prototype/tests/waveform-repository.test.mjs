import test from "node:test";
import assert from "node:assert/strict";
import { createWaveformRepository, WAVEFORM_CACHE_KEY } from "../src/waveform-cache.js";
import { waveformSeed } from "../src/waveform.js";

const track = (id, durationMs = 1000) => ({ id, title: id, durationMs, format: "WAV" });
const entry = (value, bars = [18, 50, 96]) => ({ seed: waveformSeed(value), bars });
function fixture(initial = {}, maxEntries = 512) {
  const values = new Map([[WAVEFORM_CACHE_KEY, JSON.stringify(initial)]]);
  let reads = 0, writes = 0;
  const store = {
    getItem(key) { reads++; return values.get(key) ?? null; },
    setItem(key, value) { writes++; values.set(key, value); },
  };
  const tasks = new Set();
  const listeners = new Map();
  const events = {
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const repository = createWaveformRepository(store, {
    schedule(fn) { tasks.add(fn); return fn; }, cancel(fn) { tasks.delete(fn); },
    eventTarget: events, maxEntries,
  });
  return { repository, store, values, tasks, listeners, get reads() { return reads; }, get writes() { return writes; } };
}

test("the persisted waveform index is read once and a burst produces one bounded write", () => {
  const f = fixture();
  for (let i = 0; i < 100; i++) assert.equal(f.repository.read(track(`missing-${i}`)), null);
  assert.equal(f.reads, 1);
  for (let i = 0; i < 100; i++) f.repository.write(track(`new-${i}`), [18, 50, 96]);
  assert.equal(f.tasks.size, 1);
  assert.equal(f.writes, 0);
  f.repository.flush();
  assert.equal(f.reads, 2); // One merge with the latest cross-window state.
  assert.equal(f.writes, 1);
  assert.equal(Object.keys(JSON.parse(f.values.get(WAVEFORM_CACHE_KEY))).length, 100);
  f.repository.dispose();
});

test("cached v2 entries survive restart and quota-limited persistence stays optional", () => {
  const value = track("saved");
  const f = fixture({ saved: entry(value) });
  assert.deepEqual(f.repository.read(value), [18, 50, 96]);
  f.repository.write(track("next"), [30, 60]);
  f.listeners.get("pagehide")();
  const reopened = fixture(JSON.parse(f.values.get(WAVEFORM_CACHE_KEY)));
  assert.deepEqual(reopened.repository.read(track("next")), [30, 60]);
  const failing = createWaveformRepository({ getItem() { throw Error("blocked"); }, setItem() { throw Error("quota"); } }, { eventTarget: null });
  assert.doesNotThrow(() => { failing.write(value, [18, 40]); failing.flush(); });
  assert.deepEqual(failing.read(value), [18, 40]);
  failing.dispose(); f.repository.dispose(); reopened.repository.dispose();
});

test("corrupt cache values are misses and persistence evicts only regenerable oldest entries", () => {
  for (const invalid of ["{bad", "null", "[]", "42", '"bad"']) {
    const f = fixture({}, 2);
    f.values.set(WAVEFORM_CACHE_KEY, invalid);
    assert.equal(f.repository.read(track("missing")), null);
    for (const id of ["a", "b", "c"]) f.repository.write(track(id), [18]);
    f.repository.flush();
    assert.deepEqual(Object.keys(JSON.parse(f.values.get(WAVEFORM_CACHE_KEY))), ["b", "c"]);
    assert.deepEqual(f.repository.read(track("a")), [18]);
    f.repository.dispose();
  }
});

test("waveform requests deduplicate and stale metadata completions cannot overwrite the current seed", async () => {
  const f = fixture();
  let finishOld, finishNew, calls = 0;
  const old = track("version");
  const newer = track("version", 2000);
  const first = f.repository.load(old, () => { calls++; return new Promise(resolve => { finishOld = resolve; }); });
  assert.strictEqual(f.repository.load(old, () => assert.fail("duplicate analysis")), first);
  const second = f.repository.load(newer, () => new Promise(resolve => { finishNew = resolve; }));
  await Promise.resolve();
  finishNew([40, 80]); await second;
  finishOld([20, 60]); await first;
  f.repository.flush();
  assert.equal(calls, 1);
  assert.deepEqual(f.repository.read(newer), [40, 80]);
  assert.equal(f.repository.read(old), null);
  assert.equal(f.repository.getInFlightCount(), 0);
  f.repository.dispose();
});

test("invalidation prevents pending analysis or queued persistence from resurrecting an entry", async () => {
  const f = fixture();
  const value = track("invalidated");
  let finish;
  const pending = f.repository.load(value, () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  f.repository.invalidate(value.id);
  finish([40, 80]); await pending;
  assert.equal(f.repository.read(value), null);
  f.repository.write(value, [30, 50]);
  f.repository.invalidate(value.id);
  f.repository.flush();
  assert.equal(f.repository.read(value), null);
  assert.equal(JSON.parse(f.values.get(WAVEFORM_CACHE_KEY))[value.id], undefined);
  f.repository.dispose();
});

test("coalesced writes merge foreign entries and storage events invalidate stale memory", () => {
  const value = track("saved");
  const f = fixture({ saved: entry(value) });
  f.repository.read(value);
  f.repository.write(track("local"), [20, 40]);
  const previous = f.values.get(WAVEFORM_CACHE_KEY);
  const changed = JSON.stringify({ saved: entry(value, [70, 90]), foreign: entry(track("foreign")) });
  f.values.set(WAVEFORM_CACHE_KEY, changed);
  f.listeners.get("storage")({ key: WAVEFORM_CACHE_KEY, oldValue: previous, newValue: changed, storageArea: f.store });
  assert.deepEqual(f.repository.read(value), [70, 90]);
  f.repository.flush();
  assert.deepEqual(Object.keys(JSON.parse(f.values.get(WAVEFORM_CACHE_KEY))).sort(), ["foreign", "local", "saved"]);
  f.repository.write(value, [10, 20]);
  f.values.delete(WAVEFORM_CACHE_KEY);
  f.listeners.get("storage")({ key: null, oldValue: null, newValue: null, storageArea: f.store });
  f.repository.flush();
  assert.equal(f.repository.read(value), null);
  assert.equal(f.values.has(WAVEFORM_CACHE_KEY), false);
  f.repository.dispose();
  assert.equal(f.listeners.size, 0);
});
