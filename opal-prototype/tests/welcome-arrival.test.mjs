import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWelcomeArrival} from '../src/welcome-arrival.js';
function fixture(reduced=false){
  let id=0;const frames=new Map(),timers=new Map(),phases=[];
  const controller=createWelcomeArrival({setPhase:p=>phases.push(p),requestFrame:fn=>{frames.set(++id,fn);return id;},cancelFrame:i=>frames.delete(i),setTimer:fn=>{timers.set(++id,fn);return id;},clearTimer:i=>timers.delete(i),reducedMotion:()=>reduced});
  const frame=()=>{const batch=[...frames.values()];frames.clear();batch.forEach(fn=>fn());};
  return {controller,phases,frames,timers,frame};
}
test('ordinary launches never run the welcome arrival; explicit dismissal runs once',()=>{
  const f=fixture();f.controller.update(false);assert.deepEqual(f.phases,[]);
  f.controller.update(true);assert.deepEqual(f.phases,['waiting']);
  f.controller.update(false);f.frame();assert.deepEqual(f.phases,['waiting','idle']);
  f.frame();assert.deepEqual(f.phases,['waiting','idle','arriving']);
  for(const done of f.timers.values())done();assert.equal(f.phases.at(-1),'idle');
  f.controller.update(false);assert.equal(f.frames.size,0);
});
test('dropped animation frames cannot leave the library hidden after dismissal',()=>{
  const f=fixture();f.controller.update(true);f.controller.update(false);
  assert.equal(f.phases.at(-1),'idle');
  // No frame callbacks run, as when a WebView is suspended during relaunch.
  assert.equal(f.frames.size,1);
  f.controller.dispose();
  assert.equal(f.phases.at(-1),'idle');
});
test('welcome to release-card handoff cancels the intermediate reveal',()=>{
  const f=fixture();f.controller.update(true);f.controller.update(false);f.frame();
  f.controller.update(true);f.frame();assert.equal(f.phases.includes('arriving'),false);
  f.controller.update(false);f.frame();f.frame();assert.equal(f.phases.filter(p=>p==='arriving').length,1);
});
test('reduced motion skips choreography; disposal cancels callbacks',()=>{
  const reduced=fixture(true);reduced.controller.update(true);reduced.controller.update(false);
  assert.deepEqual(reduced.phases,['waiting','idle']);assert.equal(reduced.frames.size,0);
  const f=fixture();f.controller.update(true);f.controller.update(false);f.controller.dispose();
  f.frame();assert.equal(f.phases.includes('arriving'),false);assert.equal(f.timers.size,0);
});
