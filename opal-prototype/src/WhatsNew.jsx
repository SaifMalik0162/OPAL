import React from "react";
import { ArrowsOut, Headphones, NotePencil, Play, SkipBack, SkipForward } from "@phosphor-icons/react";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.5.4",
  label: "Alpha 5.4",
};

const highlights = [
  { Icon: Headphones, title: "A new way to listen", detail: "Open Listen from a project or the floating player for larger artwork, a moving backdrop, and a dedicated waveform." },
  { Icon: NotePencil, title: "Notes on the sleeve", detail: "Open Notes right from the carousel. Write about the project or a specific version while the music keeps playing." },
  { Icon: ArrowsOut, title: "More room where it matters", detail: "The library and player adapt as the window grows. On Windows, the title bar handles window dragging." },
];

const previewWaveform = [12, 27, 44, 33, 62, 82, 51, 29, 39, 73, 56, 36, 68, 89, 68, 39, 49, 79, 93, 63, 34, 20, 48, 67, 43, 28, 15];

function ListenPreview() {
  return (
    <div className="whats-new-art-panel" aria-hidden="true">
      <span className="whats-new-art-brand"><img src="/opal-mark.png" alt="" />OPAL</span>
      <div className="whats-new-listen-preview">
        <div className="whats-new-listen-cover"><img src="/artwork/slow-light.png" alt="" /></div>
        <span className="whats-new-listen-title">Slow Light</span>
        <div className="whats-new-listen-player">
          <div className="whats-new-listen-waveform">
            {previewWaveform.map((height, index) => <i key={index} style={{ height: `${height}%` }} />)}
          </div>
          <div className="whats-new-listen-transport">
            <SkipBack size={12} weight="fill" />
            <span><Play size={12} weight="fill" /></span>
            <SkipForward size={12} weight="fill" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function WhatsNew({ onClose }) {
  return (
    <div className="whats-new-layout">
      <ListenPreview />
      <div className="whats-new-copy">
        <span className="whats-new-kicker">What’s new</span>
        <h2 id="whats-new-title"><em>{WHATS_NEW_RELEASE.label}</em></h2>
        <ul className="whats-new-highlights">
          {highlights.map(({ Icon, title, detail }) => (
            <li key={title}>
              <span className="whats-new-icon"><Icon size={18} aria-hidden="true" /></span>
              <span><strong>{title}</strong><small>{detail}</small></span>
            </li>
          ))}
        </ul>
        <footer className="whats-new-footer">
          <button type="button" className="button button-primary" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
