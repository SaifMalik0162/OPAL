export function momentSections(project, scope = 'current', showResolved = false) {
  return project.tracks.filter(t => t.source?.kind === 'local' && (scope === 'current' ? t.isCurrent : t.id === scope))
    .map(track => ({track, moments:(track.moments || []).filter(m => showResolved || !m.isResolved)}))
    .filter(section => section.moments.length);
}
