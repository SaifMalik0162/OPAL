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
  const reviewed=entries.filter(([,v])=>["resolve","open","skip"].includes(v)).length;
  const skipped=entries.filter(([,v])=>v==="skip").length;
  const lines=["# OPAL Review", "", (reviewed<pass.queue.length ? "Partial review" : "Review")+
    " · Reviewed: "+reviewed+" of "+pass.queue.length+" · Resolved: "+resolved+" · Still open: "+(pass.queue.length-resolved)+
    " · Skipped: "+skipped+" · Not reviewed: "+(pass.queue.length-reviewed)];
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

export function formatTimecode(ms) {
  const value = Math.max(0, Math.round(Number(ms) || 0));
  return time(value) + "." + String(value % 1000).padStart(3, "0");
}
export function parseTimecode(value) {
  const text = String(value).trim();
  const match = /^(\d+):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(text);
  if (!match) return null;
  const ms = Number(match[1]) * 60000 + Number(match[2]) * 1000 + Number((match[3] || "").padEnd(3,"0"));
  return Number.isSafeInteger(ms) ? ms : null;
}
