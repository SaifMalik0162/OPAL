import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  Check,
  DotsThree,
  Info,
  ListBullets,
  Notebook,
  NotePencil,
  Pause,
  Play,
  Repeat,
  RepeatOnce,
  Shuffle,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  SpeakerX,
  X,
} from "@phosphor-icons/react";
import { useOverlayLayer } from "../useOverlayLayer.js";
import { WaveformProgress } from "../player/WaveformProgress.jsx";
import { CarouselNotesSurface } from "../notes/CarouselNotesSurface.jsx";
import { clampPreviewPosition } from "./listen-state.js";
import "./listen.css";

function formatListenTime(durationMs) {
  const seconds = Math.floor(Math.max(0, Number(durationMs) || 0) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function safeOriginValue(value) {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}

export function ListenSurface({
  transition,
  binding,
  project,
  track,
  projects = [],
  noteManager,
  playbackProject,
  playbackTrack,
  playbackState,
  playbackError,
  elapsedMs,
  durationMs,
  queue,
  queueIndex,
  volume,
  muted,
  shuffleEnabled,
  repeatMode,
  utility,
  originRect,
  nativeAvailable,
  childDialogOpen = false,
  onClose,
  onOpened,
  onClosed,
  onPlayDisplayed,
  onTogglePlayback,
  onPrevious,
  onNext,
  onBrowsePreview,
  onPreviewSeek,
  onPlaybackSeek,
  onToggleShuffle,
  onToggleRepeat,
  onOpenUtility,
  onCloseUtility,
  onVolumeChange,
  onToggleMute,
  onSelectQueueTrack,
  onCreateMoment,
  onFlushNotes,
  onOpenTrackDetails,
  onJumpToMoment,
}) {
  const surfaceRef = useRef(null);
  const collapseRef = useRef(null);
  const utilityTriggerRef = useRef(null);
  const momentTextareaRef = useRef(null);
  const notesEditorRef = useRef(null);
  const notesRetryRef = useRef(null);
  const notesCloseRef = useRef(null);
  const utilityBeforeCloseRef = useRef("closed");
  const childDialogWasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onCloseUtilityRef = useRef(onCloseUtility);
  onCloseRef.current = onClose;
  onCloseUtilityRef.current = onCloseUtility;
  const seekId = `listen-seek-${useId().replace(/:/g, "")}`;
  const [momentDraft, setMomentDraft] = useState("");
  const [momentTarget, setMomentTarget] = useState(null);
  const [momentStatus, setMomentStatus] = useState("");
  const [savingMoment, setSavingMoment] = useState(false);
  const [momentReaderTarget, setMomentReaderTarget] = useState(null);
  const [notesTarget, setNotesTarget] = useState(null);

  const momentTargetProject = momentTarget
    ? projects.find((item) => item.id === momentTarget.projectId) ?? (project?.id === momentTarget.projectId ? project : momentTarget.projectSnapshot)
    : null;
  const momentTargetTrack = momentTargetProject?.tracks.find((item) => item.id === momentTarget?.trackId)
    ?? (track?.id === momentTarget?.trackId ? track : momentTarget?.trackSnapshot)
    ?? null;
  const momentTargetExists = Boolean(projects.some((item) => item.id === momentTarget?.projectId && item.tracks.some((itemTrack) => itemTrack.id === momentTarget?.trackId)));
  const momentReaderProject = momentReaderTarget
    ? projects.find((item) => item.id === momentReaderTarget.projectId) ?? (project?.id === momentReaderTarget.projectId ? project : momentReaderTarget.projectSnapshot)
    : null;
  const momentReaderTrack = momentReaderProject?.tracks.find((item) => item.id === momentReaderTarget?.trackId)
    ?? (track?.id === momentReaderTarget?.trackId ? track : momentReaderTarget?.trackSnapshot)
    ?? null;
  const momentReaderMoments = momentReaderTrack?.moments ?? momentReaderTarget?.moments ?? [];
  const selectedMoment = momentReaderMoments.find((item) => item.id === momentReaderTarget?.momentId) ?? momentReaderTarget?.momentSnapshot ?? null;
  const notesProject = notesTarget
    ? projects.find((item) => item.id === notesTarget.projectId) ?? notesTarget.projectSnapshot
    : project;

  useOverlayLayer({
    elementRef: surfaceRef,
    modal: true,
    trapFocus: true,
    getInitialFocus: () => collapseRef.current,
    onEscape: () => {
      if (utility?.type && utility.type !== "closed") {
        utilityBeforeCloseRef.current = utility.type;
        onCloseUtilityRef.current?.();
        window.requestAnimationFrame(() => utilityTriggerRef.current?.focus({ preventScroll: true }));
      } else {
        onCloseRef.current?.();
      }
    },
  });

  useEffect(() => {
    if (transition !== "opening" && transition !== "closing") return undefined;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const delay = reducedMotion ? 0 : transition === "opening" ? 320 : 190;
    const timer = window.setTimeout(() => {
      if (transition === "opening") onOpened?.();
      else onClosed?.();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [onClosed, onOpened, transition]);

  useEffect(() => {
    if (utility?.type === "moment-composer") momentTextareaRef.current?.focus({ preventScroll: true });
    if (utility?.type === "queue") surfaceRef.current?.querySelector(".listen-queue-close")?.focus({ preventScroll: true });
    if (utility?.type === "volume") surfaceRef.current?.querySelector(".listen-volume-close")?.focus({ preventScroll: true });
    if (utility?.type === "moment-reader") surfaceRef.current?.querySelector(".listen-moment-reader-close")?.focus({ preventScroll: true });
    if (utility?.type === "overflow") surfaceRef.current?.querySelector(".listen-overflow-details")?.focus({ preventScroll: true });
  }, [utility?.type]);

  useEffect(() => {
    if (utility?.type !== "closed" || utilityBeforeCloseRef.current === "closed") return;
    const trigger = utilityTriggerRef.current;
    utilityBeforeCloseRef.current = "closed";
    window.requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }, [utility?.type]);

  useEffect(() => {
    if (childDialogWasOpenRef.current && !childDialogOpen && utility?.type === "overflow") {
      utilityBeforeCloseRef.current = "overflow";
      onCloseUtilityRef.current?.();
      window.requestAnimationFrame(() => utilityTriggerRef.current?.focus({ preventScroll: true }));
    }
    childDialogWasOpenRef.current = childDialogOpen;
  }, [childDialogOpen, utility?.type]);

  const isPreview = binding?.type === "preview";
  const displayDurationMs = isPreview ? Math.max(0, Number(track?.durationMs) || 0) : Math.max(0, Number(durationMs) || Number(track?.durationMs) || 0);
  const displayElapsedMs = isPreview
    ? clampPreviewPosition(binding?.pendingSeekMs, displayDurationMs)
    : Math.min(displayDurationMs || Number.MAX_SAFE_INTEGER, Math.max(0, Number(elapsedMs) || 0));
  const progress = displayDurationMs > 0 ? (displayElapsedMs / displayDurationMs) * 100 : 0;
  const hasOtherPlayback = Boolean(playbackProject && playbackTrack && (playbackProject.id !== project?.id || playbackTrack.id !== track?.id));
  const isPlaying = !isPreview && playbackState === "playing";
  const repeatLabel = repeatMode === "track" ? "Repeat track" : repeatMode === "project" ? "Repeat project" : "Repeat off";
  const primaryLabel = isPreview ? `Play ${track?.title ?? "track"}` : isPlaying ? "Pause" : playbackState === "error" ? "Retry playback" : "Play";
  const originStyle = originRect ? {
    "--listen-origin-x": `${safeOriginValue(originRect.x)}px`,
    "--listen-origin-y": `${safeOriginValue(originRect.y)}px`,
    "--listen-origin-width": `${safeOriginValue(originRect.width)}px`,
    "--listen-origin-height": `${safeOriginValue(originRect.height)}px`,
  } : undefined;

  function closeUtility() {
    utilityBeforeCloseRef.current = utility?.type ?? "closed";
    if (utility?.type === "notes") setNotesTarget(null);
    onCloseUtility?.();
    window.requestAnimationFrame(() => utilityTriggerRef.current?.focus({ preventScroll: true }));
  }

  function openNotesUtility(trigger) {
    if (!project) return;
    utilityTriggerRef.current = trigger;
    setNotesTarget({ projectId: project.id, projectSnapshot: project, targetId: track?.id ?? "project" });
    onOpenUtility?.("notes");
  }

  function openMomentComposer(timeMs = displayElapsedMs, trigger) {
    if (isPreview || !project || !track) return;
    if (trigger) utilityTriggerRef.current = trigger;
    setMomentTarget({ projectId: project.id, trackId: track.id, projectSnapshot: project, trackSnapshot: track, timeMs: clampPreviewPosition(timeMs, displayDurationMs) });
    setMomentStatus("");
    onOpenUtility?.("moment-composer");
  }

  function openMomentReader(momentOrGroup, trigger) {
    if (!project || !track) return;
    const group = Array.isArray(momentOrGroup) ? momentOrGroup : [momentOrGroup];
    const moment = group[0];
    if (!moment) return;
    if (trigger) utilityTriggerRef.current = trigger;
    setMomentReaderTarget({
      projectId: project.id,
      trackId: track.id,
      projectSnapshot: project,
      trackSnapshot: track,
      momentId: moment.id,
      momentSnapshot: moment,
      moments: track.moments ?? [],
      groupIds: group.map((item) => item.id),
    });
    onOpenUtility?.("moment-reader");
  }

  function cancelMomentComposer() {
    if (savingMoment) return;
    setMomentDraft("");
    setMomentTarget(null);
    setMomentStatus("");
    closeUtility();
  }

  function selectMomentForReading(moment) {
    setMomentReaderTarget((current) => current ? { ...current, momentId: moment.id, momentSnapshot: moment } : current);
  }

  async function saveMoment() {
    if (!momentTarget || !momentTargetProject || !momentTargetTrack || savingMoment) return;
    setSavingMoment(true);
    setMomentStatus("");
    try {
      const saved = await onCreateMoment?.(momentTargetProject, momentTargetTrack, momentTarget.timeMs, momentDraft);
      if (saved) {
        setMomentDraft("");
        setMomentTarget(null);
        closeUtility();
      } else {
        setMomentStatus("Couldn’t save this moment. Your draft is still here.");
      }
    } catch {
      setMomentStatus("Couldn’t save this moment. Your draft is still here.");
    } finally {
      setSavingMoment(false);
    }
  }

  function handlePositionChange(event) {
    const position = displayDurationMs * (Number(event.target.value) / 100);
    if (isPreview) onPreviewSeek?.(position, displayDurationMs);
    else onPlaybackSeek?.(event);
  }

  if (typeof document === "undefined") return null;
  const surface = <section
    ref={surfaceRef}
    id="listen-surface"
    data-overlay-layer
    data-listen-surface
    data-transition={transition}
    data-listen-utility={utility?.type ?? "closed"}
    data-has-origin={originRect ? "true" : undefined}
    data-origin-x={originRect ? safeOriginValue(originRect.x) : undefined}
    data-origin-y={originRect ? safeOriginValue(originRect.y) : undefined}
    data-origin-width={originRect ? safeOriginValue(originRect.width) : undefined}
    data-origin-height={originRect ? safeOriginValue(originRect.height) : undefined}
    style={originStyle}
    className="listen-surface"
    role="dialog"
    aria-modal="true"
    aria-labelledby="listen-track-title"
    tabIndex={-1}
  >
    <img className="listen-atmosphere" src={project?.artwork} alt="" aria-hidden="true" />
    <div className="listen-veil" aria-hidden="true" />
    <header className="listen-header">
      <div className="listen-project-context">
        <img src={project?.artwork} alt="" />
        <span><strong>{project?.title ?? "Listen"}</strong><small>{isPreview ? "Preview" : "Now playing"}</small></span>
      </div>
      <button ref={collapseRef} type="button" className="listen-collapse" onClick={onClose} aria-label="Collapse Listen">
        <ArrowDown size={16} aria-hidden="true" /><span>Collapse</span>
      </button>
    </header>

    <main className="listen-main">
      {project && track ? <>
        <div className="listen-artwork-frame" data-listen-artwork>
          <img src={project.artwork} alt={`${project.title} artwork`} />
        </div>
        <div className="listen-track-copy">
          <p className="listen-track-eyebrow">{track.versionName ?? "Original"}</p>
          <h1 id="listen-track-title">{track.title}</h1>
          <p>{project.title}</p>
        </div>
        {isPreview && hasOtherPlayback && <div className="listen-playing-from" role="status">
          <span>{playbackState === "playing" ? `Playing from ${playbackProject.title}` : `Playback is on ${playbackProject.title}`}</span>
          <button type="button" onClick={() => onBrowsePreview?.("playback")}>Go to playing</button>
        </div>}
        {isPreview && !hasOtherPlayback && <p className="listen-preview-status" role="status">Ready to listen</p>}
        {isPreview && <p className="listen-moment-preview-help">Play this track first to add a moment.</p>}
        {!isPreview && playbackError && <p className="listen-playback-error" role="alert">{playbackError}</p>}
        {!nativeAvailable && <p className="listen-playback-hint" role="status">Open the native OPAL app to play local audio.</p>}
        {nativeAvailable && !track.managedFilePath && <p className="listen-playback-hint" role="status">Audio file unavailable. Restore the track file, then try again.</p>}
      </> : <div className="listen-empty-state">
        <h1 id="listen-track-title">This track is unavailable</h1>
        <p>Choose another track from the library, then open Listen again.</p>
      </div>}
    </main>

    <footer className="listen-controls">
      <div className="listen-waveform-row">
        <time>{formatListenTime(displayElapsedMs)}</time>
        {project && track ? <WaveformProgress
          id={seekId}
          track={track}
          progress={progress}
          durationMs={displayDurationMs}
          showWaveform={true}
          moments={track.moments ?? []}
          selectedMomentId={momentReaderTarget?.trackId === track.id ? momentReaderTarget.momentId : undefined}
          groupCrowdedMoments
          onSelectMoment={(moment, trigger) => openMomentReader(moment, trigger)}
          onSelectMomentGroup={(group, trigger) => openMomentReader(group, trigger)}
          onChange={handlePositionChange}
          onCreateMoment={isPreview ? undefined : (timeMs, trigger) => openMomentComposer(timeMs, trigger)}
          formatTime={formatListenTime}
        /> : <div className="listen-waveform-placeholder" role="status">No track selected</div>}
        <time>{formatListenTime(displayDurationMs)}</time>
      </div>
      {!displayDurationMs && project && track && <p className="listen-duration-fallback" role="status">Track duration is unavailable. Seeking will be enabled when metadata is available.</p>}
      <div className="listen-transport">
        <div className="listen-transport-side listen-transport-left">
          <button type="button" className={shuffleEnabled ? "is-on" : ""} onClick={onToggleShuffle} title={shuffleEnabled ? "Turn shuffle off" : "Turn shuffle on"} aria-label={shuffleEnabled ? "Turn shuffle off for current playback" : "Turn shuffle on for current playback"} aria-pressed={shuffleEnabled}><Shuffle size={19} /></button>
          <button type="button" className={repeatMode !== "off" ? "is-on" : ""} onClick={onToggleRepeat} title={repeatLabel} aria-label={repeatLabel} aria-pressed={repeatMode !== "off"}>{repeatMode === "track" ? <RepeatOnce size={19} /> : <Repeat size={19} />}</button>
        </div>
        <div className="listen-primary-transport">
          <button type="button" onClick={() => isPreview ? onBrowsePreview?.(-1) : onPrevious?.()} disabled={!project || !track} title="Previous track" aria-label="Previous track"><SkipBack size={19} weight="fill" /></button>
          <button type="button" className={`listen-primary-play${isPreview ? " is-preview" : ""}`} onClick={() => isPreview ? onPlayDisplayed?.(project, track, displayElapsedMs) : onTogglePlayback?.()} disabled={!project || !track || (!isPreview && playbackState === "loading")} title={primaryLabel} aria-label={primaryLabel}>
            {isPlaying ? <Pause size={23} weight="fill" /> : <Play size={23} weight="fill" />}
            {isPreview && <span>{primaryLabel}</span>}
          </button>
          <button type="button" onClick={() => isPreview ? onBrowsePreview?.(1) : onNext?.()} disabled={!project || !track} title="Next track" aria-label="Next track"><SkipForward size={19} weight="fill" /></button>
        </div>
        <div className="listen-transport-side listen-transport-right">
          <button
            ref={utility?.type === "queue" ? utilityTriggerRef : undefined}
            type="button"
            className={utility?.type === "queue" ? "is-on" : ""}
            onClick={(event) => { utilityTriggerRef.current = event.currentTarget; onOpenUtility?.("queue"); }}
            aria-label={hasOtherPlayback ? `Open queue for ${playbackProject.title}` : "Open playback queue"}
            aria-expanded={utility?.type === "queue"}
            title={hasOtherPlayback ? `Current queue · ${playbackProject.title}` : "Current playback queue"}
          ><ListBullets size={19} /></button>
          <button
            ref={utility?.type === "moment-composer" ? utilityTriggerRef : undefined}
            type="button"
            className={utility?.type === "moment-composer" ? "is-on" : ""}
            onClick={(event) => { utilityTriggerRef.current = event.currentTarget; openMomentComposer(); }}
            aria-label={isPreview ? "Add moment · play this track first" : "Add moment"}
            aria-expanded={utility?.type === "moment-composer"}
            title={isPreview ? "Play this track first to add a moment" : "Add moment"}
            disabled={!project || !track || !displayDurationMs || isPreview}
          ><NotePencil size={19} /></button>
          <button
            ref={utility?.type === "notes" ? utilityTriggerRef : undefined}
            type="button"
            className={utility?.type === "notes" ? "is-on" : ""}
            onClick={(event) => openNotesUtility(event.currentTarget)}
            aria-label="Open Notes for this version"
            aria-expanded={utility?.type === "notes"}
            title="Notes"
          ><Notebook size={19} /></button>
          <button
            ref={utility?.type === "volume" ? utilityTriggerRef : undefined}
            type="button"
            className={utility?.type === "volume" ? "is-on" : ""}
            onClick={(event) => { utilityTriggerRef.current = event.currentTarget; onOpenUtility?.("volume"); }}
            aria-label={utility?.type === "volume" ? "Close global volume" : "Open global volume"}
            aria-expanded={utility?.type === "volume"}
            title="Global volume"
          >{muted ? <SpeakerX size={19} /> : <SpeakerHigh size={19} />}</button>
          <button
            ref={utility?.type === "overflow" ? utilityTriggerRef : undefined}
            type="button"
            className={utility?.type === "overflow" ? "is-on" : ""}
            onClick={(event) => { utilityTriggerRef.current = event.currentTarget; onOpenUtility?.("overflow"); }}
            aria-label="Open track options"
            aria-expanded={utility?.type === "overflow"}
            title="Track options"
          ><DotsThree size={21} /></button>
        </div>
      </div>

      {utility?.type === "queue" && <ListenUtilityLayer className="listen-utility-panel listen-queue-panel" role="region" ariaLabel="Current playback queue" onEscape={closeUtility}>
        <header><span><strong>Playback queue</strong><small>{playbackProject ? `Playing from ${playbackProject.title}` : "No active playback"}</small></span><button type="button" className="listen-queue-close" onClick={closeUtility} aria-label="Close playback queue"><X size={16} /></button></header>
        {playbackProject && playbackTrack && <div className="listen-queue-current"><small>Current track</small><strong>{playbackTrack.title}</strong><span>{playbackTrack.versionName ?? "Original"} · {playbackProject.title}</span></div>}
        <div className="listen-queue-list">
          {playbackProject && queue.slice(Math.max(0, queueIndex + 1)).map((item, index) => <button key={`${item.id}:${index}`} type="button" onClick={() => onSelectQueueTrack?.(item, queueIndex + index + 1)}>
            <span>{String(index + 1).padStart(2, "0")}</span><strong>{item.title}</strong><small>{formatListenTime(item.durationMs)}</small>
          </button>)}
          {(!playbackProject || queue.slice(Math.max(0, queueIndex + 1)).length === 0) && <p className="listen-queue-empty">{playbackProject ? "Nothing else is queued." : "Start a track to create a playback queue."}</p>}
        </div>
      </ListenUtilityLayer>}

      {utility?.type === "volume" && <ListenUtilityLayer className="listen-utility-panel listen-volume-panel" role="group" ariaLabel="Global volume" onEscape={closeUtility}>
        <header><span><strong>Global volume</strong><small>Controls the app’s audio output</small></span><button type="button" className="listen-volume-close" onClick={closeUtility} aria-label="Close global volume"><X size={16} /></button></header>
        <div className="listen-volume-control"><button type="button" onClick={onToggleMute} aria-label={muted ? "Unmute output" : "Mute output"}>{muted ? <SpeakerX size={18} /> : <SpeakerHigh size={18} />}</button><input aria-label="Global output volume" type="range" min="0" max="100" value={muted ? 0 : volume} onChange={onVolumeChange} /><span>{muted ? "Muted" : `${Math.round(volume)}%`}</span></div>
      </ListenUtilityLayer>}

      {utility?.type === "moment-composer" && <ListenUtilityLayer className="listen-utility-panel listen-moment-panel" role="region" ariaLabel="Add a listening moment" onEscape={cancelMomentComposer}>
        <header><span><strong>Add a moment</strong><small title={`${momentTargetProject?.title ?? momentTarget?.projectSnapshot?.title ?? "Project"} · ${momentTargetTrack?.title ?? momentTarget?.trackSnapshot?.title ?? "Track"} · ${momentTargetTrack?.versionName ?? momentTarget?.trackSnapshot?.versionName ?? "Original"} · ${formatListenTime(momentTarget?.timeMs ?? displayElapsedMs)}`}>
          {momentTargetProject?.title ?? momentTarget?.projectSnapshot?.title ?? "Project"} · {momentTargetTrack?.title ?? momentTarget?.trackSnapshot?.title ?? "Track"} ({momentTargetTrack?.versionName ?? momentTarget?.trackSnapshot?.versionName ?? "Original"}) · {formatListenTime(momentTarget?.timeMs ?? displayElapsedMs)}
        </small></span><button type="button" onClick={cancelMomentComposer} aria-label="Cancel moment" disabled={savingMoment}><X size={16} /></button></header>
        {!momentTargetExists && <p className="listen-moment-target-warning" role="status">This track is no longer in the library. Your note stays here.</p>}
        <textarea ref={momentTextareaRef} value={momentDraft} onChange={(event) => setMomentDraft(event.target.value)} placeholder="What do you want to remember?" aria-label="Moment note" />
        <footer><span role="status">{momentStatus || "Timestamp captured · playback keeps going"}</span><div><button type="button" className="listen-utility-cancel" onClick={cancelMomentComposer} disabled={savingMoment}>Cancel</button><button type="button" onClick={saveMoment} disabled={savingMoment || !momentTarget}>{savingMoment ? "Saving…" : momentStatus ? "Retry save" : "Save moment"}<Check size={14} /></button></div></footer>
      </ListenUtilityLayer>}

      {utility?.type === "moment-reader" && momentReaderTrack && <ListenUtilityLayer className="listen-utility-panel listen-moment-reader" role="region" ariaLabel={`Moments on ${momentReaderTrack.title}`} onEscape={closeUtility}>
        <header><span><strong>{momentReaderTrack.title}</strong><small>{momentReaderProject?.title ?? "Removed project"} · {momentReaderMoments.length} {momentReaderMoments.length === 1 ? "moment" : "moments"}</small></span><button type="button" className="listen-moment-reader-close" onClick={closeUtility} aria-label="Close moment notes"><X size={16} /></button></header>
        {selectedMoment && <article className="listen-moment-thought">
          <div><time>{formatListenTime(selectedMoment.timeMs)}</time><small>{selectedMoment.isResolved ? "Resolved" : selectedMoment.state ?? "Moment"}</small></div>
          <p>{selectedMoment.text?.trim() || "No note has been added to this moment yet."}</p>
          <button type="button" onClick={() => onJumpToMoment?.(momentReaderProject, momentReaderTrack, selectedMoment)} disabled={!momentReaderProject || !momentReaderTrack}>Jump to {formatListenTime(selectedMoment.timeMs)}</button>
        </article>}
        <div className="listen-moment-reader-list" role="list" aria-label="All moments on this track">
          {[...momentReaderMoments].sort((left, right) => left.timeMs - right.timeMs).map((moment) => <div key={moment.id} role="listitem">
            <button type="button" className={moment.id === selectedMoment?.id ? "is-selected" : ""} onClick={() => selectMomentForReading(moment)} aria-pressed={moment.id === selectedMoment?.id}>
              <time>{formatListenTime(moment.timeMs)}</time><span>{moment.text?.trim() || "No note yet"}</span>
            </button>
          </div>)}
        </div>
      </ListenUtilityLayer>}

      {utility?.type === "overflow" && <ListenUtilityLayer className="listen-utility-panel listen-overflow-panel" role="region" ariaLabel="Track options" onEscape={closeUtility}>
        <header><span><strong>Track options</strong><small>{track?.title ?? "Selected track"}</small></span><button type="button" onClick={closeUtility} aria-label="Close track options"><X size={16} /></button></header>
        <button type="button" className="listen-overflow-details" onClick={() => { if (project && track) onOpenTrackDetails?.(project, track); }} disabled={!project || !track}><Info size={16} /><span>Track details</span><small>File metadata and versions</small></button>
      </ListenUtilityLayer>}
    </footer>

    {utility?.type === "notes" && notesProject && <ListenNotesUtility
      project={notesProject}
      projectAvailable={projects.some((item) => item.id === notesProject.id)}
      manager={noteManager}
      nativeAvailable={nativeAvailable}
      preferredTargetId={notesTarget?.targetId ?? track?.id}
      onFlushNotes={onFlushNotes}
      onClose={closeUtility}
      editorRef={notesEditorRef}
      retryRef={notesRetryRef}
      closeRef={notesCloseRef}
    />}
  </section>;

  return createPortal(surface, document.body);
}

function ListenUtilityLayer({ className, role = "region", ariaLabel, onEscape, children }) {
  const layerRef = useRef(null);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  useOverlayLayer({
    elementRef: layerRef,
    modal: false,
    trapFocus: true,
    initialFocus: false,
    onEscape: () => onEscapeRef.current?.(),
  });
  return <section ref={layerRef} data-overlay-layer className={className} role={role} aria-label={ariaLabel}>{children}</section>;
}

function ListenNotesUtility({ project, projectAvailable, manager, nativeAvailable, preferredTargetId, onFlushNotes, onClose, editorRef, retryRef, closeRef }) {
  const layerRef = useRef(null);
  useOverlayLayer({
    elementRef: layerRef,
    modal: true,
    trapFocus: true,
    getInitialFocus: () => editorRef.current,
    onEscape: () => closeRef.current?.(),
  });
  if (!project || typeof document === "undefined") return null;
  return createPortal(
    <div ref={layerRef} data-overlay-layer className="listen-notes-layer" role="dialog" aria-modal="true" aria-labelledby="library-notes-title" tabIndex={-1}>
      <div className="listen-notes-backdrop" aria-hidden="true" />
      <div className="listen-notes-drawer">
        <CarouselNotesSurface
          project={project}
          manager={manager}
          nativeAvailable={nativeAvailable}
          preferredTargetId={preferredTargetId}
          onFlushNotes={onFlushNotes}
          onClose={onClose}
          editorRef={editorRef}
          retryRef={retryRef}
          closeRef={closeRef}
          variant="listen"
          projectAvailable={projectAvailable}
        />
      </div>
    </div>,
    document.body,
  );
}
