import React,{useEffect,useRef,useState} from 'react';
import {invoke,convertFileSrc} from '@tauri-apps/api/core';
import {save} from '@tauri-apps/plugin-dialog';
import {ArrowLeft,ArrowRight,ArrowCounterClockwise,Check,DotsThree,Headphones,ListBullets,Pause,Play,Repeat,ArrowsLeftRight} from '@phosphor-icons/react';
import {time,summary} from './logic.js';
import {reviewCounts,reviewContext,reviewLoopAvailable,resetReviewPlayback} from './review-journey.js';
import './review-journey.css';
const message=e=>e instanceof Error?e.message:String(e);
const local=t=>t?.source?.kind==='local' && !!t.managedFilePath;
export function ReviewEntry({project,onOpen,onAdd,disabled,moments=false,compact=false}) {
  const [data,setData]=useState(null);
  useEffect(()=>{if(moments)return;let live=true;invoke('get_review',{projectId:project.id}).then(r=>{if(live)setData(r);}).catch(()=>{if(live)setData(null);});return()=>{live=false;};},[project,moments]);
  const active=data?.pass?.status==='active' && data.pass.queue?.length>0, counts=reviewCounts(data?.pass);
  const queue=moments?project.tracks.filter(t=>t.isCurrent && local(t)).flatMap(t=>(t.moments||[]).filter(m=>!m.isResolved).map(m=>({...m,trackId:t.id}))):data?.queue || [], tracks=new Set(queue.map(i=>i.trackId)).size;
  if(compact)return <button className="button button-primary moments-review-button" disabled={disabled || (!active && data && !queue.length)} onClick={onOpen}><Headphones size={15}/>{active?'Continue review':'Review'}</button>;
  return <div className="review-entry"><div><Headphones size={18}/><span>{!moments && active?`${counts.reviewed} of ${counts.total} reviewed`:(moments || data)?`${queue.length} open ${queue.length===1?'moment':'moments'}${tracks?` across ${tracks} ${tracks===1?'track':'tracks'}`:''}`:'Notes & Moments'}</span></div><button className="button button-ghost" disabled={disabled} onClick={!moments && data && !active && !queue.length?onAdd:onOpen}>{moments?'Moments':data && !active && !queue.length?'Add moment':active?'Continue review':'Review moments'}<ArrowRight size={14}/></button></div>;
}
export function ReviewJourney({project,onBack,onCompare,onEdit,onDone,Wave}) {
  const [audioFailed,setAudioFailed]=useState(false),[retry,setRetry]=useState(0);
  const [pass,setPass]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [list,setList]=useState(false),[menu,setMenu]=useState(false),[follow,setFollow]=useState(false),[text,setText]=useState(''),[changed,setChanged]=useState(false);
  const [playing,setPlaying]=useState(false),[position,setPosition]=useState(0),[loop,setLoop]=useState(false),[undo,setUndo]=useState(false);
  const lock=useRef(false),audio=useRef(null),heading=useRef(null);
  const item=pass?.queue?.[pass.cursor],track=project.tracks.find(t=>t.id===item?.trackId);
  const current=project.tracks.find(t=>t.isCurrent && (t.groupId||t.id)===(track?.groupId||track?.id));
  const alternatives=project.tracks.filter(t=>local(t) && t.id!==track?.id && (t.groupId||t.id)===(track?.groupId||track?.id));
  const canLoop=reviewLoopAvailable(item,track?.durationMs);
  const looping=loop && canLoop;
  const counts=reviewCounts(pass),[contextStart,contextEnd]=reviewContext(item,track?.durationMs,looping);
  const canListen=!audioFailed && local(track) && !item?.unavailable && item?.timing!=='outOfRange';
  useEffect(()=>{let live=true;
    (async()=>{try{const r=await invoke('get_review',{projectId:project.id});if(!live)return;let p=r.pass;
      if((!p || p.status==='finished' || !p.queue?.length) && r.queue.length)p=await invoke('start_review',{projectId:project.id,includeAnnotations:true});
      if(live){setPass(p?.queue?.length?p:null);setChanged(r.projectChanged);}
    }catch(e){if(live)setError(message(e));}finally{if(live)setLoading(false);}})();
    return()=>{live=false;audio.current?.pause();};
  },[project.id,retry]);
  useEffect(()=>{audio.current?.pause();if(audio.current?.readyState)audio.current.currentTime=contextStart/1000;setPlaying(false);setLoop(false);setAudioFailed(false);setPosition(contextStart);setFollow(false);setText('');heading.current?.focus({preventScroll:true});},[item?.momentId,item?.startMs]);
  useEffect(()=>{if(!canLoop)setLoop(false);},[canLoop]);
  useEffect(()=>{if(!undo)return;const id=setTimeout(()=>setUndo(false),8000);return()=>clearTimeout(id);},[undo,pass?.undo?.index]);
  async function perform(task){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{return await task();}catch(e){setError(message(e));}finally{lock.current=false;setBusy(false);}}
  function stop(){audio.current?.pause();setPlaying(false);}
  async function action(name,index=pass?.cursor,note){return perform(async()=>{
    if(name!=='played')stop();
    const p=await invoke('review_action',{projectId:project.id,passId:pass.id,index,action:name,text:note || null});setPass(p);
    if(['resolve','open','skip'].includes(name))setUndo(true);
    if(name==='undo')setUndo(false);
    if(name==='followup'){setFollow(false);setText('');}
    if(!['visit','played'].includes(name))await onDone(project.id);
    return p;
  });}
  async function play(){const el=audio.current;if(!el)return;if(playing){setPosition(resetReviewPlayback(el,contextStart));setPlaying(false);return;}
    if(el.currentTime*1000<contextStart || el.currentTime*1000>=contextEnd)el.currentTime=contextStart/1000;
    try{await el.play();setPlaying(true);void action('played');}catch(e){setError(message(e));}}
  async function finish(){await perform(async()=>{stop();const p=await invoke('finish_review',{projectId:project.id,passId:pass.id});setPass(p);});}
  async function refresh(){await perform(async()=>{setPass(await invoke('update_review_queue',{projectId:project.id,passId:pass.id,filter:pass.filter||'decisions',refresh:true}));setChanged(false);});}
  async function exportPass(copy){await perform(async()=>{const body=summary(pass);if(copy){await navigator.clipboard.writeText(body);setMenu(false);return;}
    const path=await save({defaultPath:`${project.title} review.md`,filters:[{name:'Markdown',extensions:['md']}]});if(path)await invoke('export_review_summary',{path,body});setMenu(false);});}
  const add=()=>{const t=project.tracks.find(t=>t.isCurrent && local(t));if(t)onEdit(t,{startMs:0});else onBack();};
  if(loading)return <div className="review-journey review-loading" role="status">Opening review…</div>;
  return <div className="a6-content review-journey">
    <header className="review-top"><div><span className="a6-kicker">{project.title}</span><h2 id="a6-title">Review</h2></div></header><nav className="review-control-rail" aria-label="Review controls">
      {pass?.status==='active' && <button type="button" disabled={busy} onClick={()=>{stop();onBack();}}><ArrowLeft size={14}/>Moments</button>}
      <span className="review-rail-spacer"/>
      {pass?.status==='active' && <button aria-expanded={list} onClick={()=>setList(v=>!v)}><ListBullets size={15}/>Queue</button>}
      {pass && <details className="review-menu" open={menu} onToggle={e=>setMenu(e.currentTarget.open)}><summary aria-label="Review options"><DotsThree size={22}/></summary><div>
        {pass.status==='active' && <><button disabled={busy} onClick={()=>{setMenu(false);void action('skip');}}>Skip this moment</button><button disabled={busy} onClick={finish}>Finish review</button><button disabled={busy} onClick={()=>{setFollow(v=>!v);setMenu(false);}}>Add follow-up</button><button disabled={busy || !track} onClick={()=>{stop();onEdit(track,item);}}>Edit timing</button></>}
        <button disabled={busy} onClick={()=>exportPass(true)}>Copy summary</button><button disabled={busy} onClick={()=>exportPass(false)}>Export Markdown</button>
      </div></details>}
    </nav>
    {error && <div className="review-alert" role="alert">{error}<button disabled={busy} onClick={()=>{setAudioFailed(false);if(pass?.status==='active')void action('refresh');else if(pass)setError('');else{setLoading(true);setRetry(v=>v+1);}}}>Try again</button></div>}
    {undo && <div className="review-undo" role="status">Decision saved<button disabled={busy} onClick={()=>action('undo',pass.undo.index)}><ArrowCounterClockwise size={14}/>Undo</button></div>}
    {(!pass || pass.status==='finished')?<section className="review-complete">
      <span className="review-complete-icon"><Check size={26}/></span><h3>{pass?'Review complete':'No open moments'}</h3>
      {pass?<><p>{counts.reviewed} reviewed · {counts.resolved} resolved · {counts.total-counts.resolved} still open{counts.skipped?` · ${counts.skipped} skipped`:''}</p>{counts.total>counts.reviewed && <small>{counts.total-counts.reviewed} not reviewed</small>}</>:<p>Add a moment while listening.</p>}
      <button className="a6-primary" onClick={pass?()=>onBack({remaining:true}):add}>{pass?'Back to moments':'Add a moment'}<ArrowRight size={15}/></button>
      {pass && <details className="review-completion-details"><summary>View decisions</summary>{pass.queue.map((r,i)=><div key={r.momentId}><span><strong>{r.song}</strong><small>{time(r.startMs)} · {r.text || r.state}</small></span><span>{({resolve:'Resolved',open:'Still open',skip:'Skipped'})[pass.outcomes[i]] || 'Not reviewed'}</span></div>)}</details>}
    </section>:<>
      <div className="review-progress"><span>{counts.reviewed} of {counts.total} reviewed</span><progress value={counts.reviewed} max={Math.max(1,counts.total)} aria-label="Review progress"/></div>
      {list && <nav className="review-queue" aria-label="Review queue">{pass.queue.map((r,i)=><button key={r.momentId} disabled={busy} aria-current={i===pass.cursor?'step':undefined} onClick={()=>action('visit',i)}><span className="review-queue-copy"><strong title={r.song}>{r.song}</strong><small>{time(r.startMs)} · {r.version}{pass.outcomes[i]?` · ${({resolve:'Resolved',open:'Open',skip:'Skipped'})[pass.outcomes[i]] || 'Open'}`:''}</small></span><small className="review-queue-type moment-tone" data-state={r.state}>{r.state}</small></button>)}</nav>}
      {changed && <div className="review-alert">New moments available<button disabled={busy} onClick={refresh}>Add to review</button></div>}
      {item && <section className="review-console" aria-busy={busy}>
        <div className="review-track"><img src={project.artwork} alt=""/><div><strong>{item.song}</strong><small>{item.version} · {time(item.startMs)}{item.endMs!=null?`–${time(item.endMs)}`:''}</small></div><span className={`review-kind state-${item.state}`}>{item.state}</span></div>
        {current && current.id!==track.id && <div className="review-version-note">Reviewing {item.version} · Current: {current.versionName || 'Original'}{local(current) && <button disabled={busy} onClick={()=>{stop();onCompare(track,current,item);}}>Compare</button>}</div>}
        <h3 ref={heading} tabIndex={-1} className="review-moment-text">{item.text || `${item.state.charAt(0).toUpperCase()+item.state.slice(1)} · ${time(item.startMs)}`}</h3>
        {(item.stale || (item.timing!=='original' && item.timing!=='confirmed')) && <div className="review-alert">{item.stale?'This moment changed since review started.':'Confirm this moment’s timing before resolving.'}<button disabled={busy} onClick={()=>item.stale?action('refresh'):onEdit(track,item)}>{item.stale?'Refresh moment':'Check timing'}</button></div>}
        {canListen?<><Wave track={track} position={position} duration={track.durationMs} start={item.startMs} end={item.endMs || item.startMs} onSeek={v=>{if(audio.current){audio.current.currentTime=v/1000;setPosition(v);}}}/>
          <audio key={track.id} ref={audio} src={convertFileSrc(track.managedFilePath)} preload="metadata" onLoadedMetadata={()=>{if(audio.current)audio.current.currentTime=contextStart/1000;}} onTimeUpdate={()=>{const el=audio.current;if(!el)return;if(el.currentTime*1000>=contextEnd && playing){if(looping)el.currentTime=contextStart/1000;else stop();}setPosition(el.currentTime*1000);}} onEnded={()=>{if(looping && audio.current){audio.current.currentTime=contextStart/1000;void audio.current.play().catch(e=>{stop();setError(message(e));});}else stop();}} onError={()=>{stop();setAudioFailed(true);setError('This audio file is unavailable. You can skip this moment and continue.');}}/>
          <div className="review-transport"><button className="a6-play" disabled={busy} aria-label={playing?'Pause passage':'Play passage'} onClick={play}>{playing?<Pause weight="fill"/>:<Play weight="fill"/>}</button><span>{time(position)} / {time(track.durationMs)}</span><button disabled={!canLoop || busy} aria-pressed={looping} onClick={()=>setLoop(v=>!v)} aria-label="Loop passage" title={canLoop?"Loop marked passage":"Set an end time to loop this moment"}><Repeat size={17}/></button>{alternatives.length>0 && <button disabled={busy} onClick={()=>{stop();onCompare(track,null,item);}}><ArrowsLeftRight size={16}/>Compare</button>}</div>
        </>:<div className="review-alert">{item.timing==='outOfRange'?'This timestamp is outside the audio.':'This moment’s audio is unavailable.'}{track && !item.unavailable && <button onClick={()=>onEdit(track,item)}>Correct timing</button>}</div>}
        {follow && <form className="review-follow" onSubmit={e=>{e.preventDefault();void action('followup',pass.cursor,text);}}><label>Follow-up<textarea autoFocus value={text} maxLength={10000} onChange={e=>setText(e.target.value)} placeholder="What still needs attention?"/></label><div><button type="button" onClick={()=>setFollow(false)}>Cancel</button><button className="a6-primary" disabled={busy || !text.trim()}>Save follow-up</button></div></form>}
        <footer className="review-decisions">{!canListen && <button disabled={busy} className="a6-quiet" onClick={()=>action('skip')}>Skip unavailable</button>}<div><button disabled={busy || !canListen || item.stale} onClick={()=>action('open')}>Keep open</button><button className="a6-primary" disabled={busy || !canListen || item.stale || !['original','confirmed'].includes(item.timing)} onClick={()=>action(item.resolved?'open':'resolve')}><Check size={16}/>{item.resolved?'Reopen':'Resolve'}</button></div></footer>
      </section>}
    </>}
  </div>;
}
