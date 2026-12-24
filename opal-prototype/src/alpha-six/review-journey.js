export function reviewCounts(pass) {
  const values=Object.values(pass?.outcomes || {});
  return {total:pass?.queue?.length || 0,reviewed:values.filter(v=>['resolve','open','skip'].includes(v)).length,
    resolved:values.filter(v=>v==='resolve').length,open:values.filter(v=>v==='open').length,skipped:values.filter(v=>v==='skip').length};
}
export function reviewContext(item,duration,loop=false) {
  const total=Math.max(0,duration || 0);
  const start=Math.min(total,Math.max(0,item?.startMs || 0));
  return [start,loop && reviewLoopAvailable(item,total)?Math.max(start,Math.min(total,item.endMs)):total];
}

export function reviewLoopAvailable(item,duration) {
  return Number.isFinite(item?.startMs) && Number.isFinite(item?.endMs) && item.startMs>=0 && item.endMs>item.startMs && item.endMs<=duration;
}
export function resetReviewPlayback(audio,startMs) {
  audio.pause();
  audio.currentTime=startMs/1000;
  return startMs;
}
