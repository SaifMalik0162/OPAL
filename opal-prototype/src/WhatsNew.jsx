import React from "react";
import { Cards, Headphones, PencilSimple, Sparkle, UserCircle, X } from "@phosphor-icons/react";
import "./whats-new.css";

export const WHATS_NEW_RELEASE = {
  version: "0.1.0-alpha.5.9.1",
  label: "Alpha 5.9.1",
  summary: "A space of your own, a fresh start for new projects.",
};

const highlights = [
  { Icon: UserCircle, title: "Make OPAL yours", detail: "Add a name, photo, and bio to your local Profile, with your collection at a glance." },
  { Icon: Cards, title: "A steadier carousel", detail: "Cards stay centered while swiping, with consistent spacing." },
  { Icon: Headphones, title: "Motion that follows the music", detail: "Listen’s background now pauses with your song and moves again when playback resumes." },
  { Icon: Sparkle, title: "General bug fixes & improvements", detail: "Small fixes and refinements throughout OPAL." },
];

function ReleasePreview() {
  return <div className="whats-new-art-panel" aria-hidden="true">
    <div className="whats-new-profile-preview">
      <div className="release-profile">
        <div className="release-profile-heading"><span>Profile</span><small>Alpha member</small><X size={13} /></div>
        <div className="release-profile-identity">
          <span className="release-profile-avatar"><UserCircle size={35} weight="light" /></span>
          <div><strong>Your space</strong><p>A home for your sound.</p></div>
        </div>
        <div className="release-profile-collection"><span>Your collection</span><dl>
          <div><dt>Projects</dt><dd>6</dd></div><div><dt>Tracks</dt><dd>24</dd></div><div><dt>Of audio</dt><dd>1h 12m</dd></div>
        </dl></div>
        <span className="release-profile-edit"><PencilSimple size={13} />Edit profile</span>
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
      <p className="whats-new-hotfix"><strong>5.9.1 hotfix</strong> Fixed Profile photos getting stuck on “Preparing photo”.</p>
      <footer className="whats-new-footer"><button type="button" className="button button-primary" onClick={onClose}>Done</button></footer>
    </div>
  </div>;
}
