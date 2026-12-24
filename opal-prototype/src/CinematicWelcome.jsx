import React, {useEffect, useRef, useState} from 'react';
import {ArrowRight} from '@phosphor-icons/react';
import {DialogFrame} from './DialogFrame.jsx';
import {OnboardingAmbient} from './OnboardingAmbient.jsx';
import './cinematic-welcome.css';

export function CinematicWelcome({mode,projects=[],skipIntro=false,onIntroComplete,onClose,children}) {
  const [intro,setIntro]=useState(!skipIntro);
  const [splash,setSplash]=useState(!skipIntro && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [departing,setDeparting]=useState(false);
  const contentRef=useRef(null), transitionRef=useRef(null), arrivalRef=useRef(null);
  useEffect(()=>{if(intro && !splash){const heading=arrivalRef.current?.querySelector("h2");if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}},[splash,intro]);
  useEffect(()=>{
    if(!splash)return;
    const timer=setTimeout(()=>setSplash(false),1900);
    return ()=>clearTimeout(timer);
  },[splash]);
  useEffect(()=>()=>clearTimeout(transitionRef.current),[]);
  useEffect(()=>{
    if(!intro){const heading=contentRef.current?.querySelector(mode==='welcome'?'#welcome-title':'#whats-new-title');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}
  },[intro]);
  function enter(){
    if(departing)return;
    const finish=()=>{setIntro(false);setDeparting(false);onIntroComplete?.();};
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
    setDeparting(true);transitionRef.current=setTimeout(finish,400);
  }
  const fallback=[
    {title:'First light',artwork:'/artwork/slow-light.png'},
    {title:'Night bloom',artwork:'/artwork/night-bloom.png'},
    {title:'Your next project',artwork:'/artwork/opal-default-cover.png'},
    {title:'Veil atlas',artwork:'/artwork/veil-atlas.png'},
    {title:'After hours',artwork:'/artwork/slow-light.png'},
  ];
  return <DialogFrame titleId={intro?'opal-intro-title':mode==='welcome'?'welcome-title':'whats-new-title'} onClose={onClose}
    dismissOnBackdrop={false} className={`cinematic-welcome ${intro?'cinematic-intro':mode==='welcome'?'onboarding-dialog':'whats-new-dialog'}`} backdrop={<OnboardingAmbient/>}>
    {intro?<div className={`opal-arrival ${splash?'is-opening':''} ${departing?'is-leaving':''}`}>
      {splash && <div className="opal-launch-mark" aria-hidden="true"><div/><img src="/opal-mark.png" alt=""/></div>}
      <div ref={arrivalRef} className="opal-arrival-content" aria-hidden={splash || undefined} inert={splash || undefined}>
        <div className="opal-arrival-brand"><img src="/opal-mark.png" alt=""/><span>OPAL</span></div>
        <div className="opal-arrival-carousel" aria-hidden="true">{[3,1,0,2,4].map((index,i)=>{
          const item=projects[index] || fallback[i];
          return <div className={`opal-arrival-card arrival-card-${i}`} key={i}><div className="opal-arrival-art"><img src={item.artwork} alt="" onError={e=>{e.currentTarget.onerror=null;e.currentTarget.src='/artwork/opal-default-cover.png';}}/></div><div className="opal-arrival-meta"><strong>{item.title}</strong><small>{projects[index]?`${item.count} ${item.count===1?'track':'tracks'}`:'Your music, in progress'}</small></div></div>;
        })}</div>
        <div className="opal-arrival-copy"><h2 id={splash?undefined:"opal-intro-title"}>{mode==='welcome'?'Welcome to OPAL.':'A new chapter for your music.'}</h2><p>{mode==='welcome'?'A home for every version.':'Compare, reflect, and find your next version.'}</p></div>
        <button className="opal-arrival-continue" type="button" disabled={departing} onClick={enter}>{mode==='welcome'?'Explore OPAL':'Explore Alpha 6'}<span><ArrowRight size={15}/></span></button>
      </div>
      {splash && <h2 className="opal-launch-title" id="opal-intro-title">OPAL</h2>}
    </div>:<div ref={contentRef} className="opal-experience-content">{children}</div>}
  </DialogFrame>;
}
