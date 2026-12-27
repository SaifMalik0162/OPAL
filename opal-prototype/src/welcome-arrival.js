// Coalesce welcome -> release-card handoffs before revealing the main interface.
export function createWelcomeArrival({setPhase,requestFrame,cancelFrame,setTimer,clearTimer,reducedMotion}) {
  let seen=false,first=null,second=null,timer=null;
  function cancel(){if(first!=null)cancelFrame(first);if(second!=null)cancelFrame(second);if(timer!=null)clearTimer(timer);first=second=timer=null;}
  return {
    update(open){
      cancel();
      if(open){seen=true;setPhase('waiting');return;}
      if(!seen)return;
      seen=false;
      // Never leave the library hidden while waiting for animation frames.
      setPhase('idle');
      if(reducedMotion())return;
      first=requestFrame(()=>{first=null;second=requestFrame(()=>{second=null;setPhase('arriving');timer=setTimer(()=>{timer=null;setPhase('idle');},1200);});});
    },
    dispose:cancel,
  };
}
