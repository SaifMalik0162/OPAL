// Requests are ordered per project; a whole-library read supersedes pending
// project reads. Applying any authoritative edit invalidates older reads too.
export function createProjectRequestGuard() {
  let epoch = 0;
  let appliedRevision = 0;
  const revisions = new Map();
  function advance(projectId) {
    revisions.set(projectId, (revisions.get(projectId) ?? 0) + 1);
  }
  return {
    begin(projectId) {
      advance(projectId);
      return { projectId, epoch, revision: revisions.get(projectId) };
    },
    isCurrent(request) {
      return request.epoch === epoch && request.revision === revisions.get(request.projectId);
    },
    invalidate(projectId) { advance(projectId); appliedRevision++; },
    invalidateAll() { epoch++; revisions.clear(); return epoch; },
    isLibraryCurrent: value => value === epoch,
    getRevision: () => appliedRevision,
  };
}

export function createProjectRefreshQueue({ guard, read, apply, fallback }) {
  const pending = new Map();
  return function refresh(projectId) {
    const existing = pending.get(projectId);
    if (existing) { existing.dirty = true; return existing.promise; }
    const job = { dirty: false, promise: null };
    job.promise = (async () => {
      for (;;) {
        job.dirty = false;
        const request = guard.begin(projectId);
        let data;
        try {
          data = await read(projectId);
        } catch (error) {
          if (job.dirty || !guard.isCurrent(request)) continue;
          const recovered = await fallback(projectId, error);
          if (job.dirty) continue;
          return recovered;
        }
        // Coalesce overlapping refreshes into one final authoritative read.
        // An intervening note/edit or full reload also requires a fresh read.
        if (job.dirty || !guard.isCurrent(request)) continue;
        return apply(data);
      }
    })().finally(() => pending.delete(projectId));
    pending.set(projectId, job);
    return job.promise;
  };
}

export function mergeProjectSnapshot(projects, updated, { insert = false, sort = false } = {}) {
  const exists = projects.some(project => project.id === updated.id);
  // A delayed read must never recreate a deleted project. Only creation inserts.
  if (!exists && !insert) return projects;
  const next = exists
    ? projects.map(project => project.id === updated.id ? updated : project)
    : [...projects, updated];
  return sort ? next.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt) : next;
}
