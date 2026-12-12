import React from "react";
import { ArrowCircleLeft, SlidersHorizontal, SortAscending, GearSix, Sparkle, MagnifyingGlass, Plus, UserCircle } from "@phosphor-icons/react";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.5.8",
  label: "Alpha 5.8",
  summary: "A cleaner toolbar, tidier panels, and small details that make your library feel better.",
};

const highlights = [
  { Icon: SlidersHorizontal, title: "One glass toolbar", detail: "Search, add, switch views, and open settings from one unified bar." },
  { Icon: SortAscending, title: "Sort where you are", detail: "The toolbar sorts projects in your library and tracks inside a project." },
  { Icon: ArrowCircleLeft, title: "A clearer way back", detail: "Back labels remember Grid or Carousel. Hover over Project in the toolbar to return." },
  { Icon: GearSix, title: "Quieter panels", detail: "Simpler settings and an account preview. Accounts are still a work in progress." },
  { Icon: Sparkle, title: "General polish & bug fixes", detail: "Small improvements and fixes throughout OPAL." },
];

function ReleasePreview() {
  return <div className="whats-new-art-panel" aria-hidden="true">
    <div className="whats-new-header-preview">
      <div className="release-toolbar">
        <span className="release-toolbar-leading">
          <span className="release-toolbar-brand"><img src="/opal-mark.png" alt="" /><span>OPAL</span></span>
          <span className="release-toolbar-tools"><MagnifyingGlass /><i /><Plus /></span>
        </span>
        <span className="release-toolbar-layout"><span>Carousel</span><span>Grid</span></span>
        <span className="release-toolbar-trailing"><span className="release-toolbar-tools release-toolbar-actions"><SortAscending /><i /><UserCircle /><i /><GearSix /></span></span>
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
