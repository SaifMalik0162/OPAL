import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syncAdjustment, waitForSeek} from '../src/alpha-six/sync.js';
test('small drift converges without repeated seeks in either direction', () => {
  for (const initial of [-.15,.15]) {
    let drift=initial;
    for(let i=0;i<600;i++) {const correction=syncAdjustment(drift);assert.equal(correction.seek,false);drift+=(correction.rate-1)/60;}
    assert.ok(Math.abs(drift)<.009);
  }
  assert.equal(syncAdjustment(.3).seek,false);
  assert.equal(syncAdjustment(-.3).seek,false);
});
test('seek readiness waits for completion and releases listeners', async () => {
  const el = new EventTarget(); el.seeking=true;
  let complete=false;
  const wait=waitForSeek(el).then(()=>{complete=true;});
  await Promise.resolve();assert.equal(complete,false);
  el.seeking=false;el.dispatchEvent(new Event('seeked'));await wait;
  assert.equal(complete,true);
  await waitForSeek(el);
});
