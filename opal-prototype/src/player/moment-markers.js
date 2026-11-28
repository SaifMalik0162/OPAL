export function groupMomentMarkers(moments, durationMs, width, minimumGapPx = 14) {
  const duration = Number(durationMs);
  if (!Number.isFinite(duration) || duration <= 0 || !Array.isArray(moments)) return [];
  const measuredWidth = Number(width);
  const layoutWidth = Number.isFinite(measuredWidth) && measuredWidth > 0 ? measuredWidth : 320;
  const gap = Math.max(0, Number(minimumGapPx) || 0);
  const eligible = moments
    .filter((moment) => Number.isFinite(Number(moment?.timeMs)) && Number(moment.timeMs) >= 0 && Number(moment.timeMs) <= duration)
    .sort((left, right) => Number(left.timeMs) - Number(right.timeMs));

  const groups = [];
  for (const moment of eligible) {
    const position = (Number(moment.timeMs) / duration) * layoutWidth;
    const current = groups.at(-1);
    if (current && position - current.lastPosition <= gap) {
      current.moments.push(moment);
      current.lastPosition = position;
    } else {
      groups.push({ moments: [moment], lastPosition: position });
    }
  }

  return groups.map(({ moments: items }) => ({
    moments: items,
    timeMs: items.reduce((total, moment) => total + Number(moment.timeMs), 0) / items.length,
  }));
}
