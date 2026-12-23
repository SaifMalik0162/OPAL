import test from "node:test";
import assert from "node:assert/strict";
import {overlap,gains,normalizeTitle,suggestGroup,summary} from "../src/alpha-six/logic.js";

test("comparison maps positive and negative offsets and rejects disjoint audio", () => {
  assert.deepEqual(overlap(10000,12000,2000),{start:0,end:10000});
  assert.deepEqual(overlap(10000,8000,-2000),{start:2000,end:10000});
  assert.ok(overlap(1000,1000,2000).end < 0);
});
test("matching attenuates both sides and respects peak headroom", () => {
  const a={lufs:-18,peak:-2}, b={lufs:-12,peak:0};
  const [ga,gb]=gains(a,b);
  assert.equal(a.lufs+ga,b.lufs+gb);
  assert.ok(ga<=0 && gb<=0 && a.peak+ga<=-1 && b.peak+gb<=-1);
  assert.equal(gains({lufs:-Infinity,peak:0},b),null);
});
test("suggestions preserve numbered songs and leave ambiguous titles for review", () => {
  assert.equal(normalizeTitle("Night Drive 2_mix_05.wav"),"night drive 2");
  const groups=[{id:"1",title:"Night Drive"},{id:"2",title:"Night Drive"}];
  assert.equal(suggestGroup({name:"Night Drive_mix_03.wav"},groups), "");
  assert.equal(suggestGroup({name:"Night Drive_mix_03.wav"},groups,"2"),"2");
  assert.equal(suggestGroup({name:"New.wav"},groups),"new");
});
test("summary distinguishes unvisited from resolved", () => {
  const result=summary({queue:[{song:"A",version:"V1",startMs:60000,text:"Vocal"},{song:"B",version:"V2",startMs:0,state:"change"}],outcomes:{0:"resolve"}});
  assert.match(result,/1 of 2/);assert.match(result,/1:00 · A \/ V1 · resolve/);assert.match(result,/unvisited/);
});
