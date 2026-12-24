import React, {useEffect, useRef, useState} from 'react';
import {ArrowRight} from '@phosphor-icons/react';
import {DialogFrame} from './DialogFrame.jsx';
import {OnboardingAmbient} from './OnboardingAmbient.jsx';
import './cinematic-welcome.css';

export function CinematicWelcome({mode,projects=[],skipIntro=false,onIntroComplete,onClose,children}) {
  const [intro,setIntro]=useState(!skipIntro);
  const contentRef=useRef(null);
  useEffect(()=>{if(!intro){const heading=contentRef.current?.querySelector(mode === "welcome" ? "#welcome-title" : "#whats-new-title");if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}},[intro]);
  const [departing,setDeparting]=useState(false);
  const transitionRef=useRef(null);
  useEffect(()=>()=>clearTimeout(transitionRef.current),[]);
  function enter(){
    if(departing)return;
    const finish=()=>{setIntro(false);setDeparting(false);onIntroComplete?.();};
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
    setDeparting(true);transitionRef.current=setTimeout(finish,850);
  }
  return <DialogFrame titleId={intro?'opal-intro-title':mode==='welcome'?'welcome-title':'whats-new-title'} onClose={onClose}
    dismissOnBackdrop={false} className={`cinematic-welcome ${intro?'cinematic-intro':mode==='welcome'?'onboarding-dialog':'whats-new-dialog'}`} backdrop={<OnboardingAmbient/>}>
    {intro?<div className={`opal-intro ${departing ? "is-departing" : ""}`}>
      <span className="opal-intro-edition">OPAL · {mode==='welcome'?'Your music, in progress':'Alpha 6'}</span>
      <div className="opal-emblem-stage" aria-hidden="true"><div className="opal-emblem-halo"/><div className="opal-emblem-orbit"/><div className="opal-emblem-volume"><img className="opal-emblem-depth" src="/opal-mark.png" alt=""/><img className="opal-emblem-face" src="/opal-mark.png" alt=""/></div><div className="opal-emblem-reflection"/></div>
      <div className="opal-glass-sculpture" aria-hidden="true">
        {[1,0,2].map((projectIndex,i)=>{
          const project=projects[projectIndex];
          const defaults=[{title:"First light",artwork:"/artwork/slow-light.png"},{title:"Your next idea",artwork:"/artwork/opal-default-cover.png"},{title:"After hours",artwork:"/artwork/night-bloom.png"}];
          const item=project || defaults[i];
          return <div className={`opal-intro-sleeve ${["sleeve-left","sleeve-center","sleeve-right"][i]}`} key={i}>
            <div className="opal-intro-cover"><img src={item.artwork} alt="" onError={e=>{e.currentTarget.onerror=null;e.currentTarget.src="/artwork/opal-default-cover.png";}}/></div>
            <div className="opal-intro-sleeve-meta"><strong>{item.title}</strong><small>{project ? `${project.count} ${project.count===1?"track":"tracks"}` : "A space for your music"}</small></div>
          </div>;
        })}
      </div>
      <div className="opal-intro-copy"><span className="opal-intro-overline">A space to hear it differently</span>
        <h2 id="opal-intro-title">Hear the next<br/>version of you.</h2><p>Your music. A clearer perspective.</p></div>
      <button className="opal-intro-enter" type="button" disabled={departing} onClick={enter}>Continue <ArrowRight size={16}/></button>
      <span className="opal-intro-credit">Made with intention. By packrunnersaif.</span>
    </div>:<div ref={contentRef} className="opal-experience-content">{children}</div>}
  </DialogFrame>;
}
