export const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
export function overlap(a, b, offset) {
  return { start: Math.max(0, -offset), end: Math.min(a, b - offset) };
}
export function gains(a, b) {
  if (![a?.lufs, a?.peak, b?.lufs, b?.peak].every(Number.isFinite)) return null;
  const target = Math.min(a.lufs, b.lufs, a.lufs - 1 - a.peak, b.lufs - 1 - b.peak);
  return [target - a.lufs, target - b.lufs];
}
export function time(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
const escapeMarkdown = value => String(value ?? "").replace(/[\\`*_{}\[\]<>#|]/g, "\\$&").replace(/\r?\n/g, " ");
export function summary(pass) {
  const outcomes=pass.outcomes || {}, visited=new Set(pass.visited || Object.keys(outcomes).map(Number));
  const entries=Object.entries(outcomes);
  const resolved=entries.filter(([,v])=>v==="resolve").length;
  const open=entries.filter(([,v])=>v==="open").length;
  const lines=["# OPAL Review", "", (visited.size<pass.queue.length ? "Partial review" : "Review")+
    " · Visited: "+visited.size+" of "+pass.queue.length+" · Resolved: "+resolved+" · Left open: "+open+
    " · Unvisited: "+(pass.queue.length-visited.size)];
  if(pass.played?.length) {
    const versions=[...new Set(pass.queue.filter(i=>pass.played.includes(i.trackId)).map(i=>escapeMarkdown(i.song)+" / "+escapeMarkdown(i.version)))];
    lines.push("", "Versions played · "+versions.join(" · "));
  }
  const followups=(pass.events || []).filter(e=>e.action==="followup").length;
  if(followups) lines.push("Follow-ups added · "+followups);
  for (const [index,item] of pass.queue.entries()) {
    lines.push("- "+time(item.startMs)+(item.endMs!=null ? "–"+time(item.endMs) : "")+" · "+
      escapeMarkdown(item.song)+" / "+escapeMarkdown(item.version)+" · "+(outcomes[index] || (visited.has(index) ? "visited" : "unvisited"))+
      " · "+escapeMarkdown(item.text || item.state));
  }
  return lines.join("\n");
}
