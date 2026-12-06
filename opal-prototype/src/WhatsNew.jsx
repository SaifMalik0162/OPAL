import React from "react";
import { ArrowUpRight, FileAudio, Headphones, NotePencil, SlidersHorizontal } from "@phosphor-icons/react";
import { AppleMusicIcon } from "./AppleMusicIcon.jsx";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.5.5",
  label: "Alpha 5.5",
};

const highlights = [
  { Icon: AppleMusicIcon, title: "Apple Music", detail: "Add songs, albums and playlists to your projects on macOS.", note: "MORE SOURCES SOON, and hopefully Apple Music on Windows. Probably no Spotify integration sadly." },
  { Icon: Headphones, title: "Listen, refined", detail: "More movement, a centered player and floating notes." },
  { Icon: NotePencil, title: "Notes & Moments", detail: "An updated layout for project notes and saved moments." },
  { Icon: SlidersHorizontal, title: "The little things", detail: "Refreshed settings, more consistent cards and fullscreen waveform fixes." },
];

function ReleasePreview() {
  return <div className="whats-new-art-panel" aria-hidden="true">
    <span className="whats-new-art-brand"><img src="/opal-mark.png" alt="" />OPAL</span>
    <div className="whats-new-source-preview">
      <div className="whats-new-source-light" />
      <div className="whats-new-source-emblem"><AppleMusicIcon size={62} /></div>
      <div className="whats-new-add-preview">
        <span className="whats-new-add-title">Add tracks</span>
        <div className="whats-new-source-row whats-new-source-files">
          <FileAudio size={23} weight="light" />
          <span><strong>Audio files</strong><small>From your device</small></span>
          <ArrowUpRight size={14} />
        </div>
        <div className="whats-new-source-row whats-new-source-apple">
          <AppleMusicIcon size={30} />
          <span><span className="whats-new-source-name"><strong>Apple Music</strong><span className="whats-new-experimental">Experimental</span></span><small>Search or link a song, album or playlist</small></span>
          <ArrowUpRight size={14} />
        </div>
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
      <ul className="whats-new-highlights">{highlights.map(({ Icon, title, detail, note }) => <li key={title}>
        <span className="whats-new-icon"><Icon size={17} aria-hidden="true" /></span>
        <span><strong>{title}</strong><small>{detail}</small>{note && <small className="whats-new-source-note">{note}</small>}</span>
      </li>)}</ul>
      <footer className="whats-new-footer"><button type="button" className="button button-primary" onClick={onClose}>Done</button></footer>
    </div>
  </div>;
}
