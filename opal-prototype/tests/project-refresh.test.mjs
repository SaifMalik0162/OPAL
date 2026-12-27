import test from "node:test";
import assert from "node:assert/strict";
import { createProjectRequestGuard, createProjectRefreshQueue, mergeProjectSnapshot } from "../src/project-refresh.js";
import { reconcilePlayingQueue } from "../src/queue-state.js";

test("targeted refresh preserves unrelated project identities and canonical library order", () => {
  const first = { id: "a", updatedAt: 3, createdAt: 1 };
  const second = { id: "b", updatedAt: 2, createdAt: 1 };
  const updated = { ...second, title: "Renamed", updatedAt: 4 };
  const next = mergeProjectSnapshot([first, second], updated, { sort: true });
  assert.deepEqual(next.map(project => project.id), ["b", "a"]);
  assert.strictEqual(next[0], updated);
  assert.strictEqual(next[1], first);
  assert.equal(second.title, undefined);
});

test("late refreshes cannot insert a deleted project; creation explicitly inserts once", () => {
  const projects = [{ id: "existing", updatedAt: 1, createdAt: 1 }];
  const newProject = { id: "created", updatedAt: 2, createdAt: 2 };
  assert.strictEqual(mergeProjectSnapshot(projects, newProject), projects);
  const inserted = mergeProjectSnapshot(projects, newProject, { insert: true, sort: true });
  assert.deepEqual(inserted.map(project => project.id), ["created", "existing"]);
  assert.equal(mergeProjectSnapshot(inserted, newProject, { insert: true }).length, 2);
});

test("out-of-order responses are rejected per project without cancelling another project's import", () => {
  const requests = createProjectRequestGuard();
  const old = requests.begin("a");
  const other = requests.begin("b");
  const newest = requests.begin("a");
  assert.equal(requests.isCurrent(old), false);
  assert.equal(requests.isCurrent(newest), true);
  assert.equal(requests.isCurrent(other), true);
  requests.invalidate("a");
  assert.equal(requests.isCurrent(newest), false);
  assert.equal(requests.isCurrent(other), true);
});

test("delete, restore and whole-library reload invalidate pending project responses", () => {
  const requests = createProjectRequestGuard();
  const beforeDelete = requests.begin("a");
  requests.invalidate("a");
  assert.equal(requests.isCurrent(beforeDelete), false);
  const beforeRestore = requests.begin("b");
  requests.invalidateAll();
  assert.equal(requests.isCurrent(beforeRestore), false);
  assert.equal(requests.isCurrent(requests.begin("b")), true);
});

test("targeted snapshot refresh keeps playback on an alternate version while updating edits", () => {
  const old = { id: "old", groupId: "g", isCurrent: false };
  const current = { id: "current", groupId: "g", isCurrent: true };
  const project = { id: "p", tracks: [old, current] };
  const updated = { ...project, title: "Updated", tracks: [{ ...old, title: "Renamed" }, current, { id: "imported", isCurrent: true }] };
  const playback = { project, projectId: "p", trackId: "old", queue: [old], index: 0 };
  const next = reconcilePlayingQueue(playback, updated);
  assert.equal(next.trackId, "old");
  assert.equal(next.queue[0].title, "Renamed");
  assert.equal(next.project.title, "Updated");
  assert.equal(next.queue[1].id, "imported");
});

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test("overlapping imports coalesce and re-read instead of losing a newer committed change", async () => {
  const guard = createProjectRequestGuard();
  const reads = [], applied = [];
  const refresh = createProjectRefreshQueue({ guard,
    read() { const next = deferred(); reads.push(next); return next.promise; },
    apply(data) { applied.push(data); guard.invalidate(data.id); return data; },
    fallback() { assert.fail("unexpected fallback"); },
  });
  const first = refresh("p");
  const second = refresh("p");
  assert.strictEqual(first, second);
  reads[0].resolve({ id: "p", tracks: ["old"] });
  await Promise.resolve();
  assert.equal(reads.length, 2);
  reads[1].resolve({ id: "p", tracks: ["old", "new"] });
  assert.deepEqual((await first).tracks, ["old", "new"]);
  assert.equal(applied.length, 1);
});

test("a note save or full reload during a project read forces a new snapshot", async () => {
  for (const invalidate of [guard => guard.invalidate("p"), guard => guard.invalidateAll()]) {
    const guard = createProjectRequestGuard();
    const reads = [], applied = [];
    const refresh = createProjectRefreshQueue({ guard,
      read() { const next = deferred(); reads.push(next); return next.promise; },
      apply(data) { applied.push(data); return data; }, fallback() { assert.fail("unexpected fallback"); },
    });
    const pending = refresh("p");
    invalidate(guard);
    reads[0].resolve({ id: "p", note: "old" });
    await Promise.resolve();
    reads[1].resolve({ id: "p", note: "saved" });
    assert.equal((await pending).note, "saved");
    assert.equal(applied.length, 1);
  }
});

test("missing projects use the existing full-library fallback without reinsertion", async () => {
  const guard = createProjectRequestGuard();
  let fallbacks = 0;
  const refresh = createProjectRefreshQueue({ guard,
    read: async () => { throw Error("Project no longer exists."); },
    apply() { assert.fail("deleted project was applied"); },
    fallback: async () => { fallbacks++; guard.invalidateAll(); return null; },
  });
  assert.equal(await refresh("deleted"), null);
  assert.equal(fallbacks, 1);
});
