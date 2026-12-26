// Project updates replace objects/track arrays. Weak keys let obsolete snapshots
// disappear without retaining the library, while playback ticks reuse derived data.
// Group/current-version arrays are shared read-only; playback queues are copies.
const snapshots = new WeakMap();
const EMPTY = Object.freeze([]);
const EMPTY_SNAPSHOT = { groups: EMPTY, current: EMPTY, playable: EMPTY };

function buildGroups(project) {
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

function snapshot(project) {
  if (!project) return EMPTY_SNAPSHOT;
  const previous = snapshots.get(project);
  if (previous && previous.tracks === project.tracks) return previous;
  const groups = buildGroups(project);
  const current = groups.map((group) => group.current).filter(Boolean);
  const playable = current.filter((track) => track?.source?.kind !== "spotifyLink");
  const next = { tracks: project.tracks, groups, current, playable };
  snapshots.set(project, next);
  return next;
}

export function groupTracks(project) {
  return snapshot(project).groups;
}

export function currentVersions(project) {
  return snapshot(project).current;
}

export function playbackTracks(project, preferredTrackId = "") {
  // Playback queues are mutable snapshots: preferred versions, shuffle, and
  // consumers must never modify the cached base queue or another request's queue.
  const tracks = [...snapshot(project).playable];
  const preferredTrack = project?.tracks.find((track) => track.id === preferredTrackId);
  if (!preferredTrack) return tracks;
  const groupId = preferredTrack.groupId ?? preferredTrack.id;
  const currentIndex = tracks.findIndex((track) => (track.groupId ?? track.id) === groupId);
  if (currentIndex >= 0) tracks[currentIndex] = preferredTrack;
  else tracks.push(preferredTrack);
  return tracks;
}
