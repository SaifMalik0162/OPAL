import React from "react";
import { ArrowsLeftRight, Check, Headphones, Play, Repeat, SlidersHorizontal, Sparkle, Wrench } from "@phosphor-icons/react";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.6",
  label: "Alpha 6",
  summary: "New tools for comparing versions and reviewing your mixes.",
};
const highlights = [
  {Icon:ArrowsLeftRight,title:"Compare versions",detail:"Switch seamlessly between versions, loop sections, adjust timing, and match loudness."},
  {Icon:Headphones,title:"Review",detail:"Work through saved moments in Notes & Moments, resolve decisions, and export a summary."},
  {Icon:SlidersHorizontal,title:"Track workspace & credits",detail:"Manage versions, key, and BPM, with editable track details and optional artist credits for tracks and projects."},
  {Icon:Sparkle,title:"Refreshed welcome",detail:"A new animated introduction, sample artwork, and an updated A/B walkthrough."},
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
