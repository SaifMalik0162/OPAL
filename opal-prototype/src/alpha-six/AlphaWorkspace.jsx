import React, { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, ArrowCounterClockwise, CrosshairSimple, ArrowsLeftRight, Check, Headphones, Pause, Play, Repeat, Waveform, X } from "@phosphor-icons/react";
import { DialogFrame } from "../DialogFrame.jsx";
import { useWaveform } from "../player/useWaveform.js";
import { WaveformLayer } from "../player/WaveformLayer.jsx";
import { clamp, gains, overlap, summary, time, formatTimecode, parseTimecode } from "./logic.js";
import "./alpha-six.css";
import {syncAdjustment, waitForSeek} from "./sync.js";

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
function TimecodeField({label,value,onChange,onError}) {
  const [draft,setDraft] = useState(formatTimecode(value));
  useEffect(()=>setDraft(formatTimecode(value)),[value]);
  function commit() {
    const parsed = parseTimecode(draft);
    if(parsed == null){onError("Enter time as minutes:seconds, such as 1:24.500.");return;}
    onChange(parsed);
  }
  return <label className="a6-timecode-field"><span>{label}</span><input aria-label={label+" time"} value={draft} spellCheck={false} onChange={e=>setDraft(e.target.value)} onBlur={commit} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}}}/></label>;
}

function Compare({ project, initialA, initialB, passage, onPromote, onBack, onMoment }) {
  const candidates = project.tracks.filter(t => group(t) === group(initialA) && local(t));
  const [aid, setA] = useState(initialA.id), [bid, setB] = useState(initialB.id);
  const a = candidates.find(t => t.id === aid), b = candidates.find(t => t.id === bid);
  const [offset, setOffset] = useState(0), [start, setStart] = useState(null), [end, setEnd] = useState(null);
  const [loop, setLoop] = useState(false), [match, setMatch] = useState(false), [timing, setTiming] = useState(false);
  const [passageOpen,setPassageOpen] = useState(false);
  const [side, setSide] = useState(0), [position, setPosition] = useState(passage?.startMs || 0);
  const [playing, setPlaying] = useState(false), [ready, setReady] = useState(false);
  const [error, setError] = useState(""), [analysis, setAnalysis] = useState(null), [notes, setNotes] = useState(["", ""]);
  const [analyzing, setAnalyzing] = useState(false), [loaded, setLoaded] = useState("");
  const audio = useRef([null, null]), chain = useRef(null), generation = useRef(0), pos = useRef(position), timer = useRef(null), switchRequest = useRef(0);
  const state = useRef({side, playing, offset, loop, start, end}); state.current = {side, playing, offset, loop, start, end};
  const bounds = overlap(a?.durationMs || 0, b?.durationMs || 0, offset);
  const valid = bounds.end > bounds.start;
  const currentGains = gains(analysis?.[0], analysis?.[1]);
  function halt() {
    generation.current++;
    audio.current.forEach(el => {if(el){el.pause();el.playbackRate=1;}});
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
  function applyGains(next) {
    if (!chain.current) return;
    const {ctx, nodes} = chain.current;
    nodes.forEach((node, i) => {
      const target = i === next ? (match && currentGains ? Math.pow(10, currentGains[i] / 20) : 1) : 0;
      node.gain.gain.cancelScheduledValues(ctx.currentTime);
      node.gain.gain.setValueAtTime(node.gain.gain.value, ctx.currentTime);
      node.gain.gain.linearRampToValueAtTime(target, ctx.currentTime + .012);
    });
  }
  async function playSide(next, target, shouldPlay) {
    const token = ++generation.current;
    if (!valid || !audio.current.every(Boolean)) return;
    const x = clamp(target, bounds.start, bounds.end);
    setError("");
    try {
      const {ctx} = ensureChain();
      await ctx.resume();
      if (token !== generation.current) return;
      audio.current.forEach((el, i) => { el.currentTime = Math.max(0, (x + (i ? offset : 0)) / 1000); });
      await Promise.all(audio.current.map(waitForSeek));
      if (token !== generation.current) return;
      audio.current.forEach(el => {el.playbackRate = 1;});
      state.current.side = next; setSide(next); pos.current = x; setPosition(x);
      applyGains(next);
      if (shouldPlay) await Promise.all(audio.current.map(el => el.play()));
      else audio.current.forEach(el => el.pause());
      if (token !== generation.current) return;
      state.current.playing = shouldPlay; setPlaying(shouldPlay);
    } catch(e) {
      if (token === generation.current) {halt();setError(errorText(e));}
    }
  }
  useEffect(() => {
    let active = true;
    halt(); chain.current?.ctx.close().catch(() => {}); chain.current = null; setReady(false); setAnalysis(null); setNotes(["", ""]); setLoaded("");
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
    if (!a || !b) {setAnalyzing(false); return;}
    let active = true; setAnalyzing(true); setAnalysis(null);
    const timeout = setTimeout(() => {if(active){active=false;setAnalyzing(false);setMatch(false);setError("Loudness measurement is taking longer than expected. You can keep comparing without matching.");}},45000);
    Promise.all([aid, bid].map(trackId => invoke("analyze_loudness", {projectId: project.id, trackId})))
      .then(v => {if (active) setAnalysis(v);})
      .catch(e => {if (active) {setError("Loudness unavailable · " + errorText(e)); setMatch(false);}})
      .finally(() => {clearTimeout(timeout);if (active) setAnalyzing(false);});
    return () => {active = false;clearTimeout(timeout);};
  }, [aid, bid, project.id]);
  useEffect(() => {applyGains(state.current.side);}, [match, analysis]);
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
      const idleIndex = 1 - s.side, idle = audio.current[idleIndex];
      const expected = (x + (idleIndex ? s.offset : 0)) / 1000;
      if (!el.seeking && el.readyState >= 3 && idle && !idle.seeking && idle.readyState >= 3) {
        const correction = syncAdjustment(idle.currentTime - expected);
        idle.playbackRate = correction.rate;
        if (correction.seek) idle.currentTime = Math.max(0, expected);
      }
      if (s.loop && s.start != null && s.end > s.start && x >= s.end && !audio.current.some(node => node.seeking)) {
        audio.current.forEach((node,i) => {node.currentTime = (s.start + (i ? s.offset : 0)) / 1000;});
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
  async function selectSide(i) {
    const request = ++switchRequest.current;
    if (i === state.current.side || !ready) return;
    if (state.current.playing && chain.current) {
      const token = generation.current;
      try {await waitForSeek(audio.current[i]);} catch(e) {setError(errorText(e));return;}
      if (request !== switchRequest.current || token !== generation.current) return;
      audio.current[i].playbackRate = 1;
      state.current.side = i; setSide(i); applyGains(i);
    } else void playSide(i, pos.current, false);
  }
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
    if(value < bounds.start || value > bounds.end){setError("Choose a time within the shared audio.");return;}
    const n = Math.round(value);
    setError("");
    if (which === "start") {setStart(n); if (end != null && end - n < 250) {setEnd(null); setLoop(false);}}
    else {if (start == null || n - start < 250) {setError("Set a start at least 250 ms before the end."); return;} setEnd(n); setError("");}
  }
  if (!a || !b) return <div className="a6-content"><button onClick={onBack}>Back</button><p>These versions are no longer available.</p></div>;
  const active = side ? b : a;
  return <div className="a6-content">
    <div className="a6-top"><button className="a6-quiet" onClick={onBack}><ArrowLeft size={17}/> Back</button><span>{project.title}</span></div>
    <div className="a6-heading"><div><span className="a6-kicker">Compare versions</span><h2 id="a6-title">{a.title}</h2></div>
    </div>
    <div className="a6-pair">{[a,b].map((t,i) => <div key={i} className={"a6-version " + (side === i ? "selected" : "")}>
      <span className="a6-kicker">{i ? "B" : "A"} · {t.isCurrent ? "Current" : "Version"}</span>
      <select aria-label={"Version " + (i ? "B" : "A")} value={t.id} onChange={e => i ? setB(e.target.value) : setA(e.target.value)}>
        {candidates.filter(v => v.id !== (i ? aid : bid)).map(v => <option key={v.id} value={v.id}>{version(v)}</option>)}
      </select><small>{t.format} · {time(t.durationMs)}</small>{notes[i] && <p>{notes[i]}</p>}


    </div>)}</div>
    <section className="a6-surface">
      <div className="a6-transport"><div className="a6-segment">{[0,1].map(i => <button key={i} aria-pressed={side === i} onClick={() => selectSide(i)}>{i ? "B" : "A"}</button>)}</div>
        <button className="a6-play" aria-label={playing ? "Pause" : "Play"} disabled={!ready || !valid} onClick={toggle}>{playing ? <Pause weight="fill"/> : <Play weight="fill"/>}</button>
        <span className="a6-time">{time(position)} / {time(active.durationMs)}</span></div>
      <Wave track={active} position={position + (side ? offset : 0)} duration={active.durationMs}
        start={start == null ? 0 : start + (side ? offset : 0)} end={end == null ? 0 : end + (side ? offset : 0)}
        onSeek={v => void playSide(side, v - (side ? offset : 0), playing)}/>
      <div className="a6-tools">
        <button aria-expanded={passageOpen} onClick={() => {setPassageOpen(!passageOpen);setTiming(false);}}>{start != null && end != null ? time(start)+"–"+time(end) : "Passage"}</button>
        <button disabled={start == null || end == null} aria-pressed={loop} onClick={() => setLoop(!loop)}><Repeat size={16}/> Loop</button>
        <button disabled={analyzing || !currentGains} aria-pressed={match} onClick={() => setMatch(!match)}>{analyzing ? "Measuring loudness…" : "Match loudness"}</button>
        <button aria-expanded={timing} onClick={() => {setTiming(!timing);setPassageOpen(false);}}>Timing{offset ? " · "+(offset>0?"+":"")+offset+" ms" : ""}</button>
      </div>
      {passageOpen && <div className="a6-adjustments" role="group" aria-label="Passage boundaries">
        <div className="a6-boundary-control"><TimecodeField label="Start" value={start ?? bounds.start} onChange={v => setBoundary("start", v)} onError={setError}/>
        <button className="a6-playhead-set" aria-label="Set start at playhead" title="Set passage start to the playhead" onClick={() => setBoundary("start", pos.current)}><CrosshairSimple size={14}/></button></div>
        <div className="a6-boundary-control"><TimecodeField label="End" value={end ?? bounds.end} onChange={v => {if(start==null)setStart(bounds.start);const n=clamp(v,bounds.start,bounds.end);if(n-(start??bounds.start)<250){setError("Choose a passage at least 0.25 seconds long.");return;}setEnd(n);setError("");}} onError={setError}/>
        <button className="a6-playhead-set" aria-label="Set end at playhead" title="Set passage end to the playhead" onClick={() => {if(start==null){setStart(bounds.start);if(pos.current-bounds.start>=250){setEnd(Math.round(pos.current));setError("");}else setError("Move the playhead past the start first.");}else setBoundary("end",pos.current);}}><CrosshairSimple size={14}/></button></div>
        <button className="a6-adjustment-reset" aria-label="Reset passage" title="Reset passage" disabled={start==null && end==null} onClick={() => {setStart(null);setEnd(null);setLoop(false);setError("");}}><ArrowCounterClockwise size={14}/></button>
      </div>}
      {timing && <div className="a6-adjustments" role="group" aria-label="Timing offset">
        <span className="a6-adjustment-caption" title="Positive values start later in B’s file. Negative values start earlier.">B offset</span>
        <div className="a6-timing-stepper"><button aria-label="Move B back 10 milliseconds" onClick={() => changeOffset(offset-10)}>−10</button>
        <label className="a6-offset-field"><input aria-label="B offset in milliseconds" type="number" step="10" value={offset} onChange={e => changeOffset(e.target.value)}/><span>ms</span></label>
        <button aria-label="Move B forward 10 milliseconds" onClick={() => changeOffset(offset+10)}>+10</button></div>
        <button className="a6-adjustment-reset" aria-label="Reset timing" title="Reset timing" disabled={!offset} onClick={() => changeOffset(0)}><ArrowCounterClockwise size={14}/></button>
      </div>}
      {match && currentGains && <small>Track gain · A {currentGains[0].toFixed(1)} dB · B {currentGains[1].toFixed(1)} dB</small>}
      {!valid && <p role="alert">No shared audio at this offset. Reset Timing or choose another version.</p>}
    </section>
    <div className="a6-tools a6-console-footer"><button className="a6-primary" disabled={active.isCurrent} onClick={() => onPromote(active)}><Check size={17}/>{active.isCurrent ? "Current version" : "Make current"}</button><button onClick={() => {halt();onMoment?.(active, Math.round((start ?? pos.current) + (side ? offset : 0)), start != null && end != null ? end + (side ? offset : 0) : null);}}><Waveform size={16}/> Add Moment</button></div>
    {error && <p className="a6-error" role="alert">{error}</p>}
    {[a,b].map((t,i) => <audio key={t.id} ref={el => {audio.current[i] = el;}} crossOrigin="anonymous" preload="auto" src={convertFileSrc(t.managedFilePath)}/>)}
  </div>;
}

function PassageEditor({ project, track, initial, onDone, onBack }) {
  const [start, setStart] = useState(formatTimecode(initial.startMs)), [end, setEnd] = useState(initial.endMs == null ? "" : formatTimecode(initial.endMs));
  const [state, setState] = useState(initial.state || "change"), [text, setText] = useState(initial.text || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function saveMoment() {
    if (busy || !text.trim()) return;
    const startMs = parseTimecode(start), endMs = end.trim() ? parseTimecode(end) : null;
    if (startMs == null || startMs < 0 || startMs > track.durationMs || (end.trim() && (endMs == null || endMs <= startMs || endMs > track.durationMs))) {setError("Choose a valid time within this version. A passage must end after it starts.");return;}
    setBusy(true); setError("");
    try {
      await invoke("save_passage", {projectId:project.id, trackId:track.id, momentId:initial.momentId || null,
        startMs, endMs, state,text,confirmed:true});
      await onDone(); onBack();
    } catch(e) {setError(errorText(e));} finally {setBusy(false);}
  }
  return <form className="a6-content a6-moment-composer" onSubmit={e => {e.preventDefault();void saveMoment();}}><div className="a6-heading"><div><span className="a6-kicker">{track.title} · {version(track)}</span>
    <h2 id="a6-title">{initial.momentId ? "Edit passage" : "Add Moment"}</h2></div></div>
    <div className="a6-moment-times"><label>Time<input aria-label="Moment time" value={start} onChange={e => setStart(e.target.value)} placeholder="0:00.000"/></label><label>End <small>Optional passage</small><input aria-label="Passage end" value={end} onChange={e => setEnd(e.target.value)} placeholder="—"/></label></div>
    <div className="moment-state-picker" role="group" aria-label="Moment decision">{["keep","change","question","idea"].map(v => <button type="button" key={v} aria-pressed={state === v} className={state === v ? "is-active" : ""} onClick={() => setState(v)}>{v[0].toUpperCase()+v.slice(1)}</button>)}</div>
    <label className="a6-field">Note<textarea autoFocus rows={3} value={text} maxLength={10000} onChange={e => setText(e.target.value)} placeholder="What do you hear?"/></label>
    {error && <p role="alert" className="a6-error">{error}</p>}
    <footer className="a6-footer"><button className="a6-quiet" type="button" disabled={busy} onClick={onBack}>Cancel</button>
      <button className="a6-primary" type="submit" disabled={busy || !text.trim()}>{busy ? "Saving…" : "Save Moment"}</button></footer>
  </form>;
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
    <div className="a6-heading"><div><h2 id="a6-title">Review</h2>
      <p>{pass?.status==="active" ? (pass.visited?.length || 0)+" of "+pass.queue.length+" visited · Pinned versions" : "Work through the decisions on your current mixes."}</p></div>
      {pass?.status === "active" && <div className="a6-tools"><button className="a6-quiet" onClick={onBack} disabled={busy}>Pause review</button><button className="a6-quiet" onClick={finish} disabled={busy}>Finish review</button></div>}</div>
    {(!pass || pass.status === "finished") && <>
      {pass?.status === "finished" && <section className="a6-surface"><h3>Review complete</h3><p>{pass.visited?.length || 0} moments visited · {Object.values(pass.outcomes || {}).filter(v=>v==="resolve").length} resolved</p><details className="a6-summary-details"><summary>Show decisions</summary><div className="a6-summary">{pass.queue?.map((r,i)=><p key={r.momentId}><strong>{r.song}</strong> · {time(r.startMs)}<br/>{r.text}<br/><small>{pass.outcomes?.[i] || "Unvisited"}</small></p>)}</div></details>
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

export function AlphaWorkspace({ inline = false, mode, project, projects, track, other, passage, paths, originGroup, onClose, onReload, onPromote }) {
  const [stack, setStack] = useState([]), [view, setView] = useState({mode,track,other,passage});
  const [notice, setNotice] = useState("");
  const busyRef=useRef(false);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 3200);
    return () => clearTimeout(timeout);
  }, [notice]);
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
  const Frame = inline ? InlineFrame : DialogFrame;
  return <Frame titleId="a6-title" onClose={back} className={"a6-dialog a6-" + view.mode} dismissOnBackdrop={false}>
    {view.mode === "compare" && <Compare key={view.track.id+view.other.id} project={currentProject} initialA={liveTrack} initialB={liveOther}
      passage={view.passage} onBack={back} onPromote={promote} onMoment={(t,s,e) => edit(t,{startMs:s,endMs:e})}/>}
    {view.mode === "review" && <Review project={currentProject} onBack={back} onCompare={compare} onEdit={edit} onDone={onReload}/>}
    {view.mode === "edit" && <PassageEditor project={currentProject} track={liveTrack} initial={view.passage} onDone={() => onReload(currentProject.id)} onBack={back}/>}
    {notice && <p className="a6-status a6-workspace-notice" role="status">{notice}</p>}
  </Frame>;
}

function InlineFrame({children}) {return <section className="a6-inline">{children}</section>;}
