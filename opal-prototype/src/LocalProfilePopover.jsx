import { useEffect, useRef, useState } from "react";
import { Camera, Check, PencilSimple, UserCircle, X } from "@phosphor-icons/react";
import { useOverlayLayer } from "./useOverlayLayer.js";
import { cleanProfile, readLocalProfile, saveLocalProfile } from "./local-profile.js";
import "./local-profile.css";

async function preparePhoto(file) {
  if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) throw new Error("Choose an image smaller than 10 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const size = Math.min(image.naturalWidth, image.naturalHeight);
    const context = canvas.getContext("2d");
    context.drawImage(image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size, 0, 0, 256, 256);
    return canvas.toDataURL("image/jpeg", .85);
  } finally { URL.revokeObjectURL(url); }
}

export function LocalProfilePopover({ stats, onClose }) {
  const panelRef = useRef(null), fileRef = useRef(null), nameRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [profile, setProfile] = useState(readLocalProfile);
  const [draft, setDraft] = useState(profile);
  const [editing, setEditing] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const photoRequestRef = useRef(0);
  useOverlayLayer({ elementRef: panelRef, trapFocus: true, onEscape: () => closeRef.current() });
  useEffect(() => {
    const outside = event => { if (!panelRef.current?.contains(event.target) && !event.target.closest?.(".header-account")) closeRef.current(); };
    document.addEventListener("pointerdown", outside);
    return () => { document.removeEventListener("pointerdown", outside); photoRequestRef.current++; };
  }, []);
  useEffect(() => { if (editing) nameRef.current?.focus(); }, [editing]);
  const visible = editing ? draft : profile;
  const initials = visible.name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]).join("").toLocaleUpperCase();
  const minutes = Math.floor(stats.durationMs / 60000);
  const audio = minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  function cancel() { photoRequestRef.current++; setPhotoBusy(false); setDraft(profile); setEditing(false); setError(""); }
  async function choosePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const request = ++photoRequestRef.current;
    setPhotoBusy(true); setError("");
    try {
      const photo = await preparePhoto(file);
      if (request === photoRequestRef.current) setDraft(value => ({ ...value, photo }));
    } catch (failure) { if (request === photoRequestRef.current) setError(failure.message || "That image couldn’t be opened. Try another."); }
    finally { if (request === photoRequestRef.current) setPhotoBusy(false); }
  }
  function save(event) {
    event.preventDefault();
    const next = cleanProfile(draft);
    if (!saveLocalProfile(next)) { setError("Your profile couldn’t be saved on this device. Please try again."); return; }
    setProfile(next); setDraft(next); setEditing(false); setSaved(true); setError("");
  }
  return <section ref={panelRef} className="account-popover local-profile" data-popover role="dialog" aria-labelledby="local-profile-title">
    <header className="local-profile-heading"><h2 id="local-profile-title">Profile</h2><span className="local-profile-badge">Alpha member</span><button className="popover-close" type="button" onClick={onClose} aria-label="Close profile"><X size={15} /></button></header>
    <div className="local-profile-identity">
      <div className="local-profile-avatar">{visible.photo ? <img src={visible.photo} alt="Your profile" /> : initials ? <span>{initials}</span> : <UserCircle size={38} weight="light" aria-hidden="true" />}
        {editing && <button type="button" disabled={photoBusy} onClick={() => fileRef.current?.click()} aria-label="Choose profile photo"><Camera size={15} /></button>}
      </div>
      <div className="local-profile-copy">
      <h3>{visible.name || "Your space"}</h3>
      {!editing && <p>{profile.bio || "A little more you. A home for your sound."}</p>}
      {editing && <div className="local-profile-photo-tools"><button type="button" disabled={photoBusy} onClick={() => fileRef.current?.click()}>{photoBusy ? "Preparing photo…" : "Change photo"}</button>{draft.photo && <button type="button" disabled={photoBusy} onClick={() => setDraft(value => ({ ...value, photo: "" }))}>Remove</button>}</div>}
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={choosePhoto} />
    </div>
    {editing ? <form className="local-profile-form" onSubmit={save}>
      <label htmlFor="local-profile-name">Display name<input ref={nameRef} id="local-profile-name" value={draft.name} maxLength={48} onChange={event => setDraft(value => ({ ...value, name: event.target.value }))} placeholder="What should we call you?" autoComplete="nickname" /></label>
      <label htmlFor="local-profile-bio">About you <span>Optional</span><textarea id="local-profile-bio" value={draft.bio} maxLength={160} rows={3} onChange={event => setDraft(value => ({ ...value, bio: event.target.value }))} placeholder="The sound you’re chasing…" /></label>
      {error && <p className="local-profile-error" role="alert">{error}</p>}
      <div className="local-profile-buttons"><button className="local-profile-cancel" type="button" onClick={cancel}>Cancel</button><button className="local-profile-primary" type="submit" disabled={photoBusy}><Check size={15} />Save profile</button></div>
    </form> : <>
      <div className="local-profile-library"><span className="local-profile-eyebrow">Your collection</span><dl><div><dt>Projects</dt><dd>{stats.projects.toLocaleString()}</dd></div><div><dt>Tracks</dt><dd>{stats.tracks.toLocaleString()}</dd></div><div><dt>Of audio</dt><dd>{audio}</dd></div></dl></div>
      <button className="local-profile-primary local-profile-edit" type="button" onClick={() => { setDraft(profile); setEditing(true); setSaved(false); }}><PencilSimple size={15} />{profile.name ? "Edit profile" : "Make it yours"}</button>
    </>}
    <span className="sr-only" role="status">{saved && !editing ? "Profile saved" : ""}</span>
  </section>;
}
