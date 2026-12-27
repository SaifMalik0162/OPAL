import React, {useEffect, useRef, useState} from 'react';
import {ArrowRight} from '@phosphor-icons/react';
import {DialogFrame} from './DialogFrame.jsx';
import {OnboardingAmbient} from './OnboardingAmbient.jsx';
import {WHATS_NEW_RELEASE} from './WhatsNew.jsx';
import './cinematic-welcome.css';

export function CinematicWelcome({mode,projects=[],skipIntro=false,onIntroComplete,onClose,children}) {
  const [intro,setIntro]=useState(!skipIntro);
  const [splash,setSplash]=useState(!skipIntro && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [departing,setDeparting]=useState(false),[exiting,setExiting]=useState(false);
  const exitRef=useRef(null),exitingRef=useRef(false);
  const contentRef=useRef(null), transitionRef=useRef(null), arrivalRef=useRef(null);
  useEffect(()=>{if(intro && !splash){const heading=arrivalRef.current?.querySelector("h2");if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}},[splash,intro]);
  useEffect(()=>{
    if(!splash)return;
    const timer=setTimeout(()=>setSplash(false),1900);
    return ()=>clearTimeout(timer);
  },[splash]);
  useEffect(()=>()=>{clearTimeout(transitionRef.current);clearTimeout(exitRef.current);},[]);
  useEffect(()=>{
    if(!intro){const heading=contentRef.current?.querySelector(mode==='welcome'?'#welcome-title':'#whats-new-title');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}}
  },[intro]);
  function enter(){
    if(departing)return;
    const finish=()=>{setIntro(false);setDeparting(false);onIntroComplete?.();};
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
    setDeparting(true);transitionRef.current=setTimeout(finish,400);
  }
  function leave(callback=onClose){
    if(exitingRef.current)return;
    exitingRef.current=true;
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){callback();return;}
    setExiting(true);exitRef.current=setTimeout(callback,340);
  }
  const presented=React.isValidElement(children)?React.cloneElement(children,{onClose:()=>leave(children.props.onClose || onClose),...(children.props.onEnter?{onEnter:()=>leave(children.props.onEnter)}:{})}):children;
  const samples=[
    {title:'Side A',file:'side-a',count:6},
    {title:'After Practice',file:'after-practice',count:4},
    {title:'Corner Store',file:'corner-store',count:3},
    {title:'Redline',file:'redline',count:1},
    {title:'Room Tone',file:'room-tone',count:8},
  ];
  return <DialogFrame titleId={intro?'opal-intro-title':mode==='welcome'?'welcome-title':'whats-new-title'} onClose={()=>leave()}
    dismissOnBackdrop={false} className={`cinematic-welcome ${exiting?'is-exiting ':''}${intro?'cinematic-intro':mode==='welcome'?'onboarding-dialog':'whats-new-dialog'}`} backdrop={<><OnboardingAmbient leaving={exiting}/>{splash && <div className="opal-window-launch" aria-hidden="true"><div className="opal-launch-mark"><div/><img src="/opal-mark.png" alt=""/></div></div>}</>}>
    {intro?<div className={`opal-arrival ${splash?'is-opening':''} ${departing?'is-leaving':''}`}>
      <div ref={arrivalRef} className="opal-arrival-content" aria-hidden={splash || undefined} inert={splash || undefined}>
        <div className="opal-arrival-brand"><img src="/opal-mark.png" alt=""/><span>OPAL</span></div>
        <div className="opal-arrival-carousel" aria-hidden="true">{samples.map((item,i)=>{
          return <div className={`opal-arrival-card arrival-card-${i}`} data-offset={i-2} key={item.file}><div className="opal-arrival-art"><img src={`/artwork/welcome/${item.file}.png`} alt="" onError={e=>{e.currentTarget.onerror=null;e.currentTarget.src='/artwork/opal-default-cover.png';}}/></div><div className="opal-arrival-meta"><strong>{item.title}</strong><small>{`${item.count} ${item.count===1?"track":"tracks"}`}</small></div></div>;
        })}</div>
        <div className="opal-arrival-copy"><h2 id={splash?undefined:"opal-intro-title"}>{mode==='welcome'?'Welcome to OPAL.':'A new chapter for your music.'}</h2><p>{mode==='welcome'?'A home for every version.':'Compare, reflect, and find your next version.'}</p></div>
        <button className="opal-arrival-continue" type="button" disabled={departing} onClick={enter}>{mode==='welcome'?'Explore OPAL':`Explore ${WHATS_NEW_RELEASE.label}`}<span><ArrowRight size={15}/></span></button>
      </div>
      {splash && <h2 className="opal-launch-title" id="opal-intro-title">OPAL</h2>}
    </div>:<div ref={contentRef} className="opal-experience-content" inert={exiting || undefined}>{presented}</div>}
  </DialogFrame>;
}
