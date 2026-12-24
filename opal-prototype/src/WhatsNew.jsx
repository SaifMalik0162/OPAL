import React from "react";
import { ArrowsLeftRight, Check, Headphones, Play, Repeat, SlidersHorizontal, Sparkle, Wrench } from "@phosphor-icons/react";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.6",
  label: "Alpha 6",
  summary: "Compare versions, capture moments, and review your mixes.",
};
const highlights = [
  {Icon:ArrowsLeftRight,title:"Compare versions",detail:"Switch seamlessly between versions, loop sections, adjust timing, and match loudness."},
  {Icon:Headphones,title:"Moments & Review",detail:"Keep timestamped notes in a dedicated Moments panel, then review, resolve, and pick up where you left off."},
  {Icon:SlidersHorizontal,title:"Track workspace & credits",detail:"Manage versions, key, and BPM, with editable track details and optional artist credits for tracks and projects."},
  {Icon:Sparkle,title:"Refreshed welcome",detail:"A new animated introduction with a refreshed welcome experience."},
  {Icon:Wrench,title:"Bug fixes & improvements",detail:"Simpler imports, smoother playback, consistent theme colors, and refined layouts throughout."},
];

function ReleasePreview() {
  return <div className="whats-new-art-panel" aria-hidden="true"><div className="whats-new-profile-preview">
    <div className="release-compare a6-content">
      <span className="a6-kicker">Listening workspace</span><h2>Compare</h2>
      <div className="a6-pair">{["Mix 04", "Mix 05"].map((name, i) => <div key={name} className={"a6-version " + (!i ? "selected" : "")}>
        <span className="a6-kicker">{i ? "B" : "A"}</span><strong>{name}</strong>
      </div>)}</div>
      <div className="a6-surface"><div className="a6-transport"><span className="release-compare-switch">A / B</span><Play size={15} weight="fill"/></div>
        <svg className="release-compare-wave" viewBox="0 0 240 42" preserveAspectRatio="none">
          {Array.from({length: 60}, (_, i) => {const h = 4 + 30 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * .19));
            return <rect key={i} x={i * 4 + 1} y={(42 - h) / 2} width="2" height={h} rx="1"/>;})}
        </svg><span className="release-compare-loop"><Repeat size={12}/> Loop</span>
      </div>
      <span className="release-compare-current"><Check size={13}/> Make current</span>
    </div>
    <div className="release-moments">
      <div className="release-moments-heading"><strong>Moments</strong><span><Headphones size={11}/>Review</span></div>
      {[{time:"0:42",note:"Bring the vocal down",state:"Change",tone:"change"},{time:"1:18",note:"Keep this take",state:"Keep",tone:"keep"}].map(moment=><div className="release-moment-row" key={moment.time}>
        <span className="release-moment-time"><Play size={9} weight="fill"/>{moment.time}</span>
        <span className="release-moment-note"><strong>{moment.note}</strong><small className={"release-moment-state is-"+moment.tone}>{moment.state}</small></span>
      </div>)}
    </div>
  </div></div>;
}
export function WhatsNew({onClose}) {
  return <div className="whats-new-layout"><ReleasePreview/><div className="whats-new-copy">
    <span className="whats-new-kicker">What’s new</span><h2 id="whats-new-title"><em>{WHATS_NEW_RELEASE.label}</em></h2>
    <p className="whats-new-summary">{WHATS_NEW_RELEASE.summary}</p>
    <ul className="whats-new-highlights">{highlights.map(({Icon,title,detail})=><li key={title}>
      <span className="whats-new-icon"><Icon size={17}/></span><span><strong>{title}</strong><small>{detail}</small></span>
    </li>)}</ul><footer className="whats-new-footer"><button type="button" className="button button-primary" onClick={onClose}>Done</button></footer>
  </div></div>;
}
