import { DEFAULT_COVER_ARTWORK } from "../appearance/default-cover.js";
import { VolumePopover } from "../player/VolumePopover.jsx";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowCounterClockwise,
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
import { animateArtworkFlight, LISTEN_MOTION_DURATIONS } from "./artwork-motion.js";
import { getArtworkAtmosphere } from "./artwork-atmosphere.js";
import "./listen.css";

function formatListenTime(durationMs) {
  const seconds = Math.floor(Math.max(0, Number(durationMs) || 0) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function safeOriginValue(value) {
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
}

function ListenArtwork({ project, track }) {
  const identity = `${project?.id ?? ""}:${track?.id ?? ""}:${project?.artwork ?? ""}`;
  const [layers, setLayers] = useState(() => ({
    identity,
    current: { src: project?.artwork ?? "", projectId: project?.id ?? "", trackId: track?.id ?? "" },
    previous: null,
    phase: "rest",
  }));

  useLayoutEffect(() => {
    if (layers.identity === identity) return undefined;
    let frame;
    const timer = window.setTimeout(() => {
      setLayers((current) => current.identity === identity ? { ...current, previous: null, phase: "rest" } : current);
    }, 220);
    setLayers((current) => ({
      identity,
      current: { src: project?.artwork ?? "", projectId: project?.id ?? "", trackId: track?.id ?? "" },
      previous: current.current?.src ? current.current : null,
      phase: "waiting",
    }));
    frame = window.requestAnimationFrame(() => {
      setLayers((current) => current.identity === identity ? { ...current, phase: "moving" } : current);
    });
    return () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
    };
  }, [identity]);

  return <>
    {layers.previous && <img
      className={`listen-artwork-previous${layers.phase === "moving" ? " is-leaving" : ""}`}
      src={layers.previous.src}
      alt=""
      aria-hidden="true"
    />}
    <img
      className={`listen-artwork-current${layers.phase === "moving" ? " is-arriving" : ""}`}
      data-listen-artwork-image
      data-listen-artwork-project-id={project?.id ?? ""}
      data-listen-artwork-track-id={track?.id ?? ""}
      src={layers.current?.src || project?.artwork || ""}
      alt={project ? `${project.title} artwork` : ""}
    />
  </>;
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
  volumeUnavailableMessage = "",
  shuffleEnabled,
  repeatMode,
  utility,
  originRect,
  motionLaunch,
  customBackgroundActive = false,
  nativeAvailable,
  childDialogOpen = false,
  onClose,
  onWindowMouseDown,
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
  const focusVolumeOnOpen = useRef(true);
  const momentTextareaRef = useRef(null);
  const notesEditorRef = useRef(null);
  const notesRetryRef = useRef(null);
  const notesCloseRef = useRef(null);
  const utilityBeforeCloseRef = useRef("closed");
  const childDialogWasOpenRef = useRef(false);
  const idleTimerRef = useRef(null);
  const seekingRef = useRef(false);
  const idleRef = useRef(false);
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
  const [idle, setIdle] = useState(false);
  const [atmospherePalette, setAtmospherePalette] = useState(null);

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

  useLayoutEffect(() => {
    if (transition !== "opening" && transition !== "closing") return undefined;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const direction = transition;
    const fallbackDuration = reducedMotion ? 90 : direction === "opening" ? LISTEN_MOTION_DURATIONS.open : LISTEN_MOTION_DURATIONS.close;
    let completed = false;
    let timer;
    const finish = () => {
      if (completed) return;
      completed = true;
      window.clearTimeout(timer);
      if (direction === "opening") onOpened?.();
      else onClosed?.();
    };
    const surface = surfaceRef.current;
    const artwork = surface?.querySelector("[data-listen-artwork-image]");
    const returnArtwork = motionLaunch?.kind === "player"
      ? document.querySelector("[data-player-artwork]")
      : motionLaunch?.element;
    const source = direction === "opening" ? motionLaunch?.element : artwork;
    const destination = direction === "opening" ? artwork : returnArtwork;
    const flight = reducedMotion ? null : animateArtworkFlight(source, destination, {
      opener: motionLaunch?.kind ?? "carousel",
      direction,
      onFinish: finish,
    });
    timer = window.setTimeout(finish, fallbackDuration + (flight ? 40 : 0));
    return () => {
      completed = true;
      window.clearTimeout(timer);
      flight?.cancel();
    };
  }, [motionLaunch?.id, transition]);

  useEffect(() => {
    let current = true;
    setAtmospherePalette(null);
    if (project?.artwork === DEFAULT_COVER_ARTWORK) return;
    getArtworkAtmosphere(project?.artwork).then((palette) => {
      if (current) setAtmospherePalette(palette);
    });
    return () => { current = false; };
  }, [project?.artwork]);

  useEffect(() => {
    idleRef.current = idle;
  }, [idle]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || transition !== "open") {
      window.clearTimeout(idleTimerRef.current);
      if (idleRef.current) {
        idleRef.current = false;
        setIdle(false);
      }
      return undefined;
    }

    const clearIdleTimer = () => window.clearTimeout(idleTimerRef.current);
    const focusedControl = () => {
      const active = document.activeElement;
      return Boolean(active && surface.contains(active) && active.closest(".listen-header, .listen-controls"));
    };
    const blocked = () => utility?.type !== "closed"
      || childDialogOpen
      || Boolean(playbackError)
      || seekingRef.current
      || document.visibilityState === "hidden"
      || focusedControl();
    const schedule = () => {
      clearIdleTimer();
      if (blocked()) return;
      idleTimerRef.current = window.setTimeout(() => {
        if (!blocked()) {
          idleRef.current = true;
          setIdle(true);
        }
      }, 5000);
    };
    const interact = () => {
      if (idleRef.current) {
        idleRef.current = false;
        setIdle(false);
      }
      schedule();
    };
    const onFocusIn = () => {
      clearIdleTimer();
      if (idleRef.current) {
        idleRef.current = false;
        setIdle(false);
      }
    };
    const onFocusOut = () => window.requestAnimationFrame(schedule);
    const onPointerDown = (event) => {
      seekingRef.current = Boolean(event.target.closest(".waveform-input"));
      interact();
    };
    const onPointerUp = () => { seekingRef.current = false; interact(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        clearIdleTimer();
        if (idleRef.current) {
          idleRef.current = false;
          setIdle(false);
        }
      } else schedule();
    };
    surface.addEventListener("pointermove", interact, { passive: true });
    surface.addEventListener("pointerdown", onPointerDown, true);
    surface.addEventListener("pointerup", onPointerUp, true);
    surface.addEventListener("pointercancel", onPointerUp, true);
    surface.addEventListener("keydown", interact);
    surface.addEventListener("focusin", onFocusIn);
    surface.addEventListener("focusout", onFocusOut);
    document.addEventListener("visibilitychange", onVisibilityChange);
    schedule();
    return () => {
      clearIdleTimer();
      surface.removeEventListener("pointermove", interact);
      surface.removeEventListener("pointerdown", onPointerDown, true);
      surface.removeEventListener("pointerup", onPointerUp, true);
      surface.removeEventListener("pointercancel", onPointerUp, true);
      surface.removeEventListener("keydown", interact);
      surface.removeEventListener("focusin", onFocusIn);
      surface.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [childDialogOpen, playbackError, transition, utility?.type]);

  useEffect(() => {
    if (utility?.type === "moment-composer") momentTextareaRef.current?.focus({ preventScroll: true });
    if (utility?.type === "queue") surfaceRef.current?.querySelector(".listen-queue-close")?.focus({ preventScroll: true });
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
  const notesOpen = utility?.type === "notes";
  const repeatLabel = repeatMode === "track" ? "Repeat track" : repeatMode === "project" ? "Repeat project" : "Repeat off";
  const primaryLabel = isPreview ? `Play ${track?.title ?? "track"}` : isPlaying ? "Pause" : playbackState === "error" ? "Retry playback" : "Play";
  const originStyle = originRect ? {
    "--listen-origin-x": `${safeOriginValue(originRect.x)}px`,
    "--listen-origin-y": `${safeOriginValue(originRect.y)}px`,
    "--listen-origin-width": `${safeOriginValue(originRect.width)}px`,
    "--listen-origin-height": `${safeOriginValue(originRect.height)}px`,
  } : undefined;
  const atmosphereStyle = atmospherePalette ? {
    "--listen-art-top": atmospherePalette.top,
    "--listen-art-middle": atmospherePalette.middle,
    "--listen-art-bottom": atmospherePalette.bottom,
  } : undefined;

  function closeUtility() {
    utilityBeforeCloseRef.current = utility?.type ?? "closed";
    if (utility?.type === "notes") setNotesTarget(null);
    onCloseUtility?.();
    window.requestAnimationFrame(() => utilityTriggerRef.current?.focus({ preventScroll: true }));
  }

  function toggleUtility(type, trigger) {
    utilityTriggerRef.current = trigger;
    if (utility?.type === type) closeUtility();
    else onOpenUtility?.(type);
  }

  function openNotesUtility(trigger) {
    if (!project) return;
    utilityTriggerRef.current = trigger;
    setNotesTarget({ projectId: project.id, projectSnapshot: project, targetId: track?.id ?? "project" });
    onOpenUtility?.("notes");
  }

  function openMomentComposer(timeMs = displayElapsedMs, trigger) {
    if (!project || !track || !displayDurationMs) return;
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
    data-idle={idle ? "true" : undefined}
    data-custom-background={customBackgroundActive ? "true" : undefined}
    data-app-visible={document.visibilityState !== "hidden" ? "true" : "false"}
    data-has-origin={originRect ? "true" : undefined}
    data-origin-x={originRect ? safeOriginValue(originRect.x) : undefined}
    data-origin-y={originRect ? safeOriginValue(originRect.y) : undefined}
    data-origin-width={originRect ? safeOriginValue(originRect.width) : undefined}
    data-origin-height={originRect ? safeOriginValue(originRect.height) : undefined}
    style={{ ...originStyle, ...atmosphereStyle }}
    className="listen-surface"
    role="dialog"
    aria-modal="true"
    aria-labelledby="listen-track-title"
    tabIndex={-1}
    onMouseDown={(event) => {
      const header = surfaceRef.current?.querySelector(".listen-header");
      if (header && event.clientY <= header.getBoundingClientRect().bottom) onWindowMouseDown?.(event);
    }}
    onKeyDown={(event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey
        || childDialogOpen || utility?.type && utility.type !== "closed"
        || event.target.closest("input:not([type='range']), textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
      if (event.key.toLowerCase() === "m") {
        if (event.repeat || !project || !track || !displayDurationMs) return;
        event.preventDefault();
        event.stopPropagation();
        openMomentComposer(displayElapsedMs, document.activeElement);
        return;
      }
      if (event.key !== " " || event.target.closest("input")) return;
      event.preventDefault();
      if (event.repeat || !project || !track || (!isPreview && playbackState === "loading")) return;
      if (isPreview) onPlayDisplayed?.(project, track, displayElapsedMs);
      else onTogglePlayback?.();
    }}
  >
    <div className="listen-atmosphere" data-playing={isPlaying} aria-hidden="true">
      {project?.artwork && <img key={project.artwork} className="listen-color-wash" src={project.artwork} alt="" />}
      <div className="listen-color-ribbon listen-color-ribbon-near" />
      <div className="listen-color-ribbon listen-color-ribbon-far" />
    </div>
    <div className="listen-opening-bloom" aria-hidden="true">
      {project?.artwork && <img src={project.artwork} alt="" />}
    </div>
    <div className="listen-veil" aria-hidden="true" />
    <div className="listen-header" aria-hidden="true" />

    <div className="listen-stage" data-notes-open={notesOpen || undefined}>
    <main className="listen-main" inert={notesOpen} aria-hidden={notesOpen || undefined}>
      {project && track ? <>
        <div className="listen-artwork-frame" data-listen-artwork>
          <ListenArtwork project={project} track={track} />
        </div>
        <div className="listen-track-copy">
          <h1 id="listen-track-title">{track.title}</h1>
          <p>{project.title}{track.versionName && track.versionName !== "Original" ? ` · ${track.versionName}` : ""}</p>
        </div>
        {isPreview && hasOtherPlayback && <div className="listen-playing-from" role="status">
          <span>{playbackState === "playing" ? `Playing from ${playbackProject.title}` : `Playback is on ${playbackProject.title}`}</span>
          <button type="button" onClick={() => onBrowsePreview?.("playback")}>Go to playing</button>
        </div>}
        {!isPreview && playbackError && <p className="listen-playback-error" role="alert">{playbackError}</p>}
        {!nativeAvailable && <p className="listen-playback-hint" role="status">Open the native OPAL app to play local audio.</p>}
        {nativeAvailable && track.source?.kind === "local" && !track.managedFilePath && <p className="listen-playback-hint" role="status">Audio file unavailable. Restore the track file, then try again.</p>}
      </> : <div className="listen-empty-state">
        <h1 id="listen-track-title">This track is unavailable</h1>
        <p>Choose another track from the library, then open Listen again.</p>
      </div>}
    </main>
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
    </div>

    <footer className="listen-controls">
      <button ref={collapseRef} type="button" className="listen-collapse" onClick={() => notesOpen ? notesCloseRef.current?.() : onClose?.()} aria-label={notesOpen ? "Close Notes" : (motionLaunch?.returnLabel ?? "Back to Library")}>
        <ArrowCounterClockwise size={14} aria-hidden="true" /><span>{notesOpen ? "Close Notes" : (motionLaunch?.returnLabel ?? "Back to Library")}</span>
      </button>
      <div className="listen-transport">
        <div className="listen-primary-transport">
          <button type="button" onClick={() => isPreview ? onBrowsePreview?.(-1) : onPrevious?.()} disabled={!project || !track} title="Previous track" aria-label="Previous track"><SkipBack size={19} weight="fill" /></button>
          <button type="button" className="listen-primary-play" onClick={() => isPreview ? onPlayDisplayed?.(project, track, displayElapsedMs) : onTogglePlayback?.()} disabled={!project || !track || (!isPreview && playbackState === "loading")} title={`${isPreview ? "Play preview" : primaryLabel} (Space)`} aria-label={primaryLabel} aria-keyshortcuts="Space">
            {isPlaying ? <Pause size={23} weight="fill" /> : <Play className="listen-primary-play-glyph" size={23} weight="fill" />}
          </button>
          <button type="button" onClick={() => isPreview ? onBrowsePreview?.(1) : onNext?.()} disabled={!project || !track} title="Next track" aria-label="Next track"><SkipForward size={19} weight="fill" /></button>
        </div>
      <div className="listen-waveform-row">
        <time>{formatListenTime(displayElapsedMs)}</time>
        <div className="listen-waveform-channel">
          {project && track ? <WaveformProgress
            id={seekId}
            track={track}
            progress={progress}
            durationMs={displayDurationMs}
            showWaveform={track.source?.kind === "local"}
            moments={track.moments ?? []}
            selectedMomentId={momentReaderTarget?.trackId === track.id ? momentReaderTarget.momentId : undefined}
            groupCrowdedMoments
            onSelectMoment={notesOpen ? undefined : (moment, trigger) => openMomentReader(moment, trigger)}
            onSelectMomentGroup={notesOpen ? undefined : (group, trigger) => openMomentReader(group, trigger)}
            onChange={handlePositionChange}
            onCreateMoment={notesOpen ? undefined : (timeMs, trigger) => openMomentComposer(timeMs, trigger)}
            formatTime={formatListenTime}
          /> : <div className="listen-waveform-placeholder" role="status">No track selected</div>}
        </div>
        <time>{formatListenTime(displayDurationMs)}</time>
      </div>
        <div className="listen-transport-side listen-transport-right">
          <button
            type="button"
            className={utility?.type === "notes" ? "is-on" : ""}
            onClick={(event) => notesOpen ? notesCloseRef.current?.() : openNotesUtility(event.currentTarget)}
            aria-label={notesOpen ? "Close Notes" : "Open Notes for this version"}
            aria-expanded={utility?.type === "notes"}
            title="Notes"
            disabled={!project || !track}
          ><Notebook size={19} /></button>

          <button
            type="button"
            className={utility?.type === "queue" ? "is-on" : ""}
            disabled={notesOpen}
            onClick={(event) => toggleUtility("queue", event.currentTarget)}
            aria-label={hasOtherPlayback ? `Open queue for ${playbackProject.title}` : "Open playback queue"}
            aria-expanded={utility?.type === "queue"}
            title={hasOtherPlayback ? `Current queue · ${playbackProject.title}` : "Current playback queue"}
          ><ListBullets size={19} /></button>
          <div className="listen-volume-anchor">
            <button
              type="button" data-volume-trigger
              className={utility?.type === "volume" ? "is-on" : ""}
              disabled={notesOpen}
              onClick={(event) => {
                focusVolumeOnOpen.current = event.detail === 0;
                toggleUtility("volume", event.currentTarget);
              }}
              aria-label={utility?.type === "volume" ? "Close global volume" : "Open global volume"}
              aria-expanded={utility?.type === "volume"}
              title="Global volume"
            >{muted ? <SpeakerX size={19} /> : <SpeakerHigh size={19} />}</button>
            {utility?.type === "volume" && <VolumePopover
              className="listen-volume-popover"
              initialFocus={focusVolumeOnOpen.current}
              volume={volume}
              muted={muted}
              onChange={onVolumeChange}
              onToggleMute={onToggleMute}
              onClose={closeUtility}
              unavailableMessage={volumeUnavailableMessage}
            />}
          </div>
          <button
            type="button"
            className={utility?.type === "overflow" ? "is-on" : ""}
            disabled={notesOpen}
            onClick={(event) => toggleUtility("overflow", event.currentTarget)}
            aria-label="Open track options"
            aria-expanded={utility?.type === "overflow"}
            title="Track options"
          ><DotsThree size={21} /></button>
        </div>
      </div>
      {!displayDurationMs && project && track && <p className="listen-duration-fallback" role="status">Track duration is unavailable. Seeking will be enabled when metadata is available.</p>}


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

      {utility?.type === "moment-composer" && <ListenUtilityLayer className="listen-utility-panel listen-moment-panel" role="region" ariaLabel="Add a listening moment" onEscape={cancelMomentComposer}>
        <header><span><strong>Add a moment</strong><small title={`${momentTargetProject?.title ?? momentTarget?.projectSnapshot?.title ?? "Project"} · ${momentTargetTrack?.title ?? momentTarget?.trackSnapshot?.title ?? "Track"} · ${momentTargetTrack?.versionName ?? momentTarget?.trackSnapshot?.versionName ?? "Original"} · ${formatListenTime(momentTarget?.timeMs ?? displayElapsedMs)}`}>
          {momentTargetProject?.title ?? momentTarget?.projectSnapshot?.title ?? "Project"} · {momentTargetTrack?.title ?? momentTarget?.trackSnapshot?.title ?? "Track"} ({momentTargetTrack?.versionName ?? momentTarget?.trackSnapshot?.versionName ?? "Original"}) · {formatListenTime(momentTarget?.timeMs ?? displayElapsedMs)}
        </small></span><button type="button" onClick={cancelMomentComposer} aria-label="Cancel moment" disabled={savingMoment}><X size={16} /></button></header>
        {!momentTargetExists && <p className="listen-moment-target-warning" role="status">This track is no longer in the library. Your note stays here.</p>}
        <textarea ref={momentTextareaRef} value={momentDraft} onChange={(event) => setMomentDraft(event.target.value)} placeholder="What do you want to remember?" aria-label="Moment note" />
        <footer><span role="status">{momentStatus}</span><div><button type="button" className="listen-utility-cancel" onClick={cancelMomentComposer} disabled={savingMoment}>Cancel</button><button type="button" onClick={saveMoment} disabled={savingMoment || !momentTarget}>{savingMoment ? "Saving…" : momentStatus ? "Retry save" : "Save moment"}<Check size={14} /></button></div></footer>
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

      {utility?.type === "overflow" && <ListenUtilityLayer className="listen-utility-panel listen-overflow-panel" role="region" ariaLabel="Listening options" onEscape={closeUtility}>
        <header><span><strong>Listening options</strong></span><button type="button" onClick={closeUtility} aria-label="Close track options"><X size={16} /></button></header>
        <div className="listen-options">
          <button type="button" onClick={onToggleShuffle} aria-pressed={shuffleEnabled}><Shuffle size={16} />{shuffleEnabled ? "Shuffle on" : "Shuffle off"}</button>
          <button type="button" onClick={onToggleRepeat}>{repeatMode === "track" ? <RepeatOnce size={16} /> : <Repeat size={16} />}{repeatLabel}</button>
          <button type="button" onClick={() => openMomentComposer()} disabled={!project || !track || !displayDurationMs} title="Add a moment at the playhead (M)" aria-keyshortcuts="M"><NotePencil size={16} />Add moment</button>
        </div>
        <button type="button" className="listen-overflow-details" onClick={() => { if (project && track) onOpenTrackDetails?.(project, track); }} disabled={!project || !track}><Info size={16} /><span>Track details</span><small>File metadata and versions</small></button>
      </ListenUtilityLayer>}
    </footer>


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
  const closeTimerRef = useRef(null);
  const closingRef = useRef(false);
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  function closeAfterMotion() {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    closeTimerRef.current = window.setTimeout(() => onCloseRef.current?.(), reducedMotion ? 90 : 180);
  }

  useOverlayLayer({
    elementRef: layerRef,
    getInitialFocus: () => editorRef.current,
    onEscape: () => closeRef.current?.(),
  });
  if (!project || typeof document === "undefined") return null;
  return (
    <div ref={layerRef} data-overlay-layer data-closing={closing ? "true" : undefined} className="listen-notes-layer" role="dialog" aria-labelledby="library-notes-title" tabIndex={-1} onClick={(event) => { if (event.target === event.currentTarget) closeRef.current?.(); }}>
      <div className="listen-notes-drawer" data-closing={closing ? "true" : undefined} inert={closing}>
        <CarouselNotesSurface
          project={project}
          manager={manager}
          nativeAvailable={nativeAvailable}
          preferredTargetId={preferredTargetId}
          onFlushNotes={onFlushNotes}
          onClose={closeAfterMotion}
          editorRef={editorRef}
          retryRef={retryRef}
          closeRef={closeRef}
          variant="listen"
          projectAvailable={projectAvailable}
        />
      </div>
    </div>
  );
}
