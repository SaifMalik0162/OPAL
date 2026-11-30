import React from "react";
import { ArrowsOut, DotsThree, Headphones, ListBullets, MagnifyingGlass, NotePencil, Palette, Pause, SkipBack, SkipForward, SpeakerHigh } from "@phosphor-icons/react";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.5.4",
  label: "Alpha 5.4",
};

const highlights = [
  { Icon: Headphones, title: "Listen view", detail: "Open a larger player with artwork, a waveform, and a moving background" },
  { Icon: NotePencil, title: "Carousel notes", detail: "Write project or version notes without leaving the carousel." },
  { Icon: MagnifyingGlass, title: "Header controls", detail: "Search expands when you need it, with a sliding view switch and more refinements." },
  { Icon: Palette, title: "Default covers", detail: "Default project artwork now matches your theme, including custom accent colours." },
  { Icon: ArrowsOut, title: "Player and layouts", detail: "Refined player styling and better sizing across windows, and general bug fixes." },
];

const previewWaveform = [12, 27, 44, 33, 62, 82, 51, 29, 39, 73, 56, 36, 68, 89, 68, 39, 49, 79, 93, 63, 34, 20, 48, 67, 43, 28, 15];

function ReleasePreview() {
  return <div className="whats-new-art-panel" aria-hidden="true">
    <span className="whats-new-art-brand"><img src="/opal-mark.png" alt="" />OPAL</span>
    <div className="whats-new-listen-preview">
      <img className="whats-new-listen-atmosphere" src="/artwork/slow-light.png" alt="" />
      <div className="whats-new-preview-top"><span>NOW PLAYING</span><span><ArrowsOut size={9} /> Listen</span></div>
      <div className="whats-new-listen-cover"><img src="/artwork/slow-light.png" alt="" /></div>
      <div className="whats-new-preview-track"><strong>Slow Light</strong><span>Evening sketches</span></div>
      <div className="whats-new-listen-player">
        <div className="whats-new-listen-transport"><SkipBack size={9} weight="fill" /><span><Pause size={11} weight="fill" /></span><SkipForward size={9} weight="fill" /></div>
        <div className="whats-new-preview-channel"><time>0:48</time><div className="whats-new-listen-waveform">{previewWaveform.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}</div><time>3:24</time></div>
        <div className="whats-new-preview-utilities"><NotePencil size={10} /><ListBullets size={10} /><SpeakerHigh size={10} /><DotsThree size={11} /></div>
      </div>
    </div>

  </div>;
}

export function WhatsNew({ onClose }) {
  return <div className="whats-new-layout">
    <ReleasePreview />
    <div className="whats-new-copy">
      <span className="whats-new-kicker">What’s new</span>
      <h2 id="whats-new-title"><em>{WHATS_NEW_RELEASE.label}</em></h2>
      <ul className="whats-new-highlights">{highlights.map(({ Icon, title, detail }) => <li key={title}>
        <span className="whats-new-icon"><Icon size={17} aria-hidden="true" /></span>
        <span><strong>{title}</strong><small>{detail}</small></span>
      </li>)}</ul>
      <footer className="whats-new-footer"><button type="button" className="button button-primary" onClick={onClose}>Done</button></footer>
    </div>
  </div>;
}
