import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowSquareOut, CircleNotch, SpotifyLogo, X } from "@phosphor-icons/react";
import { DialogFrame } from "./DialogFrame.jsx";
import { parseSpotifyTrackUrl } from "./provider-links.js";

export function SpotifyLinkDialog({ project, onClose, onAdded }) {
  const [link, setLink] = useState("");
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = useMemo(() => parseSpotifyTrackUrl(link), [link]);

  async function addLink(event) {
    event.preventDefault();
    if (parsed.error) { setError(parsed.error); return; }
    if (!title.trim()) { setError("Enter a title so you can recognize this link in the project."); return; }
    setBusy(true);
    setError("");
    try {
      const updatedProject = await invoke("addSpotifyLinkTrack", {
        input: { projectId: project.id, trackId: parsed.trackId, canonicalUrl: parsed.canonicalUrl, title: title.trim(), artist: artist.trim() },
      });
      const existed = project.tracks.some((track) => track.source?.kind === "spotifyLink" && track.source.trackId === parsed.trackId);
      onAdded(updatedProject, existed);
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : String(addError));
    } finally {
      setBusy(false);
    }
  }

  return <DialogFrame titleId="spotify-link-title" onClose={onClose} className="info-dialog provider-dialog library-entry-dialog">
    <button className="modal-close" type="button" onClick={onClose} aria-label="Close Spotify link dialog"><X size={18} /></button>
    <span className="eyebrow"><SpotifyLogo size={14} weight="fill" /> Spotify link</span>
    <h2 id="spotify-link-title">Save a song link</h2>
    <p className="dialog-subtitle">OPAL stores the link and title you enter. Playback opens Spotify; OPAL does not stream Spotify audio.</p>
    <form className="provider-form" onSubmit={addLink}>
      <label className="modal-field" htmlFor="spotify-track-link"><span>Song link</span><input id="spotify-track-link" type="url" inputMode="url" autoFocus value={link} onChange={(event) => { setLink(event.target.value); setError(""); }} placeholder="https://open.spotify.com/track/..." autoComplete="url" /></label>
      <label className="modal-field" htmlFor="spotify-track-title"><span>Name</span><input id="spotify-track-title" type="text" maxLength={160} value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }} placeholder="Song title" /></label>
      <label className="modal-field" htmlFor="spotify-track-artist"><span>Artist · Optional</span><input id="spotify-track-artist" value={artist} maxLength={200} onChange={event => setArtist(event.target.value)} placeholder={project.artist?.trim() || "Artist name"}/></label>
      {error && <p className="provider-error" role="alert">{error}</p>}
      <div className="provider-actions">
        <button className="button button-ghost" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button button-primary" type="submit" disabled={!link.trim() || !title.trim() || busy}>{busy ? <><CircleNotch className="spin" size={15} />Adding…</> : <>Add link <ArrowSquareOut size={14} /></>}</button>
      </div>
    </form>
  </DialogFrame>;
}
