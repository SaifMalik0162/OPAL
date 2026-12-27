import React, { useState } from "react";
import { ArrowsLeftRight, Headphones, Sparkle, Wrench } from "@phosphor-icons/react";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.6.1",
  label: "Alpha 6.1",
  summary: "Smarter library loading, lighter audio analysis, and easier A/B switching.",
};
const highlights = [
  {Icon:Sparkle,title:"OPTIMIZATION!!!",detail:"we all love optimization. right chat? right?! yo is ts on?"},
  {Icon:Headphones,title:"Less work behind the scenes",detail:"Leaner library reads, smarter refreshes, better waveform caching, and more heavy lifting off the main thread."},
  {Icon:ArrowsLeftRight,title:"Compare shortcuts",detail:"Use the left and right arrow keys to switch between A and B, with lighter playback updates behind the scenes. (ty shaz)"},
  {Icon:Wrench,title:"A few little tidy-ups",detail:"Artist credits sit just below the track title, and single-version workspaces get a cleaner button layout."},
];

function ReleasePreview() {
  const [selected, setSelected] = useState(0);
  return <div className="whats-new-art-panel">
    <div className="release-compare-demo" role="group" aria-label="Compare preview" onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      setSelected(event.key === "ArrowLeft" ? 0 : 1);
    }}>
      <div className="release-compare-heading"><h3>Compare</h3><ArrowsLeftRight size={20} aria-hidden="true" /></div>
      <div className="release-compare-versions">{["Mix 01", "Mix 02"].map((name, index) => <button key={name} type="button" aria-label={`Preview version ${index ? "B" : "A"}`} aria-pressed={selected === index} onClick={() => setSelected(index)}>
        <span>{index ? "B" : "A"}<i aria-hidden="true" /></span><strong>{name}</strong>
      </button>)}</div>
      <div className="release-compare-waves" aria-hidden="true">{[0, 1].map(version => <div className={selected === version ? "is-selected" : ""} key={version}>
        <span>{version ? "B" : "A"}</span><div>{Array.from({length: 38}, (_, index) => <i key={index} style={{height: `${14 + ((index * 23 + version * 17) % 67)}%`}} />)}</div>
      </div>)}</div>
      <div className="release-compare-shortcut" aria-hidden="true"><kbd>←</kbd><span>Switch versions</span><kbd>→</kbd></div>
    </div>
  </div>;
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
