import test from "node:test";
import assert from "node:assert/strict";
import { groupTracks, currentVersions, playbackTracks } from "../src/project-tracks.js";

function fixture() {
  return { id: "project", tracks: [
    { id: "old", groupId: "g", title: "Song", position: 1, versionPosition: 0, isCurrent: false, fileCreatedAt: 8, fileModifiedAt: 10, source: { kind: "local" } },
    { id: "current", groupId: "g", title: "Song", position: 1, versionPosition: 1, isCurrent: true, fileCreatedAt: 3, fileModifiedAt: 12, source: { kind: "local" } },
    { id: "apple", groupId: "apple-group", position: 0, isCurrent: true, source: { kind: "appleMusic" } },
    { id: "spotify", groupId: "spotify-group", position: 2, isCurrent: true, source: { kind: "spotifyLink" } },
    { id: "legacy", groupId: null, position: 3, isCurrent: false },
  ] };
}

test("cached track calculations preserve Alpha 6 ordering, versions, providers and preferred overrides", () => {
  assert.deepEqual(groupTracks({}), []);
  assert.deepEqual(currentVersions({}), []);
  for (const project of [undefined, null, { id: "empty", tracks: [] }, fixture(), { tracks: [...fixture().tracks].reverse() }]) {
    assert.deepEqual(groupTracks(project), legacyGroupTracks(project));
    assert.deepEqual(currentVersions(project), legacyCurrentVersions(project));
    for (const id of ["", "missing", "old", "current", "apple", "spotify", "legacy"]) {
      assert.deepEqual(playbackTracks(project, id), legacyPlaybackTracks(project, id));
    }
  }
});

test("playback queue mutations and alternate versions cannot contaminate another queue", () => {
  const project = fixture();
  const baseline = legacyPlaybackTracks(project);
  const alternate = playbackTracks(project, "old");
  alternate.reverse();
  alternate.pop();
  alternate.push({ id: "unrelated" });
  assert.deepEqual(playbackTracks(project), baseline);
  assert.deepEqual(playbackTracks(project, "current"), baseline);
  assert.deepEqual(currentVersions(project), legacyCurrentVersions(project));
  assert.notStrictEqual(playbackTracks(project), playbackTracks(project));
});

test("replacement snapshots invalidate grouping after promotion, edits, imports, reorder and deletion", () => {
  let project = fixture();
  const original = project;
  const originalGroups = groupTracks(original);
  const updates = [
    tracks => tracks.map(t => t.groupId === "g" ? { ...t, isCurrent: t.id === "old" } : t),
    tracks => tracks.map(t => ({ ...t, title: "Renamed", note: { text: "Saved" } })),
    tracks => [...tracks, { id: "new", position: 4, isCurrent: true }],
    tracks => tracks.map(t => ({ ...t, position: 10 - t.position })),
    tracks => tracks.filter(t => t.groupId !== "g"),
  ];
  for (const update of updates) {
    project = { ...project, tracks: update(project.tracks) };
    assert.deepEqual(groupTracks(project), legacyGroupTracks(project));
    assert.deepEqual(playbackTracks(project, "old"), legacyPlaybackTracks(project, "old"));
  }
  assert.strictEqual(groupTracks(original), originalGroups);
  // Replacing a track array also invalidates an otherwise reused project object.
  const before = groupTracks(project);
  project.tracks = [];
  assert.notStrictEqual(groupTracks(project), before);
  assert.deepEqual(playbackTracks(project), []);
});

test("repeated playback ticks reuse grouping and do not repeat version sorting", () => {
  let comparisons = 0;
  const project = fixture();
  for (const track of project.tracks) {
    const version = track.versionPosition;
    Object.defineProperty(track, "versionPosition", { get() { comparisons++; return version; } });
    Object.freeze(track);
  }
  Object.freeze(project.tracks);
  Object.freeze(project);
  const groups = groupTracks(project);
  const current = currentVersions(project);
  const count = comparisons;
  assert.ok(count > 0);
  for (let i = 0; i < 1000; i++) {
    assert.strictEqual(groupTracks(project), groups);
    assert.strictEqual(currentVersions(project), current);
    playbackTracks(project, i % 2 ? "old" : "current");
  }
  assert.equal(comparisons, count);
});

// Alpha 6's original uncached calculations are the regression oracle.
function legacyGroupTracks(project) {
  const groups = new Map();
  (project?.tracks ?? []).forEach((track) => {
    const groupId = track.groupId ?? track.id;
    const group = groups.get(groupId) ?? {
      id: groupId,
      title: track.title,
      position: track.position ?? 0,
      fileCreatedAt: null,
      fileModifiedAt: null,
      versions: [],
    };
    if (track.fileCreatedAt != null) {
      group.fileCreatedAt = Math.min(group.fileCreatedAt ?? Infinity, track.fileCreatedAt);
    }
    if (track.fileModifiedAt != null) {
      group.fileModifiedAt = Math.max(group.fileModifiedAt ?? -Infinity, track.fileModifiedAt);
    }
    group.versions.push(track);
    groups.set(groupId, group);
  });
  return Array.from(groups.values())
    .sort((left, right) => left.position - right.position)
    .map((group) => {
      const versions = [...group.versions].sort((left, right) => (left.versionPosition ?? 0) - (right.versionPosition ?? 0));
      return { ...group, versions, current: versions.find((version) => version.isCurrent) ?? versions[0] ?? null };
    });
}

function legacyCurrentVersions(project) {
  return legacyGroupTracks(project).map((group) => group.current).filter(Boolean);
}

function legacyPlaybackTracks(project, preferredTrackId = "") {
  const tracks = legacyCurrentVersions(project).filter((track) => track?.source?.kind !== "spotifyLink");
  const preferredTrack = project?.tracks.find((track) => track.id === preferredTrackId);
  if (!preferredTrack) return tracks;
  const groupId = preferredTrack.groupId ?? preferredTrack.id;
  const currentIndex = tracks.findIndex((track) => (track.groupId ?? track.id) === groupId);
  if (currentIndex >= 0) tracks[currentIndex] = preferredTrack;
  else tracks.push(preferredTrack);
  return tracks;
}
