import React from "react";
import { Headphones, NotePencil, Play, SlidersHorizontal, SquaresFour } from "@phosphor-icons/react";
import { AppleMusicIcon } from "./AppleMusicIcon.jsx";
import { DEFAULT_COVER_ARTWORK } from "./appearance/default-cover.js";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.5.6",
  label: "Alpha 5.6",
  summary: "A small update to fix a few things from 5.5.",
};

const highlights = [
  { Icon: SquaresFour, title: "Carousel buttons", detail: "Fixed Notes, Tracks and Listen opening inconsistently." },
  { Icon: AppleMusicIcon, title: "Apple Music", detail: "Fixed searches and imports failing in the macOS release." },
  { Icon: NotePencil, title: "Moments in Listen", detail: "Fixed oversized markers. Press M to add a moment." },
  { Icon: SlidersHorizontal, title: "iPhone options", detail: "Hid the transfer options until the mobile app is ready." },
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
      <span className="whats-new-kicker">What’s new · Bug fixes</span>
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
