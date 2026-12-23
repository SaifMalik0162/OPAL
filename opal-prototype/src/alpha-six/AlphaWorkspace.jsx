import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, ArrowsLeftRight, Check, Headphones, Pause, Play, Repeat, Waveform, X } from "@phosphor-icons/react";
import { DialogFrame } from "../DialogFrame.jsx";
import { useWaveform } from "../player/useWaveform.js";
import { WaveformLayer } from "../player/WaveformLayer.jsx";
import { clamp, gains, normalizeTitle, overlap, suggestGroup, summary, time } from "./logic.js";
import "./alpha-six.css";

const local = t => t?.source?.kind === "local" && !!t.managedFilePath;
const group = t => t.groupId || t.id;
const errorText = e => e instanceof Error ? e.message : String(e);
const version = t => t?.versionName || t?.originalFileName || "Original";
export function VersionNoteEditor({projectId, trackId, onSaved}) {
  const [value,setValue]=useState(""), [saved,setSaved]=useState(""), [error,setError]=useState(""), [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    invoke("get_version_note",{projectId,trackId}).then(n=>{if(active){setValue(n);setSaved(n);setError("");}})
      .catch(e=>{if(active)setError(errorText(e));});
    return ()=>{active=false;};
  },[projectId,trackId]);
  async function saveNote() {
    setBusy(true);setError("");
    try {await invoke("save_version_note",{projectId,trackId,note:value});setSaved(value);onSaved?.(value);}
    catch(e){setError(errorText(e));} finally{setBusy(false);}
  }
  return <div className="a6-note-editor"><label>What changed<textarea value={value} maxLength={2000}
    onChange={e=>setValue(e.target.value)} placeholder="Add a version note…"/></label>
    {value!==saved && <button type="button" disabled={busy} onClick={saveNote}>{busy ? "Saving…" : "Save change note"}</button>}
    {error && <small role="alert">{error}</small>}</div>;
}
function Wave({ track, position, duration, start, end, onSeek }) {
  const { bars, status } = useWaveform(track, !!track);
  return <div className="a6-wave">
    {status === "ready" && <><WaveformLayer bars={bars}/><WaveformLayer bars={bars} active/></>}
    {end > start && <span className="a6-range" style={{ left: (start / duration * 100) + "%", width: ((end - start) / duration * 100) + "%" }}/>}
    <span className="a6-head" style={{ left: (position / Math.max(1, duration) * 100) + "%" }}/>
    <input type="range" aria-label="Playback position" min="0" max={Math.max(1, duration)} value={clamp(position, 0, Math.max(1, duration))} onChange={e => onSeek(+e.target.value)}/>
  </div>;
}
function Compare({ project, initialA, initialB, passage, onPromote, onBack, onMoment }) {
  const candidates = project.tracks.filter(t => group(t) === group(initialA) && local(t));
  const [aid, setA] = useState(initialA.id), [bid, setB] = useState(initialB.id);
  const a = candidates.find(t => t.id === aid), b = candidates.find(t => t.id === bid);
  const [offset, setOffset] = useState(0), [start, setStart] = useState(null), [end, setEnd] = useState(null);
  const [loop, setLoop] = useState(false), [match, setMatch] = useState(false), [timing, setTiming] = useState(false);
  const [side, setSide] = useState(0), [position, setPosition] = useState(passage?.startMs || 0);
  const [playing, setPlaying] = useState(false), [ready, setReady] = useState(false);
  const [error, setError] = useState(""), [analysis, setAnalysis] = useState(null), [notes, setNotes] = useState(["", ""]);
  const [analyzing, setAnalyzing] = useState(false), [loaded, setLoaded] = useState("");
  const [editingNote,setEditingNote]=useState("");
  const audio = useRef([null, null]), chain = useRef(null), generation = useRef(0), pos = useRef(position), timer = useRef(null);
  const state = useRef({side, playing, offset, loop, start, end}); state.current = {side, playing, offset, loop, start, end};
  const bounds = overlap(a?.durationMs || 0, b?.durationMs || 0, offset);
  const valid = bounds.end > bounds.start;
  const currentGains = gains(analysis?.[0], analysis?.[1]);
  function halt() {
    generation.current++;
    audio.current.forEach(el => el?.pause());
    setPlaying(false); state.current.playing = false;
  }
  function ensureChain() {
    if (chain.current) return chain.current;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const nodes = audio.current.map(el => {
      const source = ctx.createMediaElementSource(el), gain = ctx.createGain();
      source.connect(gain); gain.connect(ctx.destination);
      return {source, gain};
    });
    chain.current = {ctx, nodes}; return chain.current;
  }
  async function playSide(next, target, shouldPlay) {
    const token = ++generation.current;
    const previous=audio.current[state.current.side];
    if (shouldPlay && previous && !previous.paused && chain.current) {
      const {ctx,nodes}=chain.current;
      nodes.forEach(n=>{n.gain.gain.cancelScheduledValues(ctx.currentTime);n.gain.gain.setTargetAtTime(0,ctx.currentTime,0.003);});
      await new Promise(resolve=>setTimeout(resolve,12));
      if(token!==generation.current) return;
    }
    audio.current.forEach(el => el?.pause());
    setError("");
    const el = audio.current[next];
    if (!el || !valid) { setPlaying(false); return; }
    const x = clamp(target, bounds.start, bounds.end);
    pos.current = x; setPosition(x); setSide(next); state.current.side = next;
    try {
      if (shouldPlay) {
        const {ctx, nodes} = ensureChain();
        await ctx.resume();
        if (token !== generation.current) return;
        nodes.forEach((n, i) => {
          const g = match && currentGains ? Math.pow(10, currentGains[i] / 20) : 1;
          n.gain.gain.setValueAtTime(i === next ? 0 : 0, ctx.currentTime);
          if (i === next) n.gain.gain.linearRampToValueAtTime(g, ctx.currentTime + 0.008);
        });
      }
      const seconds = (x + (next ? offset : 0)) / 1000;
      if (el.readyState < 1) await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { clean(); reject(new Error("Audio preparation timed out. Try again.")); }, 15000);
        const clean = () => {clearTimeout(timeout); el.removeEventListener("loadedmetadata", done); el.removeEventListener("error", fail);};
        const done = () => {clean(); resolve();}, fail = () => {clean(); reject(new Error("Could not load this version."));};
        el.addEventListener("loadedmetadata", done); el.addEventListener("error", fail);
      });
      if (token !== generation.current) return;
      el.currentTime = Math.max(0, seconds);
      if (shouldPlay) {
        await el.play();
        if (token !== generation.current) {el.pause(); return;}
      }
      setPlaying(shouldPlay); state.current.playing = shouldPlay;
    } catch (e) { if (token === generation.current) {setError(errorText(e)); setPlaying(false);} }
  }
  useEffect(() => {
    let active = true;
    halt(); setReady(false); setAnalysis(null); setNotes(["", ""]); setLoaded("");
    if (!a || !b) return;
    const key = aid + ":" + bid;
    invoke("get_comparison", {projectId: project.id, aId: aid, bId: bid}).then(({settings, notes: n}) => {
      if (!active) return;
      const off = settings?.offsetMs || 0;
      setOffset(off); setStart(settings?.loopStart ?? passage?.startMs ?? null);
      setEnd(settings?.loopEnd ?? passage?.endMs ?? null);
      setLoop(false); setMatch(!!settings?.matchLoudness);
      setNotes(n); setLoaded(key);
      const r = overlap(a.durationMs, b.durationMs, off);
      const p = clamp(passage?.startMs ?? r.start, r.start, Math.max(r.start, r.end));
      pos.current = p; setPosition(p); setReady(true);
    }).catch(e => {if (active) setError(errorText(e));});
    return () => {active = false; generation.current++;};
  }, [aid, bid, project.id]);
  useEffect(() => {
    if (!match || !a || !b) {setAnalyzing(false); return;}
    let active = true; setAnalyzing(true); setAnalysis(null);
    Promise.all([aid, bid].map(trackId => invoke("analyze_loudness", {projectId: project.id, trackId})))
      .then(v => {if (active) setAnalysis(v);})
      .catch(e => {if (active) {setError("Loudness unavailable · " + errorText(e)); setMatch(false);}})
      .finally(() => {if (active) setAnalyzing(false);});
    return () => {active = false;};
  }, [match, aid, bid, project.id]);
  useEffect(() => {
    if (!ready || loaded !== aid + ":" + bid || !valid || (start == null) !== (end == null)) return;
    const handle = setTimeout(() => invoke("save_comparison", {projectId: project.id, aId: aid, bId: bid,
      settings: {offsetMs: offset, loopStart: start, loopEnd: end, matchLoudness: match}}).catch(e => setError(errorText(e))), 400);
    return () => clearTimeout(handle);
  }, [ready, loaded, aid, bid, offset, start, end, match, valid]);
  useEffect(() => {
    if (!playing) return;
    const tick = () => {
      const s = state.current, el = audio.current[s.side];
      if (!el) return;
      const x = Math.round(el.currentTime * 1000 - (s.side ? s.offset : 0));
      pos.current = x; setPosition(x);
      if (s.loop && s.start != null && s.end > s.start && x >= s.end) {
        el.currentTime = (s.start + (s.side ? s.offset : 0)) / 1000;
      } else if (x >= bounds.end || el.ended) {halt(); pos.current = bounds.end; setPosition(bounds.end); return;}
      timer.current = requestAnimationFrame(tick);
    };
    timer.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(timer.current);
  }, [playing, bounds.end]);
  useEffect(() => () => {
    generation.current++; cancelAnimationFrame(timer.current);
    audio.current.forEach(el => el?.pause());
    chain.current?.ctx.close().catch(() => {}); chain.current = null;
  }, []);
  function selectSide(i) {if (i !== side && ready) void playSide(i, pos.current, playing);}
  function toggle() {
    if (playing) halt();
    else void playSide(side, pos.current >= bounds.end ? bounds.start : pos.current, true);
  }
  useEffect(() => {
    function keys(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input,textarea,select,[contenteditable]")) return;
      if (e.key === " " && e.target.closest("button")) return;
      if (e.key.toLowerCase() === "a") {e.preventDefault(); selectSide(0);}
      if (e.key.toLowerCase() === "b") {e.preventDefault(); selectSide(1);}
      if (e.key === " ") {e.preventDefault(); toggle();}
      if (e.key.toLowerCase() === "l" && start != null && end > start) {e.preventDefault(); setLoop(v => !v);}
    }
    document.addEventListener("keydown", keys); return () => document.removeEventListener("keydown", keys);
  });
  function changeOffset(value) {
    halt(); const n = Math.round(Number(value) || 0); setOffset(n); setStart(null); setEnd(null); setLoop(false);
    const r = overlap(a.durationMs, b.durationMs, n);
    pos.current = clamp(pos.current, r.start, Math.max(r.start, r.end)); setPosition(pos.current);
  }
  function setBoundary(which, value) {
    const n = clamp(Math.round(value), bounds.start, bounds.end);
    if (which === "start") {setStart(n); if (end != null && end - n < 250) {setEnd(null); setLoop(false);}}
    else {if (start == null || n - start < 250) {setError("Set a start at least 250 ms before the end."); return;} setEnd(n); setError("");}
  }
  if (!a || !b) return <div className="a6-content"><button onClick={onBack}>Back</button><p>These versions are no longer available.</p></div>;
  const active = side ? b : a;
  return <div className="a6-content">
    <div className="a6-top"><button className="a6-quiet" onClick={onBack}><ArrowLeft size={17}/> Back</button><span>{project.title}</span></div>
    <div className="a6-heading"><div><span className="a6-kicker">Listening workspace</span><h2 id="a6-title">Compare</h2><p>{a.title}</p></div>
      <button className="a6-primary" disabled={active.isCurrent} onClick={() => onPromote(active)}><Check size={17}/>{active.isCurrent ? "Current version" : "Make current"}</button></div>
    <div className="a6-pair">{[a,b].map((t,i) => <div key={i} className={"a6-version " + (side === i ? "selected" : "")}>
      <span className="a6-kicker">{i ? "B" : "A"} · {t.isCurrent ? "Current" : "Version"}</span>
      <select aria-label={"Version " + (i ? "B" : "A")} value={t.id} onChange={e => i ? setB(e.target.value) : setA(e.target.value)}>
        {candidates.filter(v => v.id !== (i ? aid : bid)).map(v => <option key={v.id} value={v.id}>{version(v)}</option>)}
      </select><small>{t.format} · {time(t.durationMs)}</small>{notes[i] && <p>{notes[i]}</p>}
      <button className="a6-link" onClick={()=>setEditingNote(editingNote===t.id ? "" : t.id)}>{editingNote===t.id ? "Close note" : "Edit change note"}</button>
      {editingNote===t.id && <VersionNoteEditor projectId={project.id} trackId={t.id} onSaved={n=>{setNotes(prev=>prev.map((v,j)=>j===i?n:v));setEditingNote("");}}/>}
    </div>)}</div>
    <section className="a6-surface">
      <div className="a6-transport"><div className="a6-segment">{[0,1].map(i => <button key={i} aria-pressed={side === i} onClick={() => selectSide(i)}>{i ? "B" : "A"}</button>)}</div>
        <button className="a6-play" aria-label={playing ? "Pause" : "Play"} disabled={!ready || !valid} onClick={toggle}>{playing ? <Pause weight="fill"/> : <Play weight="fill"/>}</button>
        <span className="a6-time">{time(position)} / {time(active.durationMs)}</span></div>
      <Wave track={active} position={position + (side ? offset : 0)} duration={active.durationMs}
        start={start == null ? 0 : start + (side ? offset : 0)} end={end == null ? 0 : end + (side ? offset : 0)}
        onSeek={v => void playSide(side, v - (side ? offset : 0), playing)}/>
      <div className="a6-tools"><button onClick={() => setBoundary("start", pos.current)}>Set start</button>
        <button onClick={() => setBoundary("end", pos.current)}>Set end</button>
        <button disabled={start == null || end == null} aria-pressed={loop} onClick={() => setLoop(!loop)}><Repeat size={16}/> Loop</button>
        {(start != null || end != null) && <button onClick={() => {setStart(null);setEnd(null);setLoop(false);}}>Clear</button>}
        <button aria-pressed={match} onClick={() => {halt();setMatch(!match);}}>{analyzing ? "Analyzing…" : "Match loudness"}</button>
        <button aria-expanded={timing} onClick={() => setTiming(!timing)}>Timing</button></div>
      {timing && <label className="a6-field">B offset in milliseconds <input type="number" value={offset} onChange={e => changeOffset(e.target.value)}/><small>Positive values play B later in its file.</small></label>}
      {start != null && <div className="a6-tools"><label>Start <input type="number" min={bounds.start} max={bounds.end} value={start} onChange={e => setBoundary("start", +e.target.value)}/></label>
        {end != null && <label>End <input type="number" min={start + 250} max={bounds.end} value={end} onChange={e => setBoundary("end", +e.target.value)}/></label>}</div>}
      {match && currentGains && <small>Track gain · A {currentGains[0].toFixed(1)} dB · B {currentGains[1].toFixed(1)} dB</small>}
      {!valid && <p role="alert">No shared audio at this offset. Reset Timing or choose another version.</p>}
    </section>
    <div className="a6-tools"><button onClick={() => {halt();onMoment?.(active, Math.round((start ?? pos.current) + (side ? offset : 0)), start != null && end != null ? end + (side ? offset : 0) : null);}}><Waveform size={16}/> Add Moment</button><small>A / B switch · Space play · L loop</small></div>
    {error && <p className="a6-error" role="alert">{error}</p>}
    {[a,b].map((t,i) => <audio key={t.id} ref={el => {audio.current[i] = el;}} crossOrigin="anonymous" preload="auto" src={convertFileSrc(t.managedFilePath)}/>)}
  </div>;
}

function Inbox({ projects, initialProjectId, originGroup, paths, recovering, onDone, onBack, onBusy }) {
  const [pid, setPid] = useState(initialProjectId), [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [finished, setFinished] = useState(false);
  const [progress, setProgress] = useState(null), [stopping, setStopping] = useState(false);
  const cancel = useRef(false);
  const project = projects.find(p => p.id === pid);
  const groups = useMemo(() => {
    const seen = new Map();
    for (const t of project?.tracks || []) {
      const g=seen.get(group(t)) || {id:group(t),title:t.title,sourceTrackId:null};
      if(t.isCurrent) g.sourceTrackId=t.id;
      seen.set(g.id,g);
    }
    return [...seen.values()];
  }, [project]);
  useEffect(() => {
    let active=true, unlisten;
    listen("opal://import-progress", e => {
      if(active && e.payload.projectId===pid && e.payload.totalBytes>0) setProgress(e.payload);
    }).then(fn => {if(active) unlisten=fn; else fn();});
    return () => {active=false;unlisten?.();};
  }, [pid]);
  useEffect(() => {
    let active = true;
    setRows([]); setFinished(false); setError(""); setBusy(true); onBusy(true);
    (async () => {
      const saved=recovering ? await invoke("pending_bounces",{projectId:pid}) : null;
      const files=saved ? saved.map(r=>r.path) : (paths || []);
      const data=files.length ? await invoke("preview_bounces", {projectId:pid, paths:files}) : [];
      if (!active) return;
      const restored=data.map((r,i) => {
        const old=saved?.[i];
        const suggestion = suggestGroup(r, groups, pid === initialProjectId ? originGroup : "");
        const changed=old && old.hash!==r.hash;
        return {...r, id:old?.id || crypto.randomUUID(), destination:old ? (old.dependsOn ? "batch:"+old.dependsOn : old.groupId || "new") : r.duplicate ? "skip" : suggestion,
          songTitle:old?.songTitle || r.title || normalizeTitle(r.name), versionName:old?.versionName || r.name?.replace(/\.[^.]+$/, "") || "",
          changeNote:old?.changeNote || "", sourceTrackId:old ? old.sourceTrackId : groups.find(g=>g.id===suggestion)?.sourceTrackId,
          allowDuplicate:old?.allowDuplicate || false, expanded:false, status:r.error || changed ? "failed" : "ready",
          error:changed ? "Source changed. Dismiss this recovery and add the file again." : r.error};
      });
      if(saved) restored.sort((a,b)=>Number(a.destination.startsWith("batch:"))-Number(b.destination.startsWith("batch:")));
      setRows(restored);
    })().catch(e => {if(active) setError(errorText(e));}).finally(() => {if(active){setBusy(false);onBusy(false);}});
    return () => {active = false;};
  }, [pid, recovering]);
  function patch(id, changes) {setRows(prev => prev.map(r => r.id === id ? {...r,...changes} : r));}
  const eligible = rows.filter(r => !r.error && r.destination !== "skip" && r.destination && r.status !== "imported");
  const newRows=rows.filter(r=>r.destination==="new" && !r.error);
  function destination(r,value) {
    setRows(prev=>prev.map(row=>row.id===r.id ? {...row,destination:value,sourceTrackId:groups.find(g=>g.id===value)?.sourceTrackId,
      allowDuplicate:r.duplicate && value!=="skip",expanded:value!=="skip"} :
      row.destination==="batch:"+r.id && value!=="new" ? {...row,destination:"",message:"Choose a destination for this file."} : row));
  }
  async function dismiss(r) {
    try {await invoke("dismiss_bounce",{projectId:pid,id:r.id});setRows(prev=>prev.filter(x=>x.id!==r.id));}
    catch(e){setError(errorText(e));}
  }
  async function commit() {
    setBusy(true); onBusy(true); setError(""); cancel.current=false; setStopping(false);
    let failed=false; const created=new Map(rows.filter(r=>r.status==="imported").map(r=>[r.id,{trackId:r.trackId,groupId:r.groupId}]));
    const planned=eligible.map(r=>({
      id:r.id,path:r.path,hash:r.hash,groupId:r.destination==="new" || r.destination.startsWith("batch:") ? null : r.destination,
      sourceTrackId:r.sourceTrackId || null, dependsOn:r.destination.startsWith("batch:") ? r.destination.slice(6) : null,
      songTitle:r.destination.startsWith("batch:") ? (rows.find(x=>x.id===r.destination.slice(6))?.songTitle || r.songTitle).trim() :
        r.destination==="new" ? r.songTitle.trim() : (groups.find(g=>g.id===r.destination)?.title || r.songTitle),
      versionName:r.versionName,changeNote:r.changeNote,allowDuplicate:r.allowDuplicate
    }));
    try {await invoke("prepare_bounces",{projectId:pid,choices:planned});}
    catch(e) {setError(errorText(e));setBusy(false);onBusy(false);return;}
    for (const r of eligible) {
      if(cancel.current) break;
      patch(r.id, {status:"importing"}); setProgress(null);
      const dependency=r.destination.startsWith("batch:") ? r.destination.slice(6) : null;
      let parent=dependency ? created.get(dependency) : null;
      if(dependency && !parent) {
        try {parent=await invoke("bounce_result",{projectId:pid,id:dependency});} catch(e) {setError(errorText(e));}
      }
      if(dependency && !parent) {failed=true;patch(r.id,{status:"failed",message:"The creating file did not import. Retry it first."});continue;}
      const target=parent?.groupId || (r.destination==="new" ? null : r.destination);
      try {
        const result = await invoke("commit_bounce", {projectId:pid, choice:{
          id:r.id, path:r.path, hash:r.hash, groupId:target, dependsOn:dependency,
          sourceTrackId:parent?.trackId || r.sourceTrackId || null,
          songTitle:parent ? (rows.find(x=>x.id===dependency)?.songTitle || r.songTitle).trim()
            : r.destination==="new" ? r.songTitle.trim() : (groups.find(g=>g.id===r.destination)?.title || r.songTitle),
          versionName:r.versionName, changeNote:r.changeNote, allowDuplicate:r.allowDuplicate
        }});
        created.set(r.id,result);
        patch(r.id, {status:"imported", trackId:result.trackId, groupId:result.groupId, message:""});
      } catch(e) {failed=true; patch(r.id, {status:"failed", message:errorText(e)});}
    }
    try {await onDone(pid);} catch(e) {setError(errorText(e));}
    setBusy(false); onBusy(false); setProgress(null); setFinished(!failed && !cancel.current);
    if(cancel.current) setError("Import stopped. Completed files remain in the project.");
  }
  return <div className="a6-content">
    <div className="a6-heading"><div><span className="a6-kicker">Local audio</span><h2 id="a6-title">{recovering ? "Bounce recovery" : "Bounce Inbox"}</h2>
      <p>{recovering ? "Retry interrupted imports or dismiss their drafts." : "Place each file in its project before importing."}</p></div><button className="a6-quiet" disabled={busy} onClick={onBack} aria-label="Close inbox"><X size={20}/></button></div>
    <label className="a6-field">Project <select value={pid} disabled={busy || recovering || rows.some(r => r.status === "imported")}
      onChange={e => {if(rows.some(r=>r.destination && r.destination!=="skip")) setError("Changing project resets destination choices.");setPid(e.target.value);}}>
      {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
    <div className="a6-inbox-list">
      {busy && !rows.length && <p role="status">Inspecting audio files…</p>}
      {!busy && !rows.length && <p>No interrupted imports in this project.</p>}
      {rows.map(r => <article className="a6-inbox-row" key={r.id}>
        <div><strong title={r.name}>{r.name}</strong><small>{r.error || (time(r.durationMs) + (r.duplicate ? " · Identical audio" : " · Local file"))}</small>
          {r.message && <small className="a6-error">{r.message}</small>}
          {r.status==="importing" && <small role="status">{progress?.fileName===r.name && progress.totalBytes ? Math.round(progress.bytesCopied/progress.totalBytes*100)+"% copied" : "Preparing audio…"}</small>}</div>
        <div>{r.status === "imported" ? <span className="a6-status"><Check size={16}/> Imported</span> :
          <select aria-label={"Destination for " + r.name} disabled={busy || !!r.error} value={r.destination ?? ""} onChange={e => destination(r,e.target.value)}>
            <option value="" disabled>Choose destination</option><option value="new">New song</option>
            {groups.map(g => <option key={g.id} value={g.id}>Add version · {g.title}</option>)}
            {r.destination.startsWith("batch:") && !newRows.some(n=>n.id===r.destination.slice(6)) &&
              <option value={r.destination}>Version of imported song</option>}
            {newRows.filter(n=>n.id!==r.id).map(n=><option key={n.id} value={"batch:"+n.id}>Version of new song · {n.songTitle}</option>)}
            <option value="skip">Skip {r.duplicate ? "duplicate" : "file"}</option></select>}
          {r.status !== "imported" && r.destination && r.destination !== "skip" && !r.error &&
            <button className="a6-link" disabled={busy} onClick={() => patch(r.id,{expanded:!r.expanded})}>{r.expanded ? "Hide details" : "Edit details"}</button>}
          {recovering && r.status!=="imported" && <button className="a6-link" disabled={busy} onClick={()=>dismiss(r)}>Dismiss draft</button>}
        </div>
        {r.expanded && r.status !== "imported" && <div className="a6-row-fields">
          {r.destination === "new" && <label>Song title<input value={r.songTitle} onChange={e => patch(r.id,{songTitle:e.target.value})}/></label>}
          {groups.find(g=>g.id===r.destination) && <small>Carry moments from {project.tracks.find(t=>t.id===r.sourceTrackId)?.versionName || "the selected current version"}</small>}
          {groups.find(g=>g.id===r.destination)?.sourceTrackId !== r.sourceTrackId && groups.some(g=>g.id===r.destination) &&
            <button onClick={()=>patch(r.id,{sourceTrackId:groups.find(g=>g.id===r.destination)?.sourceTrackId,message:""})}>Use current version as source</button>}
          <label>Version name<input value={r.versionName} maxLength={200} onChange={e => patch(r.id,{versionName:e.target.value})}/></label>
          <label>What changed<input value={r.changeNote} maxLength={2000} placeholder="Lower vocal, new outro…" onChange={e => patch(r.id,{changeNote:e.target.value})}/></label>
          {r.duplicate && <label><input type="checkbox" checked={r.allowDuplicate} onChange={e => patch(r.id,{allowDuplicate:e.target.checked})}/> Import another copy</label>}
        </div>}
      </article>)}
    </div>
    {error && <p role="alert" className="a6-error">{error}</p>}
    <footer className="a6-footer"><small>{rows.filter(r => r.status === "imported").length} imported · {eligible.length} ready</small>
      {busy && rows.length>0 ? <button className="a6-quiet" disabled={stopping} onClick={()=>{cancel.current=true;setStopping(true);}}>{stopping ? "Stopping…" : "Stop after this file"}</button> :
        <button className="a6-quiet" disabled={busy} onClick={onBack}>{finished ? "Done" : "Cancel"}</button>}
      {!finished && <button className="a6-primary" disabled={busy || !eligible.length || eligible.some(r => !r.songTitle?.trim() || (r.duplicate && !r.allowDuplicate))} onClick={commit}>
        {busy ? "Importing…" : "Import " + eligible.length + (eligible.length === 1 ? " file" : " files")}</button>}
    </footer>
  </div>;
}

function PassageEditor({ project, track, initial, onDone, onBack }) {
  const [start, setStart] = useState(initial.startMs), [end, setEnd] = useState(initial.endMs ?? "");
  const [state, setState] = useState(initial.state || "change"), [text, setText] = useState(initial.text || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function saveMoment() {
    setBusy(true); setError("");
    try {
      await invoke("save_passage", {projectId:project.id, trackId:track.id, momentId:initial.momentId || null,
        startMs:Math.round(Number(start)), endMs:end === "" ? null : Math.round(Number(end)), state,text,confirmed:true});
      await onDone(); onBack();
    } catch(e) {setError(errorText(e));} finally {setBusy(false);}
  }
  return <div className="a6-content"><div className="a6-heading"><div><span className="a6-kicker">{track.title} · {version(track)}</span>
    <h2 id="a6-title">{initial.momentId ? "Edit passage" : "Add Moment"}</h2></div></div>
    <div className="a6-row-fields"><label>Start (ms)<input type="number" min="0" max={track.durationMs} value={start} onChange={e => setStart(e.target.value)}/></label>
      <label>End (ms, optional)<input type="number" min="0" max={track.durationMs} value={end} onChange={e => setEnd(e.target.value)}/></label></div>
    <label className="a6-field">Decision<select value={state} onChange={e => setState(e.target.value)}>
      {["keep","change","question","idea"].map(v => <option key={v} value={v}>{v[0].toUpperCase()+v.slice(1)}</option>)}</select></label>
    <label className="a6-field">Note<textarea value={text} maxLength={10000} onChange={e => setText(e.target.value)} placeholder="What do you hear?"/></label>
    {error && <p role="alert" className="a6-error">{error}</p>}
    <footer className="a6-footer"><button className="a6-quiet" disabled={busy} onClick={onBack}>Cancel</button>
      <button className="a6-primary" disabled={busy} onClick={saveMoment}>{busy ? "Saving…" : "Save Moment"}</button></footer>
  </div>;
}

function Review({ project, onBack, onCompare, onEdit, onDone }) {
  const [pass, setPass] = useState(null), [queue, setQueue] = useState([]), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [follow, setFollow] = useState(false), [text, setText] = useState("");
  const [playing, setPlaying] = useState(false), [position, setPosition] = useState(0), [loop, setLoop] = useState(false);
  const [changed,setChanged]=useState(false);
  const audio = useRef(null);
  const item = pass?.queue?.[pass.cursor], track = project.tracks.find(t => t.id === item?.trackId);
  useEffect(() => {
    let active = true;
    invoke("get_review", {projectId:project.id}).then(r => {if (active) {setPass(r.pass);setQueue(r.queue);setChanged(r.projectChanged);}})
      .catch(e => {if (active) setError(errorText(e));});
    return () => {active = false; audio.current?.pause();};
  }, [project.id]);
  useEffect(() => {audio.current?.pause(); setPlaying(false); setPosition(item?.startMs || 0); setFollow(false); setText("");}, [item?.momentId]);
  async function action(name, index = pass?.cursor, note) {
    if (!pass) return;
    setBusy(true);setError("");
    try {const p = await invoke("review_action", {projectId:project.id, passId:pass.id,index,action:name,text:note || null});setPass(p);return p;}
    catch(e) {const message=errorText(e);setError(message);if(message.includes("changed")) setPass(p=>({...p,queue:p.queue.map((v,i)=>i===index?{...v,stale:true}:v)}));} finally {setBusy(false);}
  }
  async function updateQueue(filter,refresh=false) {
    setBusy(true);setError("");
    try {setPass(await invoke("update_review_queue",{projectId:project.id,passId:pass.id,filter,refresh}));if(refresh)setChanged(false);}
    catch(e){setError(errorText(e));} finally{setBusy(false);}
  }
  const visible=(pass?.queue || []).map((r,i)=>({...r,index:i})).filter(r=>{
    const annotation=r.state==="keep" || r.state==="idea";
    return pass?.filter==="all" || (pass?.filter==="annotations" ? annotation : !annotation);
  });
  const previous=visible.filter(r=>r.index<pass?.cursor).at(-1)?.index;
  const next=visible.find(r=>r.index>pass?.cursor)?.index;
  async function start(all) {
    setBusy(true);setError("");
    try {setPass(await invoke("start_review", {projectId:project.id,includeAnnotations:all}));}
    catch(e) {setError(errorText(e));} finally {setBusy(false);}
  }
  function bounds() {
    const start = item?.startMs || 0, end = item?.endMs ?? start;
    return [Math.max(0,start-2000),Math.min(track?.durationMs || 0,end+(item?.endMs != null ? 2000 : 4000))];
  }
  async function play() {
    const el = audio.current;
    if (!el) return;
    if (playing) {el.pause();setPlaying(false);return;}
    const [s,e] = bounds();
    if (position < s || position >= e) el.currentTime = s/1000;
    try {await el.play();setPlaying(true);void action("played");} catch(e) {setError(errorText(e));}
  }
  async function decide(name, note) {
    const p=await action(name,pass.cursor,note);
    if(p) {
      await onDone(project.id);
      if(name!=="followup" && next != null) await action("visit",next);
      if(name==="followup") {setFollow(false);setText("");}
    }
  }
  async function move(index) {
    audio.current?.pause();setPlaying(false);
    await action("visit",index);
  }
  async function finish() {
    audio.current?.pause();setPlaying(false);setBusy(true);
    try {setPass(await invoke("finish_review",{projectId:project.id,passId:pass.id}));}
    catch(e) {setError(errorText(e));} finally {setBusy(false);}
  }
  async function exportSummary() {
    const body = summary(pass);
    try {
      const path = await save({defaultPath:project.title + " review.md",filters:[{name:"Markdown",extensions:["md"]}]});
      if (!path) return;
      await invoke("export_review_summary", {path,body});
    } catch(e) {setError(errorText(e));}
  }
  const [contextStart,contextEnd] = bounds();
  return <div className="a6-content">
    <div className="a6-top"><button className="a6-quiet" onClick={onBack}><ArrowLeft size={17}/> Project</button><span>{project.title}</span></div>
    <div className="a6-heading"><div><span className="a6-kicker">Project workspace</span><h2 id="a6-title">Review</h2>
      <p>{pass?.status==="active" ? (pass.visited?.length || 0)+" of "+pass.queue.length+" visited · Pinned versions" : "Work through the decisions on your current mixes."}</p></div>
      {pass?.status === "active" && <div className="a6-tools"><button className="a6-quiet" onClick={onBack} disabled={busy}>Pause review</button><button className="a6-quiet" onClick={finish} disabled={busy}>Finish review</button></div>}</div>
    {(!pass || pass.status === "finished") && <>
      {pass?.status === "finished" && <section className="a6-surface"><h3>Review summary</h3><pre className="a6-summary">{summary(pass)}</pre>
        <div className="a6-tools"><button onClick={() => navigator.clipboard.writeText(summary(pass)).catch(e => setError(errorText(e)))}>Copy summary</button><button onClick={exportSummary}>Export Markdown</button></div></section>}
      <section className="a6-surface"><p>{queue.length} open changes and questions</p>
        <div className="a6-tools"><button className="a6-primary" disabled={busy || !queue.length} onClick={() => start(false)}>Start review</button>
          <button disabled={busy} onClick={() => start(true)}>Include annotations</button></div></section></>}
    {pass?.status === "active" && (item ? <div className="a6-review-grid">
      <div className="a6-review-sidebar">
      <label className="a6-field">Show <select value={pass.filter || "decisions"} disabled={busy} onChange={e=>updateQueue(e.target.value)}>
        <option value="decisions">Changes and questions</option><option value="annotations">Keep and idea</option><option value="all">All moments</option>
      </select></label>
      {changed && <p className="a6-status">Project changed <button disabled={busy} onClick={()=>updateQueue(pass.filter || "decisions",true)}>Refresh pass</button></p>}
      <nav className="a6-review-list" aria-label="Review items">{visible.map((r) => <button key={r.momentId} aria-current={r.index === pass.cursor ? "step" : undefined} onClick={() => move(r.index)} disabled={busy}>
        <strong>{r.song}</strong><small>{time(r.startMs)} · {pass.outcomes[r.index] || r.state}</small></button>)}</nav>
      {!visible.length && <p>No moments match this filter.</p>}</div>
      <section className="a6-surface">
        <span className="a6-kicker">{pass.cursor + 1} of {pass.queue.length} · {item.version}</span>
        <h3>{item.song}</h3><p>{item.state} · {time(item.startMs)}{item.endMs != null ? "–" + time(item.endMs) : ""}</p>
        <p className="a6-review-note">{item.text || "No note added."}</p>
        {item.timing !== "original" && item.timing !== "confirmed" && <p className="a6-status">Check timing on this version</p>}
        {item.stale && <p role="alert">This moment changed since the pass began. <button onClick={()=>action("refresh")}>Refresh item</button></p>}
        {track && !item.unavailable && item.timing !== "outOfRange" ? <>
          <Wave track={track} position={position} duration={track.durationMs} start={item.startMs} end={item.endMs || item.startMs} onSeek={v => {if(audio.current) audio.current.currentTime=v/1000;setPosition(v);}}/>
          <audio ref={audio} src={convertFileSrc(track.managedFilePath)} onTimeUpdate={() => {
            const el=audio.current;if (!el) return; const ms=Math.round(el.currentTime*1000);
            if(ms >= contextEnd && playing){if(loop){el.currentTime=contextStart/1000;}else{el.pause();setPlaying(false);}}
            setPosition(ms);
          }} onEnded={() => setPlaying(false)}/>
          <div className="a6-tools"><button className="a6-play" onClick={play} aria-label={playing ? "Pause" : "Play passage"}>{playing ? <Pause/> : <Play/>}</button>
            <button aria-pressed={loop} onClick={() => setLoop(!loop)}><Repeat size={16}/> Loop</button>
            <button onClick={() => {audio.current?.pause();setPlaying(false);onEdit(track,item);}}>Edit timing</button>
            {project.tracks.filter(t => group(t) === group(track) && local(t) && t.id !== track.id).length > 0 &&
              <button onClick={() => {audio.current?.pause();setPlaying(false);onCompare(track, null, item);}}><ArrowsLeftRight size={16}/> Compare</button>}
          </div>
        </> : <button onClick={() => track && !item.unavailable ? onEdit(track,item) : action("skip")}>{track && !item.unavailable ? "Correct timing" : "Skip unavailable"}</button>}
        <div className="a6-tools">{!item.resolved && <button disabled={busy || !track || item.stale || item.unavailable} onClick={() => decide("open")}>Keep open</button>}
          <button className="a6-primary" disabled={busy || !track || item.stale || item.unavailable} onClick={() => decide(item.resolved ? "open" : "resolve")}><Check size={16}/> {item.resolved ? "Reopen" : "Resolve"}</button>
          <button disabled={busy || !track || item.stale || item.unavailable} onClick={() => setFollow(!follow)}>Add follow-up</button></div>
        {follow && <div className="a6-field"><textarea value={text} onChange={e => setText(e.target.value)} placeholder="Follow-up question"/>
          <button disabled={busy || !text.trim()} onClick={() => decide("followup",text)}>Save follow-up</button></div>}
      </section>
      <div className="a6-footer"><button disabled={busy || previous == null} onClick={() => move(previous)}>Previous</button>
        <button disabled={busy || next == null} onClick={() => move(next)}>Next</button></div>
    </div> : <section className="a6-surface"><p>No open decisions in this pass.</p><button onClick={finish}>Finish review</button></section>)}
    {error && <p role="alert" className="a6-error">{error}</p>}
  </div>;
}

export function AlphaWorkspace({ mode, project, projects, track, other, passage, paths, originGroup, onClose, onReload, onPromote }) {
  const [stack, setStack] = useState([]), [view, setView] = useState({mode,track,other,passage});
  const [notice, setNotice] = useState("");
  const busyRef=useRef(false);
  const currentProject = projects.find(p => p.id === project.id) || project;
  function push(next) {setStack(s => [...s,view]);setView(next);}
  function back() {
    if (busyRef.current) return;
    if (stack.length) {setView(stack.at(-1));setStack(s => s.slice(0,-1));}
    else onClose();
  }
  function compare(a,b,p) {
    const candidates = currentProject.tracks.filter(t => group(t) === group(a) && local(t) && t.id !== a.id);
    const chosen = b || candidates.find(t => t.isCurrent) || candidates.at(-1);
    if (chosen) push({mode:"compare",track:a,other:chosen,passage:p});
  }
  function edit(t,p) {push({mode:"edit",track:t,passage:p});}
  async function promote(t) {
    try {await onPromote(t);setNotice("Current version updated.");} catch(e) {setNotice(errorText(e));}
  }
  const liveTrack = currentProject.tracks.find(t => t.id === view.track?.id) || view.track;
  const liveOther = currentProject.tracks.find(t => t.id === view.other?.id) || view.other;
  return <DialogFrame titleId="a6-title" onClose={back} className={"a6-dialog a6-" + view.mode} dismissOnBackdrop={false}>
    {view.mode === "compare" && <Compare key={view.track.id+view.other.id} project={currentProject} initialA={liveTrack} initialB={liveOther}
      passage={view.passage} onBack={back} onPromote={promote} onMoment={(t,s,e) => edit(t,{startMs:s,endMs:e})}/>}
    {["inbox","pending"].includes(view.mode) && <Inbox key={view.mode} recovering={view.mode==="pending"} onBusy={v=>{busyRef.current=v;}} projects={projects} initialProjectId={project.id} originGroup={originGroup} paths={paths} onDone={onReload} onBack={back}/>}
    {view.mode === "review" && <Review project={currentProject} onBack={back} onCompare={compare} onEdit={edit} onDone={onReload}/>}
    {view.mode === "edit" && <PassageEditor project={currentProject} track={liveTrack} initial={view.passage} onDone={() => onReload(currentProject.id)} onBack={back}/>}
    {notice && <p className="a6-status" role="status">{notice}</p>}
  </DialogFrame>;
}
