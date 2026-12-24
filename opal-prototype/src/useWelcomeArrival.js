import {useLayoutEffect,useRef,useState} from 'react';
import {createWelcomeArrival} from './welcome-arrival.js';
import './welcome-arrival.css';
export function useWelcomeArrival(open) {
  const [phase,setPhase]=useState('idle'),controller=useRef(null);
  useLayoutEffect(()=>{
    controller.current=createWelcomeArrival({setPhase,requestFrame:fn=>window.requestAnimationFrame(fn),cancelFrame:id=>window.cancelAnimationFrame(id),setTimer:(fn,ms)=>window.setTimeout(fn,ms),clearTimer:id=>window.clearTimeout(id),reducedMotion:()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches});
    return()=>controller.current.dispose();
  },[]);
  useLayoutEffect(()=>controller.current.update(open),[open]);
  return phase==='idle'?undefined:phase;
}
