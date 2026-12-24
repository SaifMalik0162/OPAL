import { AppleMusicIcon } from "./AppleMusicIcon.jsx";
import { useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CircleNotch, MagnifyingGlass, X } from "@phosphor-icons/react";
import { DialogFrame } from "./DialogFrame.jsx";
import { parseAppleMusicCollectionUrl, parseAppleMusicSongUrl } from "./provider-links.js";

const wait = (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));

export function AppleMusicLinkDialog({ project, onClose, onAdded }) {
  const [mode, setMode] = useState("link");
  const [link, setLink] = useState("");
  const [song, setSong] = useState(null);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [collectionResults, setCollectionResults] = useState([]);
  const [collectionHasMore, setCollectionHasMore] = useState(false);
  const [collectionTitle, setCollectionTitle] = useState("");
  const [collectionSkipped, setCollectionSkipped] = useState(0);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestSequence = useRef(Date.now() * 1000);
  const parsedSong = useMemo(() => parseAppleMusicSongUrl(link), [link]);
  const parsedCollection = useMemo(() => parseAppleMusicCollectionUrl(link), [link]);
  const existingIds = useMemo(() => new Set(
    project.tracks
      .filter((track) => track.source?.kind === "appleMusic")
      .map((track) => track.source.catalogId),
  ), [project.tracks]);
  const displayedResults = mode === "collection" ? collectionResults : searchResults;
  const isUnavailable = (item) => item.durationMs <= 0 || !item.canonicalUrl;
  const selectedCount = displayedResults.filter((item) => selectedIds.has(item.id) && !existingIds.has(item.id) && !isUnavailable(item)).length;

  async function ensureAuthorized() {
    await invoke("appleMusicRequestAuthorization");
    const authorizationDeadline = Date.now() + 90_000;
    while (Date.now() < authorizationDeadline) {
      const state = await invoke("appleMusicStatus");
      const authorization = state.authorization ?? "notDetermined";
      if (authorization === "authorized") return;
      if (["denied", "restricted"].includes(authorization)) {
        throw new Error("Allow OPAL to access Apple Music in System Settings, then try again.");
      }
      await wait(250);
    }
    throw new Error("Apple Music permission was not granted. You can retry.");
  }

  async function waitForRequest(requestId, requestName) {
    const deadline = Date.now() + 60_000;
    const fields = requestName === "search"
      ? { id: "catalogSearchRequestId", loading: "catalogSearchLoading", error: "catalogSearchError", results: "catalogSearchResults" }
      : { id: "collectionRequestId", loading: "collectionLoading", error: "collectionError", results: "collectionResults" };
    while (Date.now() < deadline) {
      const state = await invoke("appleMusicStatus");
      if (state[fields.id] === requestId && !state[fields.loading]) {
        if (state[fields.error]) throw new Error(state[fields.error]);
        return state;
      }
      await wait(250);
    }
    throw new Error("Apple Music took too long to respond. Check your connection and retry.");
  }

  async function lookupSong(event) {
    event.preventDefault();
    setError("");
    setSong(null);
    if (parsedSong.error) { setError(parsedSong.error); return; }
    setBusy(true);
    try {
      await ensureAuthorized();
      await invoke("appleMusicResolveSong", { catalogId: parsedSong.catalogId });
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const state = await invoke("appleMusicStatus");
        if (state.lookupSong?.id === parsedSong.catalogId) {
          setSong(state.lookupSong);
          return;
        }
        if (state.error) throw new Error(state.error);
        await wait(250);
      }
      throw new Error("Apple Music lookup timed out. Check your connection and retry.");
    } catch (lookupError) {
      setError(lookupError instanceof Error ? lookupError.message : String(lookupError));
    } finally {
      setBusy(false);
    }
  }

  async function addSingleSong() {
    if (!song || busy) return;
    const existed = existingIds.has(song.id);
    setBusy(true);
    setError("");
    try {
      const updatedProject = await invoke("addAppleMusicTrack", {
        input: {
          projectId: project.id,
          catalogId: song.id,
          storefront: parsedSong.storefront,
          canonicalUrl: parsedSong.canonicalUrl,
          title: song.title,
          artistName: song.artistName,
          durationMs: song.durationMs,
          artworkUrl: song.artworkUrl,
        },
      });
      onAdded(updatedProject, { addedCount: existed ? 0 : 1, duplicateCount: existed ? 1 : 0 });
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : String(addError));
    } finally {
      setBusy(false);
    }
  }

  async function searchCatalog(event, offset = 0) {
    event?.preventDefault();
    const term = query.trim();
    if (!term) { setError("Enter a song, artist, or album name to search."); return; }
    setError("");
    setBusy(true);
    try {
      await ensureAuthorized();
      const requestId = ++requestSequence.current;
      await invoke("appleMusicSearchCatalog", { term, offset, requestId });
      const state = await waitForRequest(requestId, "search");
      setSearchResults(state.catalogSearchResults ?? []);
      setSearchHasMore(Boolean(state.catalogSearchHasMore));
      if (offset === 0) setSelectedIds(new Set());
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : String(searchError));
    } finally {
      setBusy(false);
    }
  }

  async function resolveCollection(event) {
    event.preventDefault();
    setError("");
    const parsed = parsedCollection;
    if (parsed.error) { setError(parsed.error); return; }
    setBusy(true);
    setCollectionResults([]);
    setCollectionTitle("");
    setCollectionSkipped(0);
    setSelectedIds(new Set());
    try {
      await ensureAuthorized();
      const requestId = ++requestSequence.current;
      await invoke("appleMusicResolveCollection", {
        kind: parsed.kind,
        catalogId: parsed.catalogId,
        storefront: parsed.storefront,
        isLibrary: parsed.isLibrary,
        requestId,
      });
      const state = await waitForRequest(requestId, "collection");
      setCollectionResults(state.collectionResults ?? []);
      setCollectionHasMore(Boolean(state.collectionHasMore));
      setCollectionTitle(state.collectionTitle ?? "Apple Music collection");
      setCollectionSkipped(state.collectionSkippedCount ?? 0);
    } catch (collectionError) {
      setError(collectionError instanceof Error ? collectionError.message : String(collectionError));
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    setError("");
    setBusy(true);
    try {
      const requestId = ++requestSequence.current;
      if (mode === "collection") {
        await invoke("appleMusicLoadCollectionNext", { requestId });
        const state = await waitForRequest(requestId, "collection");
        setCollectionResults(state.collectionResults ?? []);
        setCollectionHasMore(Boolean(state.collectionHasMore));
        setCollectionSkipped(state.collectionSkippedCount ?? 0);
      } else {
        await searchCatalog(null, searchResults.length);
      }
    } catch (pageError) {
      setError(pageError instanceof Error ? pageError.message : String(pageError));
    } finally {
      setBusy(false);
    }
  }

  function toggleSong(id) {
    if (existingIds.has(id) || isUnavailable(displayedResults.find((item) => item.id === id) ?? { durationMs: 0, canonicalUrl: null })) return;
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllVisible() {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const item of displayedResults) if (!existingIds.has(item.id) && !isUnavailable(item)) next.add(item.id);
      return next;
    });
  }

  async function addSelectedSongs() {
    const songs = displayedResults.filter((item) => selectedIds.has(item.id) && !existingIds.has(item.id));
    if (!songs.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await invoke("addAppleMusicTracks", {
        projectId: project.id,
        songs: songs.map((item) => ({
          projectId: project.id,
          catalogId: item.id,
          storefront: item.storefront,
          canonicalUrl: item.canonicalUrl,
          title: item.title,
          artistName: item.artistName,
          durationMs: item.durationMs,
          artworkUrl: item.artworkUrl,
        })),
      });
      onAdded(result.project, { addedCount: result.addedCount, duplicateCount: result.duplicateCount });
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : String(importError));
    } finally {
      setBusy(false);
    }
  }

  const canLoadMore = mode === "collection"
    ? Boolean(collectionResults.length && collectionHasMore)
    : Boolean(searchResults.length && searchHasMore);

  return <DialogFrame titleId="apple-music-link-title" onClose={onClose} className="info-dialog provider-dialog apple-music-dialog library-entry-dialog">
    <button className="modal-close" type="button" onClick={onClose} aria-label="Close Apple Music dialog"><X size={18} /></button>
    <span className="eyebrow"><AppleMusicIcon size={14} /> Apple Music</span>
    <h2 id="apple-music-link-title">Add Apple Music tracks</h2>
    <p className="dialog-subtitle">OPAL saves catalog references in this project. Playback needs Apple Music access on this device.</p>
    <div className="provider-mode-tabs" role="tablist" aria-label="Apple Music import method">
      <button type="button" role="tab" aria-selected={mode === "link"} onClick={() => { setMode("link"); setSelectedIds(new Set()); setError(""); }}>Song link</button>
      <button type="button" role="tab" aria-selected={mode === "search"} onClick={() => { setMode("search"); setSelectedIds(new Set()); setError(""); }}>Search</button>
      <button type="button" role="tab" aria-selected={mode === "collection"} onClick={() => { setMode("collection"); setSelectedIds(new Set()); setError(""); }}>Album or playlist</button>
    </div>

    {mode === "link" && <form className="provider-form" onSubmit={lookupSong}>
      <label className="modal-field" htmlFor="apple-music-link-input"><span>Song link</span><input id="apple-music-link-input" type="url" inputMode="url" autoFocus value={link} onChange={(event) => { setLink(event.target.value); setSong(null); setError(""); }} placeholder="https://music.apple.com/..." autoComplete="url" /></label>
      {song && <div className="provider-song-preview">
        {song.artworkUrl && <img src={song.artworkUrl} alt="" />}
        <span><strong>{song.title}</strong><small>{song.artistName} · Apple Music</small></span>
      </div>}
      <div className="provider-actions">
        <button className="button button-ghost" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        {!song
          ? <button className="button button-primary" type="submit" disabled={!link.trim() || busy}>{busy ? <><CircleNotch className="spin" size={15} />Looking up…</> : "Find song"}</button>
          : <button className="button button-primary" type="button" onClick={addSingleSong} disabled={busy}>{busy ? <><CircleNotch className="spin" size={15} />Adding…</> : "Add to project"}</button>}
      </div>
    </form>}

    {mode === "search" && <form className="provider-form" onSubmit={(event) => searchCatalog(event, 0)}>
      <label className="modal-field" htmlFor="apple-music-search-input"><span>Song or artist</span><span className="provider-search-control"><input id="apple-music-search-input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Apple Music" /><button className="button button-primary" type="submit" disabled={!query.trim() || busy} aria-label="Search Apple Music"><MagnifyingGlass size={16} /></button></span></label>
      <CatalogResults results={searchResults} selectedIds={selectedIds} existingIds={existingIds} onToggle={toggleSong} onSelectAll={selectAllVisible} />
      {searchResults.length > 0 && <div className="provider-actions provider-list-actions">
        {canLoadMore && <button className="button button-ghost" type="button" onClick={loadMore} disabled={busy}>{busy ? "Loading…" : "Load more"}</button>}
        <button className="button button-primary" type="button" onClick={addSelectedSongs} disabled={!selectedCount || busy}>{busy ? "Adding…" : `Add ${selectedCount || "selected"} to project`}</button>
      </div>}
    </form>}

    {mode === "collection" && <form className="provider-form" onSubmit={resolveCollection}>
      <label className="modal-field" htmlFor="apple-music-collection-input"><span>Apple Music album or playlist link</span><input id="apple-music-collection-input" type="url" inputMode="url" value={link} onChange={(event) => { setLink(event.target.value); setCollectionResults([]); setSelectedIds(new Set()); setError(""); }} placeholder="https://music.apple.com/..." autoComplete="url" /></label>
      {!collectionResults.length && <div className="provider-actions"><span /> <button className="button button-primary" type="submit" disabled={!link.trim() || busy}>{busy ? <><CircleNotch className="spin" size={15} />Loading…</> : "Preview collection"}</button></div>}
      {collectionResults.length > 0 && <>
        <div className="provider-collection-heading"><strong>{collectionTitle}</strong><span>{collectionResults.length} songs loaded</span></div>
        {collectionSkipped > 0 && <p className="provider-muted">{collectionSkipped} non-song items were skipped.</p>}
        <CatalogResults results={collectionResults} selectedIds={selectedIds} existingIds={existingIds} onToggle={toggleSong} onSelectAll={selectAllVisible} />
        <div className="provider-actions provider-list-actions">
          {canLoadMore && <button className="button button-ghost" type="button" onClick={loadMore} disabled={busy}>{busy ? "Loading…" : "Load next songs"}</button>}
          <button className="button button-primary" type="button" onClick={addSelectedSongs} disabled={!selectedCount || busy}>{busy ? "Adding…" : `Add ${selectedCount || "selected"} to project`}</button>
        </div>
      </>}
    </form>}

    {error && <p className="provider-error" role="alert">{error}</p>}
  </DialogFrame>;
}

function CatalogResults({ results, selectedIds, existingIds, onToggle, onSelectAll }) {
  if (!results.length) return null;
  return <div className="provider-catalog-list" aria-label="Apple Music catalog results">
    <div className="provider-select-all"><span>{results.length} songs</span><button type="button" onClick={onSelectAll}>Select available</button></div>
    {results.map((item) => {
      const existing = existingIds.has(item.id);
      const unavailable = item.durationMs <= 0 || !item.canonicalUrl;
      return <label className={`provider-catalog-row${existing ? " is-existing" : ""}`} key={item.id}>
        <input type="checkbox" checked={existing || selectedIds.has(item.id)} disabled={existing || unavailable} onChange={() => onToggle(item.id)} aria-label={`${item.title}${existing ? ", already in project" : unavailable ? ", unavailable" : ""}`} />
        {item.artworkUrl ? <img src={item.artworkUrl} alt="" /> : <span className="provider-artwork-placeholder"><AppleMusicIcon size={16} /></span>}
        <span className="provider-catalog-copy"><strong>{item.title}</strong><small>{item.artistName}</small></span>
        <small className="provider-existing-label">{existing ? "Already added" : unavailable ? "Unavailable" : formatDuration(item.durationMs)}</small>
      </label>;
    })}
  </div>;
}

function formatDuration(durationMs) {
  const seconds = Math.max(0, Math.floor(durationMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
