import React from "react";
import { ArrowCircleLeft, ArrowUUpLeft, Bell, DotsThree, Headphones, NotePencil, Play } from "@phosphor-icons/react";
import { DEFAULT_COVER_ARTWORK } from "./appearance/default-cover.js";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.5.7",
  label: "Alpha 5.7",
  summary: "You can undo moment changes now, plus a few fixes and small tweaks around the library.",
};

const highlights = [
  { Icon: ArrowUUpLeft, title: "Undo moments", detail: "Made a mistake? Press ⌘/Ctrl Z to undo a moment change." },
  { Icon: Bell, title: "Smoother banners", detail: "Banners fade out now and sit above the carousel cards." },
  { Icon: DotsThree, title: "Version menu fix", detail: "Fixed the app going blank after closing version actions." },
  { Icon: Headphones, title: "Listen in the middle", detail: "Listen is now the main carousel button, with Tracks on the right." },
  { Icon: ArrowCircleLeft, title: "An easier way back", detail: "Listen now says Back to Carousel or Back to Grid, depending on where you opened it." },
];

function ReleasePreview() {
  return <div className="whats-new-art-panel" aria-hidden="true">
    <span className="whats-new-art-brand"><img src="/opal-mark.png" alt="" />OPAL</span>
    <div className="whats-new-listen-preview">
      <img className="whats-new-preview-artwork" src={DEFAULT_COVER_ARTWORK} alt="" />
      <span className="whats-new-preview-title"><Headphones size={15} />Listen</span>
      <div className="whats-new-preview-player">
        <span className="whats-new-preview-play"><Play size={13} weight="fill" /></span>
        <div className="whats-new-preview-waveform">
          {Array.from({ length: 36 }, (_, index) => <span key={index} style={{ height: `${24 + (index * 17) % 69}%` }} />)}
          <i className="whats-new-preview-moment" style={{ left: "28%" }} />
          <i className="whats-new-preview-moment" style={{ left: "72%" }} />
        </div>
        <NotePencil size={14} />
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
      <p className="whats-new-summary">{WHATS_NEW_RELEASE.summary}</p>
      <ul className="whats-new-highlights">{highlights.map(({ Icon, title, detail }) => <li key={title}>
        <span className="whats-new-icon"><Icon size={17} aria-hidden="true" /></span>
        <span><strong>{title}</strong><small>{detail}</small></span>
      </li>)}</ul>
      <footer className="whats-new-footer"><button type="button" className="button button-primary" onClick={onClose}>Done</button></footer>
    </div>
  </div>;
}
