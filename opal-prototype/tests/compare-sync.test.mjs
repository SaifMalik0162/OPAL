import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BufferPair} from '../src/alpha-six/buffer-pair.js';
function fixture() {
  const sources=[];
  const ctx={currentTime:10,destination:{},createGain:()=>({gain:{value:0},connect(){}}),
    createBufferSource(){const node={connect(){},disconnect(){},stop(){this.stopped=true;},start(...args){this.started=args;}};sources.push(node);return node;},close:async()=>{}};
  const pair=new BufferPair(ctx);pair.buffers=[{},{}];return {pair,ctx,sources};
}
test('both versions start at precisely the same audio-clock time with their file offsets',()=>{
  const {pair,ctx,sources}=fixture();pair.start(32000,250,null);
  assert.deepEqual(sources.map(s=>s.started),[[10.025,32],[10.025,32.25]]);
  ctx.currentTime=11.025;assert.equal(Math.round(pair.position()),33000);
  // Gain selection is independent of source scheduling and does not restart either source.
  pair.nodes[0].gain.gain.value=0;pair.nodes[1].gain.gain.value=1;
  assert.equal(sources.length,2);assert.ok(sources.every(s=>!s.stopped));
});
test('both loops use corresponding sample positions and the same timeline',()=>{
  const {pair,ctx,sources}=fixture();pair.start(2000,-500,{start:1000,end:3000});
  assert.deepEqual(sources.map(s=>[s.loopStart,s.loopEnd]),[[1,3],[.5,2.5]]);
  ctx.currentTime=12.025;assert.equal(Math.round(pair.position()),2000);
  pair.configureLoop(null,null,-500);assert.ok(sources.every(s=>s.loop===false));
  ctx.currentTime+=.5;assert.equal(Math.round(pair.position()),2500);
});
test('pause and seek stop both sources and preserve one shared position',()=>{
  const {pair,ctx,sources}=fixture();pair.start(5000,0,null);ctx.currentTime=11.025;
  pair.stop();assert.equal(Math.round(pair.position()),6000);assert.ok(sources.every(s=>s.stopped));
  pair.start(10000,0,null);assert.equal(sources.length,4);
  assert.equal(sources[2].started[0],sources[3].started[0]);
  assert.equal(sources[2].started[1],10);assert.equal(sources[3].started[1],10);
});
