import {test} from 'node:test';import assert from 'node:assert/strict';
import {summary} from '../src/alpha-six/logic.js';
import {reviewCounts,reviewContext} from '../src/alpha-six/review-journey.js';
test('review progress counts decisions rather than visits, playback or follow-ups',()=>{assert.deepEqual(reviewCounts({queue:[{},{},{},{}],visited:[0,1,2,3],outcomes:{0:'resolve',1:'open',2:'skip',3:'followup'}}),{total:4,reviewed:3,resolved:1,open:1,skipped:1});});
test('Review plays from the captured timestamp to the track end; only Loop bounds a passage',()=>{
  assert.deepEqual(reviewContext({startMs:1000},10000),[1000,10000]);
  assert.deepEqual(reviewContext({startMs:5000,endMs:9000},10000),[5000,10000]);
  assert.deepEqual(reviewContext({startMs:5000,endMs:9000},10000,true),[5000,9000]);
  assert.deepEqual(reviewContext({startMs:5000},10000,true),[5000,10000]);
  assert.deepEqual(reviewContext({startMs:9000,endMs:12000},10000,true),[9000,10000]);
});

test('export reflects decisions even when every queue item was visited',()=>{const body=summary({queue:[{song:'One',version:'A',startMs:0},{song:'Two',version:'A',startMs:500}],visited:[0,1],outcomes:{0:'resolve'}});assert.match(body,/Partial review · Reviewed: 1 of 2/);assert.match(body,/Still open: 1/);assert.match(body,/Not reviewed: 1/);});
import {momentSections} from '../src/alpha-six/moments-panel.js';
test('Moments panel scopes current versions and keeps resolved history behind All',()=>{const p={tracks:[{id:'a',isCurrent:true,source:{kind:'local'},moments:[{id:'open',isResolved:false},{id:'done',isResolved:true}]},{id:'b',isCurrent:false,source:{kind:'local'},moments:[{id:'old',isResolved:false}]},{id:'c',isCurrent:true,source:{kind:'appleMusic'},moments:[{id:'provider'}]}]};assert.deepEqual(momentSections(p).map(s=>[s.track.id,s.moments.map(m=>m.id)]),[['a',['open']]]);assert.equal(momentSections(p,'current',true)[0].moments.length,2);assert.equal(momentSections(p,'b')[0].moments[0].id,'old');assert.deepEqual(momentSections(p,'missing'),[]);});
import {reviewLoopAvailable,resetReviewPlayback} from '../src/alpha-six/review-journey.js';
test('Loop requires a valid, explicit passage end within this version',()=>{
  assert.equal(reviewLoopAvailable({startMs:1000},10000),false);
  assert.equal(reviewLoopAvailable({startMs:1000,endMs:1000},10000),false);
  assert.equal(reviewLoopAvailable({startMs:1000,endMs:12000},10000),false);
  assert.equal(reviewLoopAvailable({startMs:1000,endMs:4000},10000),true);
});
test('pausing Review returns the audio and playhead to the captured moment',()=>{
  let paused=false;const audio={currentTime:80,pause(){paused=true;}};
  assert.equal(resetReviewPlayback(audio,10274),10274);
  assert.equal(paused,true);assert.equal(audio.currentTime,10.274);
});
