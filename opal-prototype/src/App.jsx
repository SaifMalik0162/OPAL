import { groupTracks, currentVersions, playbackTracks } from "./project-tracks.js";
import { createProjectRequestGuard, createProjectRefreshQueue, mergeProjectSnapshot } from "./project-refresh.js";
import { ReviewEntry } from "./alpha-six/ReviewJourney.jsx";
import { momentSections } from "./alpha-six/moments-panel.js";
import { MetadataEditor } from "./MetadataEditor.jsx";
import { carouselSlots } from "./carousel-slots.js";
import { CarouselEmptySleeve, EmptyProjectCarousel } from "./CarouselEmptySleeves.jsx";
import { DEFAULT_COVER_ARTWORK } from "./appearance/default-cover.js";
import { HeaderLayoutSwitch, HeaderSort } from "./HeaderControls.jsx";
import { LocalProfilePopover } from "./LocalProfilePopover.jsx";
import { VolumePopover } from "./player/VolumePopover.jsx";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useId } from "react";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createPortal } from "react-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { check } from "@tauri-apps/plugin-updater";
import { exit, relaunch } from "@tauri-apps/plugin-process";
import { selectTrackRange, insertTrackSelection } from "./track-selection.js";
import packageMetadata from "../package.json";
import { readProjectPreference, writeProjectPreference, sortProjectGroups } from "./project-preferences.js";
import { Onboarding } from "./Onboarding.jsx";
import { CinematicWelcome } from "./CinematicWelcome.jsx";
import { useWelcomeArrival } from "./useWelcomeArrival.js";
import { WhatsNew, WHATS_NEW_RELEASE } from "./WhatsNew.jsx";
import { releaseNotesStorageKey, shouldShowReleaseNotes } from "./release-onboarding.js";
import { NoticeBanner } from "./NoticeBanner.jsx";
import { UpdateDialog } from "./UpdateDialog.jsx";
import { CarouselTrackPreview } from "./CarouselTrackPreview.jsx";
import { AppleMusicIcon } from "./AppleMusicIcon.jsx";
import { AppleMusicLinkDialog } from "./AppleMusicLinkDialog.jsx";
import { SpotifyLinkDialog } from "./SpotifyLinkDialog.jsx";
import "./provider-tracks.css";
import { ListenSurface } from "./listen/ListenSurface.jsx";
import { clampPreviewPosition } from "./listen/listen-state.js";
import { resolveCarouselListenTarget, resolveFloatingListenTarget } from "./listen/listen-target.js";
import { AppearanceDialog } from "./appearance/AppearanceDialog.jsx";
import { applyAppearanceToDocument } from "./appearance/themes.js";
import { DEFAULT_APPEARANCE, writeAppearancePreference } from "./appearance/preferences.js";
import { waitForImage } from "./appearance/image.js";
import { animateCover, measureCover } from "./cover-transition.js";
import { TrackPlaybackIndicator } from "./TrackPlaybackIndicator.jsx";
import { isCurrentPlaybackRequest, previousQueueIndex, repeatQueueIndex, shuffleQueue } from "./playback-queue.js";
import { remainingGapMilliseconds } from "./playback-gap.js";
import { reconcilePlayingQueue } from "./queue-state.js";
import { createNoteStore, noteKeyForContext, noteKeyParts } from "./note-store.js";
import { createNoteContextManager } from "./notes/note-context.js";
import { useNoteContext } from "./notes/useNoteContext.js";
import { CarouselNotesSurface } from "./notes/CarouselNotesSurface.jsx";
import { playbackErrorMessage } from "./audio-playback-error.js";
import { serializeDiagnosticsReport } from "./diagnostics-report.js";
import { WaveformProgress } from "./player/WaveformProgress.jsx";
import { createInitialListenState, listenStateReducer } from "./listen/listen-state.js";
import { useOverlayLayer } from "./useOverlayLayer.js";
import { hasActiveOverlay } from "./overlay-coordinator.js";
import { DialogFrame } from "./DialogFrame.jsx";
import { AlphaWorkspace } from "./alpha-six/AlphaWorkspace.jsx";
import {
  ArrowsDownUp,
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowSquareOut,
  ArrowUpRight,
  Broadcast,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  CheckCircle,
  CircleNotch,
  CloudCheck,
  Copy,
  Database,
  DotsThree,
  DotsSixVertical,
  Export,
  FileAudio,
  FolderOpen,
  GearSix,
  Headphones,
  Info,
  ImageSquare,
  LockKey,
  ListBullets,
  MagnifyingGlass,
  NotePencil,
  Pause,
  Play,
  Plus,
  Minus,
  PaperPlaneTilt,
  Queue,
  Repeat,
  RepeatOnce,
  Shuffle,
  SlidersHorizontal,
  Rewind,
  SpotifyLogo,
  FastForward,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  SpeakerX,
  ShareNetwork,
  Sparkle,
  ShieldCheck,
  Trash,
  WarningCircle,
  Waveform,
  UserCircle,
  X,
} from "@phosphor-icons/react";

const AUDIO_EXTENSIONS = ["wav", "mp3", "flac", "aiff", "aif", "m4a"];
const AUDIO_FILTERS = [{ name: "Audio", extensions: AUDIO_EXTENSIONS }];
const ARTWORK_FILTERS = [{ name: "Artwork", extensions: ["png", "jpg", "jpeg", "webp"] }];
const PLAYBACK_STORAGE_KEY = "opal-playback-v1";
const SORT_STORAGE_KEY = "opal-sort-v1";
const WELCOME_STORAGE_KEY = "opal-welcome-v1";
const APP_VERSION = packageMetadata.version;
const WHATS_NEW_STORAGE_KEY = releaseNotesStorageKey(WHATS_NEW_RELEASE.version);
const IS_DEVELOPMENT_BUILD = import.meta.env.DEV || import.meta.env.VITE_OPAL_DEVELOPMENT === "1";
const CAPSULES_ENABLED = false;
const SEQUENCE_ROOM_ENABLED = false;

function containsAudioFiles(paths) {
  return paths.some((path) => {
    const extension = path.match(/\.([^./\\]+)$/)?.[1]?.toLowerCase();
    return AUDIO_EXTENSIONS.includes(extension);
  });
}

function libraryCardAtDropPosition(position) {
  // Wry 0.55 forwards client pixels on Windows and view coordinates on macOS and Linux.
  const scale = /Win/i.test(navigator.platform) ? window.devicePixelRatio : 1;
  const card = document.elementFromPoint(position.x / scale, position.y / scale)?.closest("[data-audio-drop-project]");
  if (!card) return null;
  return { projectId: card.dataset.audioDropProject, key: card.dataset.audioDropKey };
}

function isRecoveryError(value) {
  return String(value).startsWith("RECOVERY_REQUIRED:");
}

function isCompatibilityError(value) {
  return String(value).startsWith("COMPATIBILITY_REQUIRED:");
}

function compatibilityMessage(value) {
  return String(value).replace(/^COMPATIBILITY_REQUIRED:\s*/, "");
}

function formatBytes(value) {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / (1024 ** index)).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function capsuleDeletionWarning(impact = {}) {
  const capsules = Number(impact.affectedCapsules ?? 0);
  const responses = Number(impact.affectedResponses ?? 0);
  if (!capsules && !responses) return "";
  const capsuleLabel = `${capsules} listening Capsule${capsules === 1 ? "" : "s"}`;
  const responseLabel = `${responses} response${responses === 1 ? "" : "s"}`;
  return ` This also deletes ${capsuleLabel} and ${responseLabel}; their local references will stop opening.`;
}

function hydrateProject(project) {
  const tracks = (project.tracks ?? []).map((track) => ({
    ...track,
    source: track.source ?? { kind: "local" },
    groupId: track.groupId ?? track.id,
    sourceTitle: track.sourceTitle ?? track.title,
    versionName: track.versionName ?? "Original",
    versionPosition: track.versionPosition ?? 0,
    isCurrent: track.isCurrent ?? true,
    versionCount: track.versionCount ?? 1,
    moments: (track.moments ?? []).map((moment) => ({
      ...moment,
      timeMs: moment.timeMs ?? 0,
      state: moment.state ?? "question",
      text: moment.text ?? "",
      isResolved: moment.isResolved ?? false,
    })),
  }));
  const providerArtwork = tracks.find((track) => track.source?.kind === "appleMusic" && track.source.artworkUrl)?.source.artworkUrl;
  return {
    ...project,
    artwork: isTauri() && project.artworkPath ? convertFileSrc(project.artworkPath) : project.artworkRef ? DEFAULT_COVER_ARTWORK : providerArtwork ?? DEFAULT_COVER_ARTWORK,
    type: project.typeLabel,
    year: String(project.year),
    tracks,
    transitions: (project.transitions ?? []).map((transition) => ({
      ...transition,
      gapMs: transition.gapMs ?? 0,
      note: transition.note ?? "",
    })),
  };
}

function hydrateCapsule(capsule) {
  return {
    ...capsule,
    artwork: isTauri() && capsule.artworkPath ? convertFileSrc(capsule.artworkPath) : DEFAULT_COVER_ARTWORK,
    tracks: (capsule.tracks ?? []).map((track) => ({
      ...track,
      groupId: track.groupId ?? track.id,
      versionName: track.versionName ?? "Original",
      moments: track.moments ?? [],
    })),
    projectNote: capsule.projectNote ?? null,
    transitions: capsule.transitions ?? [],
    responses: capsule.responses ?? [],
  };
}

function readPlaybackSnapshot() {
  try {
    return JSON.parse(window.localStorage.getItem(PLAYBACK_STORAGE_KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
}

function readSortPreference() {
  try {
    return window.localStorage.getItem(SORT_STORAGE_KEY) ?? "updated";
  } catch {
    return "updated";
  }
}

function formatTime(durationMs) {
  if (!durationMs || durationMs < 0) return "0:00";
  const seconds = Math.floor(durationMs / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const MOMENT_STATES = ["keep", "change", "question", "idea"];
const MOMENT_STATE_LABELS = { keep: "Keep", change: "Change", question: "Question", idea: "Idea" };

function momentStateLabel(state) {
  return MOMENT_STATE_LABELS[state] ?? "Question";
}

function trackGroupId(track) {
  return track?.groupId ?? track?.id ?? "";
}

function isAppleMusicTrack(track) { return track?.source?.kind === "appleMusic"; }
function isSpotifyLinkTrack(track) { return track?.source?.kind === "spotifyLink"; }

function openProviderUrl(url) {
  if (!url) return;
  if (isTauri()) invoke("openProviderUrl", { url }).catch((error) => console.error("Could not open provider link", error));
  else {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" || !["music.apple.com", "open.spotify.com", "spotify.link"].includes(parsed.hostname.toLowerCase())) return;
      window.open(parsed.toString(), "_blank", "noopener,noreferrer");
    } catch { /* Ignore malformed saved provider URLs in preview mode. */ }
  }
}

function sequenceTransition(project, fromTrack, toTrack) {
  const fromGroupId = trackGroupId(fromTrack);
  const toGroupId = trackGroupId(toTrack);
  return project?.transitions?.find((transition) => transition.fromGroupId === fromGroupId && transition.toGroupId === toGroupId) ?? null;
}

function formatGap(gapMs) {
  const seconds = Math.round(Math.max(0, Number(gapMs) || 0) / 1000);
  return seconds ? `+${seconds}s` : "Cut";
}

function App({ initialAppearance = DEFAULT_APPEARANCE, canReconcileAppearanceAssets = true }) {
  useLayoutEffect(() => {
    function resizeLayout() {
      // Match the 1240 × 820 windowed composition, with a height limit for
      // ultrawide and short windows. OS display scaling is already in CSS pixels.
      const scale = Math.max(1, Math.min(2.5, window.innerWidth / 1240, window.innerHeight / 820));
      document.documentElement.style.setProperty("--layout-scale", String(scale));
    }
    resizeLayout();
    window.addEventListener("resize", resizeLayout);
    return () => {
      window.removeEventListener("resize", resizeLayout);
      document.documentElement.style.removeProperty("--layout-scale");
    };
  }, []);
  const savedPlayback = useMemo(readPlaybackSnapshot, []);
  const [appleMusicAvailable, setAppleMusicAvailable] = useState(false);
  useEffect(() => {
    if (!isTauri()) return undefined;
    let active = true;
    invoke("appleMusicStatus").then((status) => {
      if (active) setAppleMusicAvailable(Boolean(status.available));
    }).catch(() => {
      if (active) setAppleMusicAvailable(false);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const platform = navigator.platform || navigator.userAgent;
    document.documentElement.dataset.platform = isTauri() && /Mac/i.test(platform) ? "macos" : "other";
    return () => delete document.documentElement.dataset.platform;
  }, []);
  const [activeView, setActiveView] = useState("library");
  const [alphaWorkspace, setAlphaWorkspace] = useState(null);
  const [reviewOpenOnly,setReviewOpenOnly]=useState(false);
  const [libraryLayout, setLibraryLayout] = useState("carousel");
  const libraryPositionRef = useRef(null);
  const coverTransitionRef = useRef(null);
  const stageRef = useRef(null);
  const [projects, setProjects] = useState([]);
  const projectRequests = useRef(null);
  if (!projectRequests.current) projectRequests.current = createProjectRequestGuard();
  const projectRefreshQueue = useRef(null);
  const profileStats = useMemo(() => {
    const tracks = projects.flatMap(currentVersions);
    return { projects: projects.length, tracks: tracks.length, durationMs: tracks.reduce((sum, track) => sum + (Number(track.durationMs) > 0 ? Number(track.durationMs) : 0), 0) };
  }, [projects]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dismissNotice = useCallback(() => setNotice(""), []);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [compatibilityMode, setCompatibilityMode] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(() => {
    if (!isTauri()) return false;
    try {
      return localStorage.getItem(WELCOME_STORAGE_KEY) !== "seen";
    } catch {
      return true;
    }
  });
  const releaseIntroPlayed = useRef(false);
  const showWelcome = welcomeOpen && !loading && !recoveryMode && !compatibilityMode;
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNewPreview, setWhatsNewPreview] = useState(false);
  const showWhatsNew = whatsNewOpen && !loading && !recoveryMode && !compatibilityMode;
  const welcomeArrival=useWelcomeArrival(showWelcome || showWhatsNew);

  useEffect(() => {
    if (shouldShowReleaseNotes({ development: IS_DEVELOPMENT_BUILD, native: isTauri(), appVersion: APP_VERSION,
      releaseVersion: WHATS_NEW_RELEASE.version, loading, recoveryMode, compatibilityMode, welcomeVisible: showWelcome,
      readSeen: () => localStorage.getItem(WHATS_NEW_STORAGE_KEY) })) setWhatsNewOpen(true);
  }, [loading, recoveryMode, compatibilityMode, showWelcome]);

  const [selectedId, setSelectedId] = useState("");
  const [focusedTrackId, setFocusedTrackId] = useState("");
  const [playingProjectId, setPlayingProjectId] = useState(savedPlayback.projectId ?? "");
  const [playingTrackId, setPlayingTrackId] = useState(savedPlayback.trackId ?? "");
  const [playbackState, setPlaybackState] = useState("idle");
  const [playbackError, setPlaybackError] = useState("");
  const [elapsedMs, setElapsedMs] = useState(Number.isFinite(savedPlayback.positionMs) ? savedPlayback.positionMs : 0);
  const [durationMs, setDurationMs] = useState(Number.isFinite(savedPlayback.durationMs) ? savedPlayback.durationMs : 0);
  const [volume, setVolume] = useState(Number.isFinite(savedPlayback.volume) ? savedPlayback.volume : 72);
  const [muted, setMuted] = useState(Boolean(savedPlayback.muted));
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [playerMenuOpen, setPlayerMenuOpen] = useState(false);
  const [shuffleEnabled, setShuffleEnabled] = useState(false);
  const [repeatMode, setRepeatMode] = useState("off");
  const [profileOpen, setProfileOpen] = useState(false);
  const [developmentBadgeVisible, setDevelopmentBadgeVisible] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearance, setAppearance] = useState(initialAppearance);
  const [appearancePreview, setAppearancePreview] = useState(null);
  const [appearanceAssetUrl, setAppearanceAssetUrl] = useState(null);
  const [appearanceAssetLoading, setAppearanceAssetLoading] = useState(Boolean(initialAppearance.custom?.assetId));
  const [appearanceAssetMissing, setAppearanceAssetMissing] = useState(false);
  const [appearanceAssetsReady, setAppearanceAssetsReady] = useState(!isTauri() || !canReconcileAppearanceAssets);
  const appearanceMaintenanceRef = useRef(false);
  const [storageInfo, setStorageInfo] = useState(null);
  const [storageError, setStorageError] = useState("");
  const [updateOpen, setUpdateOpen] = useState(false);
  const [updateBannerPreview, setUpdateBannerPreview] = useState(0);
  const [updateCardPreviewOpen, setUpdateCardPreviewOpen] = useState(false);
  const showUpdateBannerPreview = (import.meta.env.DEV || import.meta.env.VITE_OPAL_DEVELOPMENT === "1") && updateBannerPreview > 0;
  const [availableUpdate, setAvailableUpdate] = useState(null);
  const [updateStatus, setUpdateStatus] = useState("idle");
  const [updateError, setUpdateError] = useState("");
  const [updateProgress, setUpdateProgress] = useState({ received: 0, total: 0 });
  const [libraryOperation, setLibraryOperation] = useState("");
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState(null);
  const [diagnosticsNotice, setDiagnosticsNotice] = useState("");
  const [trackInfo, setTrackInfo] = useState(null);
  const versionPromotionRef = useRef(false);
  const [confirmState, setConfirmState] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sortMode, setSortMode] = useState(readSortPreference);
  const [projectSortPreferences, setProjectSortPreferences] = useState({});
  const [projectSection, setProjectSection] = useState("tracks");
  const [noteTargetId, setNoteTargetId] = useState(null);
  const [listenUiState, dispatchListenUi] = useReducer(listenStateReducer, undefined, createInitialListenState);
  const [listenOriginRect, setListenOriginRect] = useState(null);
  const [listenMotionLaunch, setListenMotionLaunch] = useState(null);
  const listenMotionSequenceRef = useRef(0);
  const listenReturnFocusRef = useRef(null);
  const lastListenSelectionRef = useRef(new Map());
  const [selectedMomentId, setSelectedMomentId] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importTargetId, setImportTargetId] = useState("");
  const [importTargetGroupId, setImportTargetGroupId] = useState("");
  const [importProgress, setImportProgress] = useState(null);
  const [duplicatePaths, setDuplicatePaths] = useState([]);
  const [importActive, setImportActive] = useState(false);
  const [addTracksTarget, setAddTracksTarget] = useState(null);
  const [appleMusicLinkProjectId, setAppleMusicLinkProjectId] = useState("");
  const [spotifyLinkProjectId, setSpotifyLinkProjectId] = useState("");
  const [libraryDropTarget, setLibraryDropTarget] = useState(null);
  const [capsule, setCapsule] = useState(null);
  const [capsuleSummaries, setCapsuleSummaries] = useState([]);
  const [capsuleShelfLoading, setCapsuleShelfLoading] = useState(false);
  const [capsuleUnlockTarget, setCapsuleUnlockTarget] = useState(null);
  const [capsuleUnlockError, setCapsuleUnlockError] = useState("");
  const [capsuleCreateOpen, setCapsuleCreateOpen] = useState(false);
  const [capsuleResponseOpen, setCapsuleResponseOpen] = useState(false);
  const audioRef = useRef(null);
  const playbackRef = useRef({ requestId: 0, project: null, projectId: "", trackId: "", queue: [], index: -1, sequenceMode: false, gapTimer: null, gapEndsAt: null, gapRemainingMs: 0 });
  const shuffleRef = useRef(false);
  const repeatRef = useRef("off");
  const lastTimeUpdateRef = useRef(0);
  const lastPlaybackPersistRef = useRef(0);
  const momentShortcutRef = useRef(null);
  const momentUndoBusyRef = useRef(false);
  const noteStoreRef = useRef(null);
  const noteContextManagerRef = useRef(null);
  const searchInputRef = useRef(null);
  const searchToggleRef = useRef(null);

  useLayoutEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);
  const closeInProgressRef = useRef(false);
  const importActiveProjectsRef = useRef(new Set());
  const lastImportRequestRef = useRef(null);
  const capsulePasswordRef = useRef("");

  if (!noteStoreRef.current) noteStoreRef.current = createNoteStore(window.localStorage);
  if (!noteContextManagerRef.current) noteContextManagerRef.current = createNoteContextManager(noteStoreRef.current);

  useEffect(() => {
    if (!isTauri() || !canReconcileAppearanceAssets || appearanceMaintenanceRef.current) return;
    appearanceMaintenanceRef.current = true;
    const protectedAssetIds = initialAppearance.custom?.assetId ? [initialAppearance.custom.assetId] : [];
    void invoke("reconcileAppearanceBackgrounds", { protectedAssetIds })
      .catch((reconcileError) => {
        console.warn("OPAL could not clean unused appearance images", reconcileError);
      })
      .finally(() => setAppearanceAssetsReady(true));
  }, [canReconcileAppearanceAssets, initialAppearance]);

  useEffect(() => {
    const assetId = appearance.custom?.assetId;
    if (!isTauri() || !assetId) {
      setAppearanceAssetUrl(null);
      setAppearanceAssetLoading(false);
      setAppearanceAssetMissing(false);
      return undefined;
    }

    let cancelled = false;
    setAppearanceAssetLoading(true);
    setAppearanceAssetMissing(false);
    void invoke("resolveAppearanceBackground", { assetId })
      .then(async (path) => {
        if (!path) throw new Error("Saved background image is unavailable.");
        const url = convertFileSrc(path);
        await waitForImage(url);
        if (!cancelled) setAppearanceAssetUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          setAppearanceAssetUrl(null);
          setAppearanceAssetMissing(true);
        }
      })
      .finally(() => {
        if (!cancelled) setAppearanceAssetLoading(false);
      });
    return () => { cancelled = true; };
  }, [appearance.custom?.assetId]);

  const visibleAppearance = appearancePreview?.appearance ?? appearance;
  const visibleBackgroundUrl = appearancePreview?.backgroundUrl ??
    (visibleAppearance.custom?.assetId === appearance.custom?.assetId ? appearanceAssetUrl : null);

  useLayoutEffect(() => {
    applyAppearanceToDocument(visibleAppearance, {
      backgroundUrl: visibleBackgroundUrl,
      allowIncomplete: visibleAppearance.themeId === "custom" && appearanceAssetLoading,
    });
  }, [visibleAppearance, visibleBackgroundUrl, appearanceAssetLoading]);

  useEffect(() => {
    if (!isTauri() || import.meta.env.DEV || import.meta.env.VITE_OPAL_DEVELOPMENT === "1") return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const update = await check();
        if (!cancelled && update) setAvailableUpdate(update);
      } catch {
        // Network or feed errors stay quiet during the automatic check.
      }
    }, 1800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const selectedProject = projects.find((project) => project.id === selectedId) ?? null;
  const projectSortPreference = useMemo(
    () => projectSortPreferences[selectedId] ?? readProjectPreference(selectedId),
    [selectedId, projectSortPreferences],
  );
  function updateProjectSort(patch) {
    if (!selectedProject) return;
    const projectId = selectedProject.id;
    const currentPreference = projectSortPreferences[projectId] ?? readProjectPreference(projectId);
    setProjectSortPreferences((current) => ({
      ...current,
      [projectId]: { ...(current[projectId] ?? currentPreference), ...patch },
    }));
    writeProjectPreference(projectId, patch);
  }
  function changeProjectSortMode(mode) {
    updateProjectSort({ sortMode: mode, sortDirection: mode === "fileCreated" || mode === "fileModified" ? "desc" : "asc" });
  }
  const playingProject = projects.find((project) => project.id === playingProjectId) ?? null;
  const playingTrack = playingProject?.tracks.find((track) => track.id === playingTrackId) ?? null;
  const activePlaybackProject = playbackRef.current.projectId
    ? projects.find((project) => project.id === playbackRef.current.projectId) ?? playbackRef.current.project
    : null;
  const activePlaybackTrack = activePlaybackProject?.tracks.find((track) => track.id === playbackRef.current.trackId)
    ?? playbackRef.current.project?.tracks.find((track) => track.id === playbackRef.current.trackId)
    ?? null;
  const listenBinding = listenUiState.listen.binding;
  const listenProject = listenBinding.type === "preview"
    ? projects.find((project) => project.id === listenBinding.projectId) ?? null
    : activePlaybackProject;
  const listenTrack = listenBinding.type === "preview"
    ? listenProject?.tracks.find((track) => track.id === listenBinding.trackId) ?? null
    : activePlaybackTrack;
  const listenSurfaceActive = listenUiState.listen.transition !== "closed";
  const displayProject = playingProject ?? selectedProject;
  const selectedPlaybackTracks = useMemo(() => playbackTracks(selectedProject), [selectedProject]);
  const displayTrack = playingTrack ?? selectedPlaybackTracks[0] ?? null;
  momentShortcutRef.current = { project: displayProject, track: displayTrack, timeMs: elapsedMs, durationMs: durationMs || displayTrack?.durationMs || 0 };
  const displayTrackQueue = useMemo(() => playbackTracks(displayProject), [displayProject]);
  const displayTrackIndex = displayTrackQueue.findIndex((track) => track.id === displayTrack?.id);
  const displayQueueIndex = displayProject && playbackRef.current.projectId === displayProject.id ? playbackRef.current.index : displayTrackIndex;
  const sortedProjects = useMemo(() => {
    return [...projects].sort((left, right) => {
      if (sortMode === "alphabetical") return left.title.localeCompare(right.title, undefined, { sensitivity: "base" });
      if (sortMode === "newest") return right.createdAt - left.createdAt;
      return right.updatedAt - left.updatedAt;
    });
  }, [projects, sortMode]);
  const filteredProjects = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return sortedProjects;
    return sortedProjects.filter((project) => project.title.toLowerCase().includes(normalizedQuery) || project.tracks.some((track) => [track.title, track.versionName, track.sourceTitle].some((value) => value?.toLowerCase().includes(normalizedQuery))));
  }, [query, sortedProjects]);
  const trackMatches = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return new Map(sortedProjects.map((project) => [project.id, normalizedQuery ? project.tracks.find((track) => [track.title, track.versionName, track.sourceTitle].some((value) => value?.toLowerCase().includes(normalizedQuery))) : null]));
  }, [query, sortedProjects]);
  const importProject = projects.find((project) => project.id === importTargetId) ?? selectedProject;
  const importTargetGroup = groupTracks(importProject).find((group) => group.id === importTargetGroupId) ?? null;
  const addTracksProject = projects.find((project) => project.id === addTracksTarget?.projectId) ?? null;
  const appleMusicProject = projects.find((project) => project.id === appleMusicLinkProjectId) ?? null;
  const spotifyLinkProject = projects.find((project) => project.id === spotifyLinkProjectId) ?? null;
  const noteContextKey = selectedProject ? noteKeyForContext({ projectId: selectedProject.id, targetId: noteTargetId ?? "project" }) : "";
  const selectedNote = selectedProject
    ? noteTargetId
      ? selectedProject.tracks.find((track) => track.id === noteTargetId)?.note
      : selectedProject.projectNote
    : null;
  const noteContext = useNoteContext({
    manager: noteContextManagerRef.current,
    key: noteContextKey,
    persistedText: selectedNote?.text ?? "",
    onDebouncedSave: flushNoteSave,
    onJournalError: () => setError("OPAL couldn’t keep a local recovery copy of this draft. Keep the window open while it saves."),
    journalDraft: isTauri(),
  });
  const noteText = noteContext.text;
  const noteStatus = noteContext.status;
  const handleNoteChange = noteContext.update;
  const noteContextDebounceRef = useRef(noteContext.cancelDebounce);
  noteContextDebounceRef.current = noteContext.cancelDebounce;
  const progressValue = durationMs > 0 ? Math.min(100, (elapsedMs / durationMs) * 100) : 0;

  useEffect(() => {
    if (!playingProjectId || !playingTrackId) return;
    const project = projects.find((item) => item.id === playingProjectId);
    if (project?.tracks.some((track) => track.id === playingTrackId)) {
      lastListenSelectionRef.current.set(playingProjectId, playingTrackId);
    }
  }, [playingProjectId, playingTrackId, projects]);

  async function reloadProjects(preferredId = selectedId) {
    const request = projectRequests.current.invalidateAll();
    if (!isTauri()) {
      setProjects([]);
      setLoading(false);
      return [];
    }
    let ownsResult = false;
    try {
      let nextProjects;
      for (;;) {
        const revision = projectRequests.current.getRevision();
        nextProjects = (await invoke("listProjects")).map(hydrateProject);
        if (!projectRequests.current.isLibraryCurrent(request)) return [];
        // Do not let a slower full-library response undo a newer local edit.
        if (revision !== projectRequests.current.getRevision()) continue;
        ownsResult = true;
        projectRequests.current.invalidateAll();
        break;
      }
      setProjects(nextProjects);
      playbackRef.current = reconcilePlayingQueue(playbackRef.current, nextProjects.find((project) => project.id === playbackRef.current.projectId));
      setRecoveryMode(false);
      setCompatibilityMode(false);
      const nextSelection = nextProjects.find((project) => project.id === preferredId) ?? nextProjects[0] ?? null;
      setSelectedId(nextSelection?.id ?? "");
      if (!nextSelection) setActiveView("library");
      setError("");
      return nextProjects;
    } catch (loadError) {
      if (!ownsResult && !projectRequests.current.isLibraryCurrent(request)) return [];
      ownsResult = true;
      projectRequests.current.invalidateAll();
      setProjects([]);
      setError(isCompatibilityError(loadError) ? "" : String(loadError));
      setRecoveryMode(isRecoveryError(loadError));
      setCompatibilityMode(isCompatibilityError(loadError));
      return [];
    } finally {
      if (ownsResult || projectRequests.current.isLibraryCurrent(request)) setLoading(false);
    }
  }

  useEffect(() => {
    reloadProjects();
  }, []);

  useEffect(() => {
    if (!isTauri() || activeView !== "project" || !selectedId) {
      setCapsuleSummaries([]);
      setCapsuleShelfLoading(false);
      return undefined;
    }
    let cancelled = false;
    setCapsuleSummaries([]);
    setCapsuleShelfLoading(true);
    invoke("listCapsules", { projectId: selectedId }).then((summaries) => {
      if (!cancelled) setCapsuleSummaries(summaries ?? []);
    }).catch((capsuleListError) => {
      if (!cancelled) setError(String(capsuleListError));
    }).finally(() => {
      if (!cancelled) setCapsuleShelfLoading(false);
    });
    return () => { cancelled = true; };
  }, [selectedId, activeView]);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "metadata";
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.src = "";
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = muted ? 0 : Math.max(0, Math.min(1, volume / 100));
    const now = Date.now();
    if (now - lastPlaybackPersistRef.current < 5000 && !["paused", "ended", "error", "idle"].includes(playbackState)) return;
    lastPlaybackPersistRef.current = now;
    window.localStorage.setItem(PLAYBACK_STORAGE_KEY, JSON.stringify({ projectId: playingProjectId, trackId: playingTrackId, positionMs: elapsedMs, durationMs, volume, muted }));
  }, [playingProjectId, playingTrackId, elapsedMs, durationMs, volume, muted, playbackState]);

  useEffect(() => {
    const mediaSession = navigator.mediaSession;
    if (!mediaSession || !displayProject || !displayTrack) return undefined;
    try {
      mediaSession.metadata = new MediaMetadata({
        title: displayTrack.title,
        artist: displayTrack.artist || displayProject.artist || "OPAL",
        album: displayProject.title,
        artwork: displayProject.artwork ? [{ src: displayProject.artwork, sizes: "512x512", type: "image/png" }] : [],
      });
      mediaSession.playbackState = playbackState === "playing" ? "playing" : "paused";
      const handlers = {
        play: () => { if (playbackState !== "playing") togglePlayback(); },
        pause: () => { if (playbackState === "playing") togglePlayback(); },
        previoustrack: playPrevious,
        nexttrack: playNext,
        seekbackward: () => seekBy(-10),
        seekforward: () => seekBy(10),
      };
      Object.entries(handlers).forEach(([action, handler]) => {
        try { mediaSession.setActionHandler(action, handler); } catch { /* WebKit exposes a partial action set. */ }
      });
      return () => {
        Object.keys(handlers).forEach((action) => {
          try { mediaSession.setActionHandler(action, null); } catch { /* Ignore unsupported actions. */ }
        });
      };
    } catch {
      return undefined;
    }
  }, [displayProject?.id, displayProject?.title, displayProject?.artwork, displayTrack?.id, displayTrack?.title, playbackState, playingProjectId, playingTrackId]);

  useEffect(() => {
    const mediaSession = navigator.mediaSession;
    if (!mediaSession || !durationMs || !Number.isFinite(elapsedMs)) return;
    try {
      mediaSession.setPositionState({ duration: Math.max(0.001, durationMs / 1000), playbackRate: 1, position: Math.min(durationMs / 1000, Math.max(0, elapsedMs / 1000)) });
    } catch {
      // Position state is optional and can be rejected while metadata is loading.
    }
  }, [durationMs, elapsedMs]);

  useEffect(() => {
    function isTextEntryTarget(target) {
      return target?.closest?.("input:not([type='range']), textarea, select, [contenteditable]:not([contenteditable='false'])");
    }
    function isEditableTarget(target) {
      return target?.matches?.("input, textarea, select, button, [contenteditable='true']");
    }
    function handleKeyboardShortcuts(event) {
      if (event.defaultPrevented || event.isComposing || showWelcome || hasActiveOverlay()) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z" && !isTextEntryTarget(event.target)) {
        if (!isTauri()) return;
        event.preventDefault();
        if (!event.repeat && !momentUndoBusyRef.current) void undoLastMoment();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
        return;
      }
      if (event.target?.closest?.("[role='dialog'], [data-popover]")) return;
      if (event.key.toLowerCase() === "m" && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && activeView !== "sequence" && activeView !== "capsule" && !isTextEntryTarget(event.target)) {
        const active = momentShortcutRef.current;
        if (active?.project && active.track && active.durationMs > 0) {
          event.preventDefault();
          void createMoment(active.project, active.track, active.timeMs);
          return;
        }
      }
      if (isEditableTarget(event.target)) return;
      if (event.key === " ") {
        event.preventDefault();
        togglePlayback();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        seekBy(-5);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        seekBy(5);
      }
    }
    document.addEventListener("keydown", handleKeyboardShortcuts);
    return () => document.removeEventListener("keydown", handleKeyboardShortcuts);
  }, [activeView, displayProject?.id, displayTrack?.id, playbackState, durationMs, playingProjectId, playingTrackId, showWelcome]);

  useEffect(() => {
    window.localStorage.setItem(SORT_STORAGE_KEY, sortMode);
  }, [sortMode]);

  useEffect(() => {
    if (!isTauri()) return undefined;
    let unlisten;
    let cancelled = false;
    getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      if (closeInProgressRef.current) return;
      closeInProgressRef.current = true;
      void (async () => {
        let saveTimeout;
        const notesSaved = await Promise.race([
          flushNoteSave(),
          new Promise((resolve) => { saveTimeout = setTimeout(() => resolve(false), 5000); }),
        ]);
        clearTimeout(saveTimeout);
        const pendingDrafts = noteStoreRef.current.entries();
        const hasUnsavedDraftsWithoutRecovery = pendingDrafts.length > 0
          && Boolean(noteStoreRef.current.getJournalError());
        if (!notesSaved && hasUnsavedDraftsWithoutRecovery) {
          setError("OPAL couldn’t save this note or keep a recovery copy. Leave the app open and retry the save before closing.");
          closeInProgressRef.current = false;
          return;
        }

        // Closing OPAL's only window should quit the app on every desktop OS.
        await exit(0);
      })().catch((closeError) => {
        closeInProgressRef.current = false;
        setError(`OPAL couldn’t close cleanly: ${String(closeError)}`);
      });
    }).then((cleanup) => {
      if (cancelled) cleanup();
      else unlisten = cleanup;
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return undefined;
    let unlisten;
    let cancelled = false;
    listen("opal://import-progress", (event) => {
      if (!cancelled) setImportProgress((current) => ({ ...(current ?? {}), ...event.payload }));
    }).then((cleanup) => {
      if (cancelled) cleanup();
      else unlisten = cleanup;
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return undefined;
    let unlisten;
    let cancelled = false;
    let draggingAudio = false;
    setLibraryDropTarget(null);

    getCurrentWindow().onDragDropEvent(({ payload }) => {
      if (cancelled) return;
      if (activeView === "project" && payload.type === "drop" && selectedId && payload.paths.length) {
        void importLocalFiles(selectedId, payload.paths);
        return;
      }
      if (activeView !== "library") return;

      if (payload.type === "drop" || payload.type === "leave") {
        draggingAudio = false;
        setLibraryDropTarget(null);
        if (payload.type === "leave" || !payload.paths.length) return;

        // Resolve the current hit on drop so a drag off a card cannot import to that card.
        const target = libraryCardAtDropPosition(payload.position);
        if (!target) return;
        if (!containsAudioFiles(payload.paths)) {
          setError("Choose WAV, MP3, FLAC, AIFF, or M4A files to import.");
          return;
        }
        if (importActiveProjectsRef.current.size) {
          setError("An import is already running. Try again when it finishes.");
          return;
        }
        void importLocalFiles(target.projectId, payload.paths);
        return;
      }

      if (payload.type === "enter") draggingAudio = containsAudioFiles(payload.paths);
      const target = draggingAudio && !importActiveProjectsRef.current.size ? libraryCardAtDropPosition(payload.position) : null;
      setLibraryDropTarget((current) => current?.key === target?.key ? current : target);
    }).then((cleanup) => {
      if (cancelled) cleanup();
      else unlisten = cleanup;
    });
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [activeView, libraryLayout, selectedId]);

  function applySavedNote(note) {
    const projectId = note.projectId ?? projects.find(project => project.tracks.some(track => track.id === note.trackId))?.id;
    if (projectId) projectRequests.current.invalidate(projectId);
    setProjects((current) => current.map((project) => {
      if (note.projectId && project.id === note.projectId) return { ...project, projectNote: note };
      if (note.trackId) return { ...project, tracks: project.tracks.map((track) => track.id === note.trackId ? { ...track, note } : track) };
      return project;
    }));
  }

  async function saveNoteRecord(contextKey, text) {
    if (!isTauri() || !contextKey) return null;
    const { projectId, trackId } = noteKeyParts(contextKey);
    return invoke("saveNote", { projectId, trackId, text });
  }

  async function persistNote(contextKey, text) {
    if (!isTauri() || !contextKey) return null;
    const savedNote = await noteContextManagerRef.current.persist(contextKey, text, saveNoteRecord, applySavedNote);
    setError("");
    return savedNote;
  }

  async function flushNoteSave() {
    noteContextDebounceRef.current?.();
    if (!isTauri()) return true;
    try {
      await noteStoreRef.current.flush(persistNote);
      return true;
    } catch (saveError) {
      const current = noteContextKey;
      if (current && noteStoreRef.current.get(current) !== undefined) {
        setError(String(saveError));
      }
      return false;
    }
  }

  function findLibraryCover(layout, projectId, offset = 0) {
    const id = CSS.escape(projectId);
    const selector = layout === "grid"
      ? `[data-grid-project="${id}"]`
      : `.sleeve[data-offset="${offset}"][data-audio-drop-project="${id}"][data-flipped="false"] .sleeve-image-wrap`;
    return stageRef.current?.querySelector(selector);
  }

  function prepareCoverTransition(cover, projectId, view, offset) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !cover?.animate) return;
    const source = measureCover(cover);
    if (source) coverTransitionRef.current = { source, projectId, view, offset };
  }

  async function openProject(projectId = selectedId, trackId = "", noteTrackId = null, coverOffset = 0) {
    if (!projectId || !projects.some((project) => project.id === projectId)) return;
    const libraryPosition = activeView === "library" ? {
      layout: libraryLayout,
      projectId: libraryLayout === "grid" ? projectId : visibleSelection,
      openedProjectId: projectId,
      coverOffset,
      scrollTop: window.scrollY,
    } : null;
    if (!(await flushNoteSave())) return;
    dispatchListenUi({ type: "CLOSE_CAROUSEL_SURFACE" });
    if (libraryPosition) {
      libraryPositionRef.current = libraryPosition;
      if (!trackId && !noteTrackId) {
        prepareCoverTransition(findLibraryCover(libraryLayout, projectId, coverOffset), projectId, "project");
      }
    }
    setSelectedId(projectId);
    setFocusedTrackId(trackId);
    if (trackId) lastListenSelectionRef.current.set(projectId, trackId);
    setNoteTargetId(noteTrackId);
    setProjectSection(noteTrackId ? "notes" : trackId ? "tracks" : readProjectPreference(projectId).section);
    setActiveView("project");
  }

  async function returnToLibrary(layout = libraryLayout) {
    if (!(await flushNoteSave())) return;
    dispatchListenUi({ type: "CLOSE_CAROUSEL_SURFACE" });
    if (activeView !== "library" || layout !== libraryLayout) {
      const position = libraryPositionRef.current;
      if (position?.layout !== layout) {
        libraryPositionRef.current = null;
      } else if (layout === "carousel" && projects.some((project) => project.id === position.projectId)) {
        setSelectedId(position.projectId);
      }
      if (activeView === "project" && position?.layout === layout && position.openedProjectId === selectedId) {
        const artwork = stageRef.current?.querySelector(".project-detail-screen .project-sleeve-shell");
        prepareCoverTransition(artwork, selectedId, "library", position.coverOffset);
      }
    }
    setLibraryLayout(layout);
    setActiveView("library");
    setFocusedTrackId("");
  }

  async function changeProjectSection(section) {
    if (section === projectSection || !(await flushNoteSave())) return;
    setProjectSection(section);
    writeProjectPreference(selectedId, { section });
  }

  async function stepLibrarySelection(step) {
    if (!filteredProjects.length || !(await flushNoteSave())) return;
    setSelectedId((currentId) => {
      const current = Math.max(0, filteredProjects.findIndex((project) => project.id === currentId));
      const next = (current + step + filteredProjects.length) % filteredProjects.length;
      return filteredProjects[next].id;
    });
  }

  async function changeNoteTarget(trackId) {
    if (!(await flushNoteSave())) return;
    setNoteTargetId(trackId);
    setProjectSection("notes");
  }

  function handleWindowMouseDown(event) {
    // Only macOS overlays its title bar on this toolbar. Other platforms use
    // their native title bar so a toolbar misclick must never start a window drag.
    if (!isTauri() || document.documentElement.dataset.platform !== "macos" || event.button !== 0) return;
    if (event.target?.closest?.("button, input, textarea, label, select, a, [data-popover]")) return;
    getCurrentWindow().startDragging().catch(() => {});
  }

  function clearPlaybackGapTimer() {
    const active = playbackRef.current;
    if (active.gapTimer) window.clearTimeout(active.gapTimer);
    playbackRef.current = { ...active, gapTimer: null, gapEndsAt: null, gapRemainingMs: 0 };
  }

  function continueSequenceAfterGap(expectedRequestId) {
    if (!isCurrentPlaybackRequest(expectedRequestId, playbackRef.current.requestId)) return;
    const active = playbackRef.current;
    const nextIndex = repeatQueueIndex(active.index, active.queue.length, repeatRef.current);
    const nextTrack = nextIndex === null ? null : active.queue[nextIndex];
    if (nextTrack && nextIndex !== null) {
      startPlayback(active.project, nextTrack, nextIndex, active.queue, 0, true, true);
    } else {
      clearPlaybackGapTimer();
      setPlaybackState("ended");
      setPlaybackError("");
    }
  }

  function scheduleSequenceGap(remainingMs, expectedRequestId = playbackRef.current.requestId) {
    const delay = Math.max(0, Math.round(remainingMs));
    if (!delay) {
      continueSequenceAfterGap(expectedRequestId);
      return;
    }
    const active = playbackRef.current;
    if (!isCurrentPlaybackRequest(expectedRequestId, active.requestId)) return;
    const gapEndsAt = Date.now() + delay;
    const gapTimer = window.setTimeout(() => continueSequenceAfterGap(expectedRequestId), delay);
    playbackRef.current = { ...active, gapTimer, gapEndsAt, gapRemainingMs: delay };
    setPlaybackState("transition");
  }

  function pauseSequenceGap() {
    const active = playbackRef.current;
    if (!active.gapTimer) return;
    const gapRemainingMs = remainingGapMilliseconds(active.gapEndsAt);
    window.clearTimeout(active.gapTimer);
    playbackRef.current = { ...active, gapTimer: null, gapEndsAt: null, gapRemainingMs };
    setPlaybackState("transition-paused");
  }

  function finishPlaybackRequest(requestId, fallbackTrack) {
    if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
    const current = playbackRef.current;
    const currentTrack = current.project?.tracks.find((item) => item.id === current.trackId) ?? fallbackTrack;
    setElapsedMs(currentTrack?.durationMs || 0);
    const nextIndex = repeatQueueIndex(current.index, current.queue.length, repeatRef.current);
    const nextTrack = nextIndex === null ? null : current.queue[nextIndex];
    if (!nextTrack || nextIndex === null) {
      setPlaybackState("ended");
      setPlaybackError("");
      return;
    }
    const transition = current.sequenceMode ? sequenceTransition(current.project, currentTrack, nextTrack) : null;
    if ((transition?.gapMs ?? 0) > 0) scheduleSequenceGap(transition.gapMs, current.requestId);
    else startPlayback(current.project, nextTrack, nextIndex, current.queue, 0, true, current.sequenceMode);
  }

  function clearAppleMusicTimer() {
    const timer = playbackRef.current.appleMusicTimer;
    if (timer) window.clearInterval(timer);
  }

  function startPlayback(project, track, index = -1, queueOverride = null, startAtMs = 0, autoplay = true, sequenceMode = playbackRef.current.sequenceMode) {
    if (isSpotifyLinkTrack(track)) {
      openProviderUrl(track.source.canonicalUrl);
      return;
    }
    const audio = audioRef.current;
    clearPlaybackGapTimer();
    clearAppleMusicTimer();
    const requestId = playbackRef.current.requestId + 1;
    const restoredPositionMs = !playbackRef.current.trackId && savedPlayback.projectId === project.id && savedPlayback.trackId === track.id
      ? Math.max(0, Number(savedPlayback.positionMs) || 0)
      : 0;
    const playbackStartAtMs = startAtMs || restoredPositionMs;
    const baseQueue = playbackTracks(project, track.id);
    const queue = queueOverride ?? (shuffleRef.current ? shuffleQueue(baseQueue, track.id, project.id) : baseQueue);
    const queueIndex = index >= 0 ? index : queue.findIndex((item) => item.id === track.id);
    playbackRef.current = { requestId, project, projectId: project.id, trackId: track.id, queue, index: queueIndex, sequenceMode, pendingSeekMs: playbackStartAtMs, gapTimer: null, gapEndsAt: null, gapRemainingMs: 0, appleMusicTimer: null };
    lastListenSelectionRef.current.set(project.id, track.id);
    setPlayingProjectId(project.id);
    setPlayingTrackId(track.id);
    setElapsedMs(playbackStartAtMs);
    setDurationMs(track.durationMs || 0);
    setPlaybackError("");
    setPlaybackState(autoplay ? "loading" : "paused");
    if (!audio) return;
    audio.pause();
    audio.onloadedmetadata = null;
    audio.ontimeupdate = null;
    audio.onended = null;
    audio.onerror = null;

    if (isAppleMusicTrack(track)) {
      if (!isTauri()) {
        openProviderUrl(track.source.canonicalUrl);
        setPlaybackState("error");
        setPlaybackError("Apple Music streaming is available in the OPAL macOS app.");
        return;
      }
      invoke("appleMusicStatus").then((status) => {
        if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
        if (!status.available) {
          openProviderUrl(track.source.canonicalUrl);
          throw new Error("Apple Music playback is available in the OPAL macOS app on macOS 14 or later.");
        }
        return invoke("appleMusicStop").then(() => {
          if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
          return invoke(autoplay ? "appleMusicPlaySong" : "appleMusicPrepareSong", { catalogId: track.source.catalogId });
        });
      }).then(() => {
        if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
        let polling = false;
        const timer = window.setInterval(() => {
          if (polling || !isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
          polling = true;
          invoke("appleMusicStatus").then((status) => {
            if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
            const position = Math.max(0, Number(status.positionMs) || 0);
            const duration = Math.max(track.durationMs || 0, Number(status.durationMs) || 0);
            if (duration) setDurationMs(duration);
            if (status.error) {
              setPlaybackState("error");
              setPlaybackError(status.error);
              clearAppleMusicTimer();
            } else if (status.playback === "ended") {
              setElapsedMs(duration || position);
              clearAppleMusicTimer();
              finishPlaybackRequest(requestId, track);
            } else if (status.currentSongId === track.source.catalogId) {
              const pendingSeekMs = playbackRef.current.pendingSeekMs ?? 0;
              const appliedPosition = pendingSeekMs > 0 ? Math.min(pendingSeekMs, duration || pendingSeekMs) : position;
              if (pendingSeekMs > 0) {
                playbackRef.current.pendingSeekMs = 0;
                invoke("appleMusicSeek", { positionMs: Math.round(appliedPosition) }).catch(() => {});
              }
              setElapsedMs(appliedPosition);
              setPlaybackState(status.playback === "playing" ? "playing" : status.playback === "paused" ? "paused" : "loading");
            }
          }).catch((statusError) => {
            if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
            setPlaybackState("error");
            setPlaybackError(statusError instanceof Error ? statusError.message : String(statusError));
            clearAppleMusicTimer();
          }).finally(() => { polling = false; });
        }, 200);
        playbackRef.current = { ...playbackRef.current, appleMusicTimer: timer };
      }).catch((playError) => {
        if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
        setPlaybackState("error");
        setPlaybackError(playError instanceof Error ? playError.message : String(playError));
      });
      return;
    }

    if (!track.managedFilePath) {
      setPlaybackState("error");
      setPlaybackError("The managed audio file is missing.");
      return;
    }
    audio.onloadedmetadata = () => {
      if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
      if (Number.isFinite(audio.duration)) {
        const nextDuration = Math.round(audio.duration * 1000);
        setDurationMs(nextDuration);
        const pendingSeekMs = playbackRef.current.pendingSeekMs;
        if (pendingSeekMs > 0) {
          const nextElapsed = Math.min(pendingSeekMs, nextDuration);
          audio.currentTime = nextElapsed / 1000;
          setElapsedMs(nextElapsed);
        }
      }
    };
    audio.ontimeupdate = () => {
      if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
      const now = performance.now();
      if (now - lastTimeUpdateRef.current < 100) return;
      lastTimeUpdateRef.current = now;
      setElapsedMs(Math.round(audio.currentTime * 1000));
    };
    audio.onended = () => finishPlaybackRequest(requestId, track);
    audio.onerror = () => {
      if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
      setPlaybackState("error");
      setPlaybackError(playbackErrorMessage({ code: audio.error?.code, format: track.format }));
    };
    audio.src = convertFileSrc(track.managedFilePath);
    audio.load();
    invoke("appleMusicStop").catch(() => {}).finally(() => {
      if (!autoplay || !isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
      audio.play().then(() => {
        if (isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) setPlaybackState("playing");
      }).catch((playError) => {
        if (isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) {
          setPlaybackState("error");
          setPlaybackError(playbackErrorMessage({ code: audio.error?.code, rejectionName: playError?.name, format: track.format }));
        }
      });
    });
  }

  function stopPlayback() {
    const audio = audioRef.current;
    clearPlaybackGapTimer();
    clearAppleMusicTimer();
    invoke("appleMusicStop").catch(() => {});
    playbackRef.current = { ...playbackRef.current, requestId: playbackRef.current.requestId + 1, project: null, projectId: "", trackId: "", queue: [], index: -1, sequenceMode: false, gapTimer: null, gapEndsAt: null, gapRemainingMs: 0, appleMusicTimer: null };
    if (audio) {
      audio.pause();
      audio.src = "";
      audio.onloadedmetadata = null;
      audio.ontimeupdate = null;
      audio.onended = null;
      audio.onerror = null;
    }
    setPlayingProjectId("");
    setPlayingTrackId("");
    setPlaybackState("idle");
    setPlaybackError("");
    setElapsedMs(0);
    setDurationMs(0);
  }

  function updatePlayingQueue(nextProject) {
    playbackRef.current = reconcilePlayingQueue(playbackRef.current, nextProject);
  }

  function applyProjectUpdate(projectData, options) {
    const updated = hydrateProject(projectData);
    projectRequests.current.invalidate(updated.id);
    setProjects((current) => mergeProjectSnapshot(current, updated, options));
    updatePlayingQueue(updated);
    return updated;
  }

  async function refreshProject(projectId) {
    if (!projectId || !isTauri()) return null;
    if (!projectRefreshQueue.current) {
      projectRefreshQueue.current = createProjectRefreshQueue({
        guard: projectRequests.current,
        read: id => invoke("getProject", { projectId: id }),
        apply(data) {
          const updated = applyProjectUpdate(data, { sort: true });
          setSelectedId(updated.id);
          setRecoveryMode(false);
          setCompatibilityMode(false);
          setError("");
          return updated;
        },
        async fallback(id) {
          // Keep existing recovery/compatibility and missing-project fallback.
          const refreshed = await reloadProjects(id);
          return refreshed.find(project => project.id === id) ?? null;
        },
      });
    }
    return projectRefreshQueue.current(projectId);
  }

  async function mutateProject(command, args) {
    const request = projectRequests.current.begin(args.projectId);
    const data = await invoke(command, args);
    // Another edit/read may have completed while this response was in flight.
    // Re-read the committed state instead of applying an older mutation result.
    if (!projectRequests.current.isCurrent(request)) return refreshProject(args.projectId);
    const updated = applyProjectUpdate(data, { sort: true });
    setSelectedId(updated.id);
    return updated;
  }

  async function undoLastMoment() {
    momentUndoBusyRef.current = true;
    try {
      const restored = await invoke("undoMoment");
      if (restored) {
        const updated = applyProjectUpdate(restored);
        setSelectedMomentId((current) => updated.tracks.some((track) => track.moments?.some((moment) => moment.id === current)) ? current : "");
        setError("");
        setNotice("Moment action undone.");
      }
    } catch (momentError) {
      setError(String(momentError));
    } finally {
      momentUndoBusyRef.current = false;
    }
  }

  async function createMoment(project, track, timeMs, text = "") {
    if (!isTauri()) {
      setError("Open the native OPAL app to save listening moments.");
      return false;
    }
    await openAlpha("edit",project,track,null,{startMs:Math.round(timeMs),text});
    return true;
  }

  async function updateMoment(project, moment, changes) {
    if (!isTauri()) {
      setError("Open the native OPAL app to edit listening moments.");
      return false;
    }
    try {
      applyProjectUpdate(await invoke("updateMoment", {
        projectId: project.id,
        momentId: moment.id,
        timeMs: changes.timeMs ?? moment.timeMs,
        state: changes.state ?? moment.state,
        text: changes.text ?? moment.text,
        isResolved: changes.isResolved ?? moment.isResolved,
      }));
      setSelectedMomentId(moment.id);
      setError("");
      return true;
    } catch (momentError) {
      setError(String(momentError));
      return false;
    }
  }

  function removeMoment(project, moment) {
    if (!isTauri()) {
      setError("Open the native OPAL app to edit listening moments.");
      return;
    }
    const isCapsuleResponse = moment.lineageId?.startsWith("capsule-response:");
    setConfirmState({
      title: "Remove moment",
      message: isCapsuleResponse
        ? `Remove the moment at ${formatTime(moment.timeMs)}? This also removes its response from the local Capsule.`
        : `Remove the moment at ${formatTime(moment.timeMs)} from this version? It will disappear from the list and waveform.`,
      confirmLabel: "Remove moment",
      destructive: true,
      onConfirm: async () => {
        try {
          const updated = hydrateProject(await invoke("deleteMoment", {
            projectId: project.id,
            momentId: moment.id,
          }));
          applyProjectUpdate(updated);
          setSelectedMomentId((current) => current === moment.id ? "" : current);
          setError("");
          return true;
        } catch (momentError) {
          setError(String(momentError));
          return false;
        }
      },
    });
  }

  function selectMoment(project, track, moment) {
    setSelectedMomentId(moment.id);
    if (project.id !== selectedId || activeView !== "project") {
      void openProject(project.id, track.id, track.id);
    } else {
      setFocusedTrackId(track.id);
      void changeNoteTarget(track.id);
    }
  }

  function jumpToMoment(project, track, moment, forcePlay = false) {
    selectMoment(project, track, moment);
    const current = playbackRef.current;
    const sameTrack = current.projectId === project.id && current.trackId === track.id;
    startPlayback(project, track, -1, sameTrack && current.queue.length ? current.queue : null, moment.timeMs, forcePlay || (sameTrack ? playbackState === "playing" : true));
  }

  function jumpUnresolved(project, track, direction) {
    const moments = [...(track?.moments ?? [])].filter((moment) => !moment.isResolved).sort((left, right) => left.timeMs - right.timeMs);
    if (!moments.length) return;
    const currentIndex = moments.findIndex((moment) => moment.id === selectedMomentId);
    const nextIndex = currentIndex < 0 ? (direction > 0 ? 0 : moments.length - 1) : (currentIndex + direction + moments.length) % moments.length;
    jumpToMoment(project, track, moments[nextIndex]);
  }

  async function openSequenceRoom(project) {
    if (!(await flushNoteSave())) return;
    setSelectedId(project.id);
    setActiveView("sequence");
  }

  async function leaveSequenceRoom() {
    if (!(await flushNoteSave())) return;
    setActiveView("project");
  }

  async function openCapsuleBuilder(project) {
    if (!(await flushNoteSave())) return;
    setSelectedId(project.id);
    setCapsuleCreateOpen(true);
  }

  async function openCapsuleSummary(summary, password = null) {
    if (summary.isExpired) {
      setCapsuleUnlockTarget(null);
      setError("This local Capsule has expired and can no longer be opened.");
      return false;
    }
    if (summary.missingVersionCount > 0) {
      setCapsuleUnlockTarget(null);
      setError(`This Capsule refers to ${summary.missingVersionCount} version${summary.missingVersionCount === 1 ? "" : "s"} that are no longer in the project.`);
      return false;
    }
    try {
      const opened = hydrateCapsule(await invoke("getCapsule", { capsuleId: summary.id, password }));
      capsulePasswordRef.current = password || "";
      setCapsule(opened);
      setSelectedId(summary.projectId);
      setCapsuleUnlockTarget(null);
      setCapsuleUnlockError("");
      setCapsuleResponseOpen(false);
      setActiveView("capsule");
      setError("");
      return true;
    } catch (capsuleError) {
      const message = String(capsuleError);
      if (summary.hasPassword && (message.includes("needs its password") || message.includes("password"))) {
        setCapsuleUnlockTarget(summary);
        setCapsuleUnlockError(password ? "That password didn’t unlock this Capsule. Try again." : "Enter the password used for this local Capsule.");
      } else {
        setCapsuleUnlockTarget(null);
        setError(message);
      }
      return false;
    }
  }

  function requestOpenCapsule(summary) {
    if (summary.hasPassword) {
      if (summary.isExpired) {
        setError("This local Capsule has expired and can no longer be opened.");
        return;
      }
      if (summary.missingVersionCount > 0) {
        setError(`This Capsule refers to ${summary.missingVersionCount} version${summary.missingVersionCount === 1 ? "" : "s"} that are no longer in the project.`);
        return;
      }
      setCapsuleUnlockError("");
      setCapsuleUnlockTarget(summary);
      return;
    }
    void openCapsuleSummary(summary);
  }

  async function createCapsule(project, options) {
    if (!isTauri()) {
      setError("Open the native OPAL app to create a private capsule.");
      return;
    }
    try {
      const created = hydrateCapsule(await invoke("createCapsule", {
        projectId: project.id,
        trackIds: options.trackIds,
        includeNotes: options.includeNotes,
        password: options.password || null,
        expiresAt: options.expiresAt || null,
        title: options.title,
        message: options.message,
      }));
      capsulePasswordRef.current = options.password || "";
      setCapsule(created);
      setCapsuleCreateOpen(false);
      setCapsuleResponseOpen(false);
      setActiveView("capsule");
      setNotice("Local Capsule ready. Its responses will return to your decision trail.");
      setError("");
    } catch (capsuleError) {
      setError(String(capsuleError));
    }
  }

  async function leaveCapsuleView() {
    if (!(await flushNoteSave())) return;
    setActiveView("project");
    setCapsuleResponseOpen(false);
  }

  function capsulePlaybackTracks(nextCapsule) {
    if (!selectedProject || !nextCapsule) return [];
    return nextCapsule.tracks.map((track) => selectedProject.tracks.find((item) => item.id === track.id) ?? track).filter(Boolean);
  }

  function playCapsuleTrack(nextCapsule, track, index = -1, startAtMs = 0) {
    const queue = capsulePlaybackTracks(nextCapsule);
    const actualTrack = queue.find((item) => item.id === track.id);
    const queueIndex = index >= 0 ? index : queue.findIndex((item) => item.id === track.id);
    if (actualTrack && queueIndex >= 0) startPlayback(selectedProject, actualTrack, queueIndex, queue, startAtMs, true, true);
  }

  function toggleCapsulePlayback(nextCapsule) {
    const current = playbackRef.current;
    if (current.projectId === nextCapsule.projectId && current.queue.length && nextCapsule.tracks.some((track) => track.id === current.trackId) && playbackState !== "ended" && playbackState !== "error") {
      playbackRef.current = { ...current, sequenceMode: true };
      togglePlayback();
      return;
    }
    const first = nextCapsule.tracks[0];
    if (first) playCapsuleTrack(nextCapsule, first, 0);
  }

  async function addCapsuleResponse(nextCapsule, track, timeMs, state, text) {
    if (!isTauri()) {
      setError("Open the native OPAL app to send a capsule response.");
      return;
    }
    try {
      const updated = hydrateCapsule(await invoke("addCapsuleResponse", {
        capsuleId: nextCapsule.id,
        trackId: track.id,
        timeMs: Math.round(timeMs),
        state,
        text,
        password: capsulePasswordRef.current || null,
      }));
      setCapsule(updated);
      await refreshProject(nextCapsule.projectId);
      setCapsuleResponseOpen(false);
      setNotice("Response returned to the OPAL decision trail.");
      setError("");
    } catch (responseError) {
      setError(String(responseError));
    }
  }

  async function copyCapsuleReference(nextCapsule) {
    try {
      await navigator.clipboard.writeText(nextCapsule.shareReference);
      setNotice("Local reference copied. It only opens in OPAL on this computer.");
    } catch {
      setError(`Copy this capsule reference: ${nextCapsule.shareReference}`);
    }
  }

  function playSequenceTrack(project, track, index = -1, startAtMs = 0) {
    const sequence = currentVersions(project);
    const sequenceIndex = index >= 0 ? index : sequence.findIndex((item) => item.id === track.id);
    startPlayback(project, track, sequenceIndex, sequence, startAtMs, true, true);
  }

  function toggleSequencePlayback(project) {
    const current = playbackRef.current;
    if (current.projectId === project.id && current.trackId && current.queue.length && playbackState !== "ended" && playbackState !== "error") {
      playbackRef.current = { ...current, sequenceMode: true };
      togglePlayback();
      return;
    }
    const sequence = currentVersions(project);
    const track = sequence.find((item) => item.id === current.trackId) ?? sequence[0];
    if (track) playSequenceTrack(project, track, sequence.findIndex((item) => item.id === track.id), current.projectId === project.id ? elapsedMs : 0);
  }

  function auditionTransition(project, fromTrack) {
    const sequence = currentVersions(project);
    const index = sequence.findIndex((track) => track.id === fromTrack.id);
    const leadInMs = Math.min(12_000, Math.max(0, fromTrack.durationMs || 0));
    playSequenceTrack(project, fromTrack, index, Math.max(0, (fromTrack.durationMs || 0) - leadInMs));
  }

  async function updateTransition(project, fromGroupId, toGroupId, gapMs, note) {
    if (!isTauri()) {
      setError("Open the native OPAL app to save sequence transitions.");
      return;
    }
    try {
      const updated = applyProjectUpdate(await invoke("updateTransition", {
        projectId: project.id,
        fromGroupId,
        toGroupId,
        gapMs: Math.round(gapMs),
        note,
      }));
      setError("");
      return updated;
    } catch (transitionError) {
      setError(String(transitionError));
      return null;
    }
  }

  function toggleShuffle() {
    setShuffleEnabled((enabled) => {
      const nextEnabled = !enabled;
      shuffleRef.current = nextEnabled;
      const current = playbackRef.current;
      if (current.project) {
        const baseQueue = playbackTracks(current.project, current.trackId);
        const queue = nextEnabled ? shuffleQueue(baseQueue, current.trackId, current.project.id) : baseQueue;
        const index = queue.findIndex((item) => item.id === current.trackId);
        playbackRef.current = { ...current, queue, index };
      }
      return nextEnabled;
    });
  }

  function cycleRepeatMode() {
    setRepeatMode((mode) => {
      const nextMode = mode === "off" ? "project" : mode === "project" ? "track" : "off";
      repeatRef.current = nextMode;
      return nextMode;
    });
  }

  function playLibraryTrack(project, track) {
    if (isSpotifyLinkTrack(track)) {
      openProviderUrl(track.source.canonicalUrl);
      return;
    }
    const current = playbackRef.current;
    if (current.projectId === project.id && current.trackId === track.id) {
      if (playbackState !== "loading") togglePlayback();
      return;
    }
    startPlayback(project, track);
  }

  function togglePlayback() {
    if (!displayProject || !displayTrack) return;
    if (playbackState === "transition") {
      pauseSequenceGap();
      return;
    }
    if (playbackState === "transition-paused") {
      scheduleSequenceGap(playbackRef.current.gapRemainingMs, playbackRef.current.requestId);
      return;
    }
    const audio = audioRef.current;
    const isCurrent = playingProjectId === displayProject.id && playingTrackId === displayTrack.id
      && playbackRef.current.projectId === displayProject.id && playbackRef.current.trackId === displayTrack.id;
    if (!isCurrent || playbackState === "ended" || playbackState === "error") {
      startPlayback(displayProject, displayTrack, displayTrackIndex >= 0 ? displayTrackIndex : 0);
      return;
    }
    if (isAppleMusicTrack(displayTrack)) {
      if (playbackState === "playing") {
        invoke("appleMusicPause").then(() => setPlaybackState("paused")).catch((error) => { setPlaybackState("error"); setPlaybackError(String(error)); });
      } else {
        invoke("appleMusicResume").then(() => { setPlaybackError(""); setPlaybackState("playing"); }).catch((error) => { setPlaybackState("error"); setPlaybackError(String(error)); });
      }
      return;
    }
    if (playbackState === "playing") {
      audio?.pause();
      setPlaybackState("paused");
    } else if (audio?.src) {
      const requestId = playbackRef.current.requestId;
      audio.play().then(() => {
        if (isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) setPlaybackState("playing");
      }).catch((playError) => {
        if (!isCurrentPlaybackRequest(requestId, playbackRef.current.requestId)) return;
        setPlaybackState("error");
        setPlaybackError(playbackErrorMessage({ code: audio.error?.code, rejectionName: playError?.name, format: displayTrack.format }));
      });
    } else {
      startPlayback(displayProject, displayTrack, displayTrackIndex >= 0 ? displayTrackIndex : 0);
    }
  }

  function playNext() {
    const current = playbackRef.current;
    if (!current.project || !current.queue.length) {
      if (displayProject && displayTrack) startPlayback(displayProject, displayTrack, displayTrackIndex >= 0 ? displayTrackIndex : 0);
      return;
    }
    const nextIndex = repeatQueueIndex(current.index, current.queue.length, repeatRef.current === "track" ? "project" : repeatRef.current);
    if (nextIndex !== null && current.queue[nextIndex]) startPlayback(current.project, current.queue[nextIndex], nextIndex, current.queue, 0, true, current.sequenceMode);
    else {
      clearPlaybackGapTimer();
      audioRef.current?.pause();
      invoke("appleMusicStop").catch(() => {});
      setPlaybackState("ended");
    }
  }

  function playPrevious() {
    const current = playbackRef.current;
    const audio = audioRef.current;
    if (current.gapTimer || playbackState === "transition-paused") {
      const previousIndex = Math.max(0, current.index - 1);
      if (current.project && current.queue[previousIndex]) startPlayback(current.project, current.queue[previousIndex], previousIndex, current.queue, 0, true, current.sequenceMode);
      return;
    }
    const currentPosition = isAppleMusicTrack(current.queue[current.index]) ? elapsedMs / 1000 : audio?.currentTime ?? 0;
    const previousIndex = previousQueueIndex(current.index, currentPosition, current.queue.length);
    if (current.project && previousIndex === current.index && isAppleMusicTrack(current.queue[current.index])) {
      invoke("appleMusicSeek", { positionMs: 0 }).catch(() => {});
      setElapsedMs(0);
    } else if (current.project && audio && previousIndex === current.index) {
      audio.currentTime = 0;
      setElapsedMs(0);
    } else if (current.project && previousIndex !== null) startPlayback(current.project, current.queue[previousIndex], previousIndex, current.queue, 0, true, current.sequenceMode);
    else if (displayProject && displayTrack) startPlayback(displayProject, displayTrack, displayTrackIndex >= 0 ? displayTrackIndex : 0);
  }

  function seekBy(seconds) {
    const audio = audioRef.current;
    if (!audio || !durationMs) return;
    const currentMs = isAppleMusicTrack(playbackRef.current.queue[playbackRef.current.index]) ? elapsedMs : audio.currentTime * 1000;
    const nextElapsed = Math.min(durationMs, Math.max(0, currentMs + (seconds * 1000)));
    if (isAppleMusicTrack(playbackRef.current.queue[playbackRef.current.index])) {
      invoke("appleMusicSeek", { positionMs: Math.round(nextElapsed) }).catch(() => {});
      setElapsedMs(nextElapsed);
      return;
    }
    audio.currentTime = nextElapsed / 1000;
    setElapsedMs(nextElapsed);
  }

  function seekPlayback(event) {
    const audio = audioRef.current;
    if (!durationMs) return;
    const nextElapsed = (Number(event.target.value) / 100) * durationMs;
    if (isAppleMusicTrack(playbackRef.current.queue[playbackRef.current.index])) {
      invoke("appleMusicSeek", { positionMs: Math.round(nextElapsed) }).catch((error) => { setPlaybackError(String(error)); });
      setElapsedMs(nextElapsed);
      return;
    }
    if (!audio) return;
    if (audio.readyState === 0) {
      playbackRef.current.pendingSeekMs = nextElapsed;
    } else {
      audio.currentTime = nextElapsed / 1000;
    }
    setElapsedMs(nextElapsed);
  }

  function seekPlayer(event) {
    if (!playbackRef.current.trackId && displayProject && displayTrack?.durationMs) {
      const startAtMs = (Number(event.target.value) / 100) * displayTrack.durationMs;
      startPlayback(displayProject, displayTrack, -1, null, startAtMs, false, false);
      return;
    }
    seekPlayback(event);
  }

  async function createProject(title, description, artist) {
    if (!isTauri()) {
      throw new Error("Open the native OPAL app to edit the local library.");
    }
    if (!(await flushNoteSave())) throw new Error("Save your notes before creating a project.");
    try {
      const created = hydrateProject(await invoke("createProject", { title, description, artist }));
      applyProjectUpdate(created, { insert: true, sort: true });
      setSelectedId(created.id);
      setNoteTargetId(null);
      setProjectSection("tracks");
      setActiveView("project");
      setCreateOpen(false);
      setError("");
    } catch (createError) {
      throw createError;
    }
  }

  async function updateProject(title, description, artist) {
    if (!selectedProject || !isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return;
    }
    try {
      await mutateProject("updateProject", { projectId: selectedProject.id, title, description, artist });
      setEditOpen(false);
      setError("");
    } catch (updateError) {
      setError(String(updateError));
      throw updateError;
    }
  }

  async function renameTrack(trackId, title, artist) {
    if (!selectedProject || !isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return;
    }
    try {
      await mutateProject("updateTrackTitle", { projectId: selectedProject.id, trackId, title, artist: artist ?? null });
      setError("");
    } catch (renameError) {
      setError(String(renameError));
      throw renameError;
    }
  }

  async function reorderTrackGroups(groupIds) {
    if (!selectedProject || !isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return false;
    }
    try {
      const updated = hydrateProject(await invoke("reorderTrackGroups", { projectId: selectedProject.id, groupIds }));
      projectRequests.current.invalidate(updated.id);
      setProjects((current) => current.map((project) => project.id === updated.id ? updated : project));
      updatePlayingQueue(updated);
      setError("");
      return true;
    } catch (reorderError) {
      setError(String(reorderError));
      return false;
    }
  }

  async function promoteVersion(track, projectId = selectedProject?.id) {
    if (!projectId || !isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return;
    }
    if (versionPromotionRef.current) return null;
    versionPromotionRef.current = true;
    try {
      const updated = hydrateProject(await invoke("promoteTrackVersion", { projectId, trackId: track.id }));
      projectRequests.current.invalidate(updated.id);
      setProjects((current) => current.map((project) => project.id === updated.id ? updated : project));
      updatePlayingQueue(updated);
      setError("");
      return updated;
    } catch (promoteError) {
      setError(String(promoteError));
      return null;
    } finally {
      versionPromotionRef.current = false;
    }
  }

  async function removeVersion(project, version, group) {
    if (!isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return;
    }
    if (group.versions.length <= 1) {
      setError("A track must keep one version.");
      return;
    }
    if (!(await flushNoteSave())) return;
    let impact;
    try {
      impact = await invoke("getDeletionImpact", { projectId: project.id, trackId: version.id });
    } catch (impactError) {
      setError(String(impactError));
      return;
    }
    const wasPlaying = playingProjectId === project.id && playingTrackId === version.id;
    setConfirmState({
      title: "Remove version",
      message: `Remove “${version.originalFileName || version.versionName}” from “${group.title}”?${version.isCurrent ? " The next remaining version will become active." : ""}${capsuleDeletionWarning(impact)} The OPAL-managed copy will be deleted. Your original file stays untouched.`,
      confirmLabel: "Remove version",
      destructive: true,
      onConfirm: async () => {
        if (!(await flushNoteSave())) return false;
        try {
          if (wasPlaying) stopPlayback();
          const updated = hydrateProject(await invoke("deleteTrackVersion", { projectId: project.id, trackId: version.id }));
          projectRequests.current.invalidate(updated.id);
          setProjects((current) => current.map((item) => item.id === updated.id ? updated : item));
          if (!wasPlaying) updatePlayingQueue(updated);
          setTrackInfo((current) => {
            if (current?.project.id !== updated.id) return current;
            const visibleTrack = updated.tracks.find((track) => track.id === current.track.id)
              ?? updated.tracks.find((track) => (track.groupId ?? track.id) === group.id && track.isCurrent);
            return visibleTrack ? { project: updated, track: visibleTrack } : null;
          });
          noteContextManagerRef.current.remove(`${project.id}:${version.id}`);
          if (noteTargetId === version.id) setNoteTargetId(null);
          setError("");
          return true;
        } catch (removeError) {
          setError(String(removeError));
          return false;
        }
      },
    });
  }

  const bulkTrackBusyRef = useRef(false);
  async function changeSelectedTracks(project, ids, destinationId = null) {
    if (!isTauri() || bulkTrackBusyRef.current || !(await flushNoteSave())) return false;
    const selected = groupTracks(project).filter(group => ids.includes(group.id));
    if (!selected.length) return false;
    const execute = async () => {
      if (bulkTrackBusyRef.current || !(await flushNoteSave())) return false;
      bulkTrackBusyRef.current = true;
      try {
        const changed = (await invoke("changeTrackGroups", { projectId: project.id, groupIds: ids, destinationId })).map(hydrateProject);
        const affected = new Set(selected.flatMap(group => group.versions.map(track => track.id)));
        const activePlayback = playbackRef.current;
        const movesPlayback = activePlayback.projectId === project.id && affected.has(activePlayback.trackId) && destinationId;
        if (movesPlayback) {
          const destination = changed.find(item => item.id === destinationId);
          const queue = playbackTracks(destination, activePlayback.trackId);
          playbackRef.current = { ...activePlayback, project: destination, projectId: destination.id, queue, index: queue.findIndex(track => track.id === activePlayback.trackId) };
          setPlayingProjectId(destination.id);
        } else if (activePlayback.projectId === project.id && affected.has(activePlayback.trackId)) stopPlayback();
        for (const id of affected) noteContextManagerRef.current.remove(`${project.id}:${id}`);
        setNoteTargetId(current => affected.has(current) ? null : current);
        setFocusedTrackId(current => affected.has(current) ? "" : current);
        for (const updated of changed) projectRequests.current.invalidate(updated.id);
        setProjects(current => current.map(item => changed.find(next => next.id === item.id) ?? item));
        if (!movesPlayback) updatePlayingQueue(changed[0]);
        setNotice(destinationId ? `Moved ${ids.length} track${ids.length === 1 ? "" : "s"} to ${projects.find(item => item.id === destinationId)?.title}.` : `Removed ${ids.length} track${ids.length === 1 ? "" : "s"}.`);
        setError("");
        return true;
      } catch (actionError) { setError(String(actionError)); return false; }
      finally { bulkTrackBusyRef.current = false; }
    };
    if (destinationId) return execute();
    const impacts = await Promise.all(selected.map(group => invoke("getDeletionImpact", { projectId: project.id, trackId: group.current.id, wholeTrack: true }))).catch(impactError => { setError(String(impactError)); return null; });
    if (!impacts) return false;
    const versions = selected.reduce((total, group) => total + group.versions.length, 0);
    setConfirmState({ title: `Remove ${ids.length} tracks`, message: `Remove ${ids.length} selected tracks and all ${versions} versions from “${project.title}”? Their OPAL-managed copies will be deleted. Your original files stay untouched.${impacts.some(impact => impact.affectedCapsules > 0) ? " Referencing Capsules will also be removed." : impacts.map(capsuleDeletionWarning).find(Boolean) ?? ""}`, confirmLabel: "Remove tracks", destructive: true, onConfirm: execute });
    return false;
  }

  async function removeTrack(project, group) {
    if (!isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return;
    }
    if (!(await flushNoteSave())) return;
    const request = { projectId: project.id, trackId: group.current.id, wholeTrack: true };
    let impact;
    try {
      impact = await invoke("getDeletionImpact", request);
    } catch (impactError) {
      setError(String(impactError));
      return;
    }
    const versions = group.versions.length;
    const copies = versions === 1 ? "Its OPAL-managed copy will be deleted." : `All ${versions} versions and their OPAL-managed copies will be deleted.`;
    setConfirmState({
      title: "Remove track",
      message: `Remove “${group.title}” from this project? ${copies}${capsuleDeletionWarning(impact)} Your original files stay untouched.`,
      confirmLabel: "Remove track",
      destructive: true,
      onConfirm: async () => {
        if (!(await flushNoteSave())) return false;
        try {
          const updated = await invoke("deleteTrack", request);
          const remainingIds = new Set(updated.tracks.map((track) => track.id));
          const removedTracks = project.tracks.filter((track) => !remainingIds.has(track.id));
          const removedIds = new Set(removedTracks.map((track) => track.id));
          const playback = playbackRef.current;
          if (playback.projectId === project.id && !remainingIds.has(playback.trackId)) stopPlayback();
          for (const track of removedTracks) noteContextManagerRef.current.remove(`${project.id}:${track.id}`);
          setNoteTargetId((current) => removedIds.has(current) ? null : current);
          setFocusedTrackId((current) => removedIds.has(current) ? "" : current);
          applyProjectUpdate(updated);
          setError("");
          return true;
        } catch (removeError) {
          setError(String(removeError));
          return false;
        }
      },
    });
  }

  async function removeProject(project) {
    if (!isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return;
    }
    if (!(await flushNoteSave())) return;
    let impact;
    try {
      impact = await invoke("getDeletionImpact", { projectId: project.id, trackId: null });
    } catch (impactError) {
      setError(String(impactError));
      return;
    }
    setConfirmState({
      title: "Delete project",
      message: `Delete “${project.title}”?${capsuleDeletionWarning(impact)} Its OPAL-managed audio and artwork copies will be deleted. Your original files stay untouched.`,
      confirmLabel: "Delete project",
      destructive: true,
      onConfirm: async () => {
        return await removeProjectConfirmed(project);
      },
    });
  }

  async function removeProjectConfirmed(project) {
    if (!(await flushNoteSave())) return false;
    try {
      if (playingProjectId === project.id) stopPlayback();
      projectRequests.current.invalidate(project.id);
      await invoke("deleteProject", { projectId: project.id });
      noteContextManagerRef.current.removePrefix(`${project.id}:`);
      setSelectedId("");
      setActiveView("library");
      await reloadProjects("");
      setError("");
      return true;
    } catch (removeError) {
      setError(String(removeError));
      return false;
    }
  }

  async function pickArtwork() {
    if (!selectedProject || !isTauri()) return;
    const choice = await open({ multiple: false, directory: false, filters: ARTWORK_FILTERS });
    if (typeof choice !== "string") return;
    try {
      await mutateProject("setProjectArtwork", { projectId: selectedProject.id, sourcePath: choice });
      setError("");
    } catch (artworkError) {
      setError(String(artworkError));
    }
  }

  async function removeArtwork() {
    if (!selectedProject || !isTauri()) {
      setError("Open the native OPAL app to edit the local library.");
      return;
    }
    setConfirmState({
      title: "Remove artwork",
      message: `Remove the artwork from “${selectedProject.title}”? OPAL will return to its default cover; your original image stays untouched.`,
      confirmLabel: "Remove artwork",
      destructive: true,
      onConfirm: async () => {
        try {
          await mutateProject("removeProjectArtwork", { projectId: selectedProject.id });
          setError("");
        } catch (artworkError) {
          setError(String(artworkError));
        }
      },
    });
  }

  async function openProfile() {
    const shouldOpen = !profileOpen;
    setAccountOpen(false);
    setProfileOpen(shouldOpen);
    if (shouldOpen) void refreshStorageInfo();
  }

  function openAppearance() {
    setProfileOpen(false);
    setAppearancePreview(null);
    setAppearanceOpen(true);
  }

  function closeAppearance() {
    setAppearancePreview(null);
    setAppearanceOpen(false);
  }

  async function applyAppearanceDraft(nextAppearance, backgroundUrl) {
    const result = writeAppearancePreference(nextAppearance);
    if (!result.ok) return { ok: false, error: "OPAL could not save this appearance. Check browser storage and try again." };

    const previousAssetId = appearance.custom?.assetId;
    const savedAppearance = result.appearance;
    setAppearance(savedAppearance);
    setAppearanceAssetUrl(backgroundUrl);
    setAppearanceAssetLoading(false);
    setAppearanceAssetMissing(Boolean(savedAppearance.custom?.assetId && !backgroundUrl && appearanceAssetMissing));
    if (previousAssetId && previousAssetId !== savedAppearance.custom?.assetId && isTauri()) {
      void invoke("removeAppearanceBackground", { assetId: previousAssetId }).catch((cleanupError) => {
        console.warn("OPAL could not remove an unused appearance image", cleanupError);
      });
    }
    return { ok: true, appearance: savedAppearance };
  }

  async function checkForUpdates() {
    if (!isTauri() || import.meta.env.DEV || import.meta.env.VITE_OPAL_DEVELOPMENT === "1") {
      setUpdateError("Updates are available in the installed OPAL alpha builds.");
      return;
    }
    setUpdateStatus("checking");
    setUpdateError("");
    try {
      const update = await check();
      setAvailableUpdate(update);
      setUpdateStatus(update ? "available" : "current");
    } catch (checkError) {
      setUpdateStatus("error");
      setUpdateError(String(checkError));
    }
  }

  async function installAvailableUpdate() {
    if (!availableUpdate) return;
    if (importActiveProjectsRef.current.size || libraryOperation) {
      setUpdateStatus("waiting");
      setUpdateError("Finish the current import, backup, or restore before installing the update.");
      return;
    }
    if (!(await flushNoteSave())) {
      setUpdateStatus("error");
      setUpdateError("OPAL couldn’t save your latest note. Keep OPAL open and retry the save before updating.");
      return;
    }
    setUpdateStatus("downloading");
    setUpdateError("");
    setUpdateProgress({ received: 0, total: 0 });
    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          setUpdateProgress({ received: 0, total: event.data.contentLength ?? 0 });
          setUpdateStatus("downloading");
        } else if (event.event === "Progress") {
          setUpdateProgress((current) => ({ ...current, received: current.received + event.data.chunkLength }));
          setUpdateStatus("downloading");
        } else if (event.event === "Finished") {
          setUpdateStatus("installing");
        }
      });
      setUpdateStatus("installed");
      await relaunch();
    } catch (installError) {
      setUpdateStatus("error");
      setUpdateError(String(installError));
    }
  }

  function openUpdates() {
    setUpdateOpen(true);
    setUpdateError("");
    if (!availableUpdate && updateStatus !== "checking") void checkForUpdates();
  }

  async function refreshStorageInfo() {
    if (!isTauri()) return;
    try {
      setStorageError("");
      setStorageInfo(await invoke("getStorageInfo"));
    } catch (storageLoadError) {
      setStorageError(String(storageLoadError));
      setError(String(storageLoadError));
    }
  }

  async function revealStorageFolder() {
    if (!isTauri()) {
      setError("Open the native OPAL app to reveal local storage.");
      return;
    }
    try {
      await invoke("revealStorageFolder");
    } catch (revealError) {
      setError(String(revealError));
    }
  }

  async function exportLibraryBackup() {
    if (!isTauri()) {
      setError("Open the native OPAL app to export a library backup.");
      return;
    }
    const destination = await open({ multiple: false, directory: true });
    if (typeof destination !== "string") return;
    setLibraryOperation("backup");
    try {
      const backupPath = await invoke("exportBackup", { destination });
      setNotice(`Backup exported to ${backupPath}`);
      setError("");
      await refreshStorageInfo();
    } catch (backupError) {
      setError(String(backupError));
    } finally {
      setLibraryOperation("");
    }
  }

  async function exportProjectToPhone(projectId = selectedProject?.id) {
    if (!projectId || !isTauri()) {
      setError("Open the installed OPAL desktop app and a project to export a phone package.");
      return;
    }
    try {
      const preview = await invoke("previewProjectPackage", { projectId });
      const omitted = preview.omittedTrackCount ? `\n\n${preview.omittedTrackCount} linked ${preview.omittedTrackCount === 1 ? "track will" : "tracks will"} stay in the desktop library because the current phone package format carries local audio only:\n${preview.omittedTrackTitles.map((title) => `• ${title}`).join("\n")}` : "";
      const message = `Send “${preview.projectTitle}” to your iPhone?\n\n${preview.songCount} songs · ${preview.mixCount} mixes · ${preview.momentCount} review moments\n${formatBytes(preview.assetBytes)} of audio and artwork${omitted}\n\nSave one package, then move it through AirDrop, Files, or another file provider.`;
      if (!window.confirm(message)) return;
      const project = projects.find((item) => item.id === projectId);
      const fileName = `${(project?.title || "OPAL Project").replace(/[\\/:*?"<>|]+/g, "-")}.opalproject`;
      const destination = await save({
        title: "Send OPAL project to iPhone",
        defaultPath: fileName,
        filters: [{ name: "OPAL Project", extensions: ["opalproject"] }],
      });
      if (!destination) return;
      const packagePath = await invoke("exportProjectPackage", { projectId, destination });
      setNotice(`Project package ready · ${packagePath}`);
      setError("");
    } catch (exportError) {
      setError(String(exportError));
    }
  }

  async function importPhoneReview(projectId = selectedProject?.id) {
    if (!isTauri()) {
      setError("Open the installed OPAL desktop app to import a phone review.");
      return;
    }
    try {
      const sourcePath = await open({ multiple: false, filters: [{ name: "OPAL Review", extensions: ["opalreview"] }] });
      if (typeof sourcePath !== "string") return;
      const preview = await invoke("previewMobileReview", { sourcePath });
      if (projectId && preview.projectId !== projectId) {
        setError(`This phone review belongs to “${preview.projectTitle}”, not the project currently open.`);
        return;
      }
      if (!preview.newMoments) {
        setNotice(`All ${preview.alreadyReceived} phone review moments for “${preview.projectTitle}” are already here.`);
        return;
      }
      const confirmed = window.confirm(`Import ${preview.newMoments} new ${preview.newMoments === 1 ? "review moment" : "review moments"} into “${preview.projectTitle}”?${preview.alreadyReceived ? `\n\n${preview.alreadyReceived} previously imported moments will be skipped.` : ""}`);
      if (!confirmed) return;
      const imported = await invoke("importMobileReview", { sourcePath });
      await refreshProject(imported.projectId);
      setNotice(`Imported ${imported.newMoments} phone review ${imported.newMoments === 1 ? "moment" : "moments"} into “${imported.projectTitle}”.`);
      setError("");
    } catch (importError) {
      setError(String(importError));
    }
  }

  async function restoreLibraryBackup() {
    if (!isTauri()) {
      setError("Open the native OPAL app to restore a library backup.");
      return;
    }
    const sourcePath = await open({ multiple: false, directory: true });
    if (typeof sourcePath !== "string") return;
    setConfirmState({
      title: "Restore library",
      message: "Restore this OPAL backup? The current local library will be kept as a recoverable pre-restore backup.",
      confirmLabel: "Restore backup",
      destructive: true,
      onConfirm: async () => {
        setLibraryOperation("restore");
        try {
          await invoke("restoreBackup", { sourcePath });
          setRecoveryMode(false);
          await reloadProjects("");
          setProfileOpen(false);
          setError("");
        } catch (restoreError) {
          if (isCompatibilityError(restoreError)) {
            setCompatibilityMode(true);
            setRecoveryMode(false);
            setError(compatibilityMessage(restoreError));
            return true;
          }
          setError(String(restoreError));
          return false;
        } finally {
          setLibraryOperation("");
        }
      },
    });
  }

  async function openDiagnostics() {
    if (!isTauri()) {
      setError("Diagnostics are available in the native OPAL app.");
      return;
    }
    try {
      setDiagnostics(await invoke("getDiagnostics"));
      setDiagnosticsNotice("");
      setDiagnosticsOpen(true);
      setProfileOpen(false);
    } catch (diagnosticsError) {
      setError(String(diagnosticsError));
    }
  }

  async function copyDiagnostics() {
    try {
      await navigator.clipboard.writeText(serializeDiagnosticsReport(diagnostics));
      setDiagnosticsNotice("Diagnostics copied. Review the report before sharing it.");
    } catch {
      setDiagnosticsNotice("Clipboard access is unavailable. Use Export JSON instead.");
    }
  }

  async function exportDiagnostics() {
    const destination = await save({
      defaultPath: `OPAL-Diagnostics-${APP_VERSION}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (typeof destination !== "string") return;
    try {
      const fileName = await invoke("exportDiagnostics", { destination });
      setDiagnosticsNotice(`Saved ${fileName}. Review it before sharing.`);
    } catch {
      setDiagnosticsNotice("OPAL could not save the diagnostics report at that location.");
    }
  }

  async function retryStorage() {
    if (!isTauri()) return;
    try {
      await invoke("retryStorage");
      setRecoveryMode(false);
      await reloadProjects("");
      setError("");
    } catch (retryError) {
      setError(String(retryError));
    }
  }

  async function pickAudioFiles(projectId = selectedProject?.id, groupId = "") {
    if (!projectId || !isTauri()) return;
    if (groupId) return pickLocalAudioFiles(projectId, groupId);
    setAddTracksTarget({ projectId, groupId });
  }

  async function importLocalFiles(projectId, paths, groupId = "") {
    if (!(await flushNoteSave())) return;
    if (!projects.some(p => p.id === projectId)) return;
    setImportOpen(false);
    await runImport(projectId, paths, false, groupId);
  }

  async function openAlpha(mode, project, track = null, other = null, passage = null) {
    if (!project || !(await flushNoteSave())) return;
    stopPlayback();
    setTrackInfo(null);
    setAlphaWorkspace({mode, projectId: project.id, track, other, passage});
  }

  async function pickLocalAudioFiles(projectId, groupId = "") {
    if (!projectId || !isTauri()) return;
    if (importActiveProjectsRef.current.has(projectId)) {
      setImportTargetId(projectId);
      setImportTargetGroupId(groupId);
      setImportOpen(true);
      return;
    }
    const choice = await open({ multiple: true, directory: false, filters: AUDIO_FILTERS });
    const paths = Array.isArray(choice) ? choice : choice ? [choice] : [];
    if (paths.length) await importLocalFiles(projectId, paths, groupId);
  }

  function openAppleMusicLink(projectId) {
    setAddTracksTarget(null);
    setAppleMusicLinkProjectId(projectId);
  }

  function finishAppleMusicImport(updatedProject, importResult = {}) {
    const project = applyProjectUpdate(updatedProject);
    setAppleMusicLinkProjectId("");
    const addedCount = Number(importResult.addedCount ?? 0);
    const duplicateCount = Number(importResult.duplicateCount ?? 0);
    if (!addedCount && duplicateCount) {
      setNotice(duplicateCount === 1
        ? `That Apple Music song is already in “${project.title}”.`
        : `${duplicateCount} Apple Music songs are already in “${project.title}”.`);
    } else if (addedCount && duplicateCount) {
      setNotice(`${addedCount} Apple Music ${addedCount === 1 ? "song added" : "songs added"} to “${project.title}”; ${duplicateCount} already existed.`);
    } else {
      setNotice(`${addedCount || 1} Apple Music ${addedCount === 1 ? "song added" : "songs added"} to “${project.title}”.`);
    }
  }

  function finishSpotifyLinkImport(updatedProject, existed) {
    const project = applyProjectUpdate(updatedProject);
    setSpotifyLinkProjectId("");
    setNotice(existed ? `That Spotify link is already in “${project.title}”.` : `Spotify link added to “${project.title}”.`);
  }

  async function runImport(projectId, paths, allowDuplicates, groupId = "") {
    if (!paths.length || importActiveProjectsRef.current.has(projectId)) {
      setImportTargetId(projectId);
      setImportTargetGroupId(groupId);
      setImportOpen(true);
      return;
    }
    importActiveProjectsRef.current.add(projectId);
    setImportActive(true);
    setImportTargetId(projectId);
    setImportTargetGroupId(groupId);
    setImportOpen(!(groupId && trackInfo?.project.id === projectId));
    setDuplicatePaths([]);
    lastImportRequestRef.current = { projectId, paths: [...paths], allowDuplicates, groupId };
    setImportProgress({ projectId, current: 0, total: paths.length, fileName: "", status: "processing", message: "", results: [] });
    try {
      const summary = await invoke("importAudioFiles", { projectId, paths, allowDuplicates, trackGroupId: groupId || null });
      const updatedProject = await refreshProject(projectId);
      const importedIds = new Set(summary.results.map((result) => result.track?.id).filter(Boolean));
      const importedTracks = updatedProject?.tracks.filter((track) => importedIds.has(track.id)) ?? [];
      if (groupId && importedTracks.length) {
        const updated = updatedProject;
        setTrackInfo(current => current?.project.id === projectId ? {...current, project: updated} : current);
      }
      if (summary.duplicatePaths?.length || summary.results.some((result) => result.status === "failed" || result.status === "unsupported")) {
        setImportOpen(true);
        setTrackInfo((current) => current?.project.id === projectId && (current.track.groupId ?? current.track.id) === groupId ? null : current);
      }
      setDuplicatePaths(summary.duplicatePaths ?? []);
      setImportProgress((current) => ({ ...(current ?? {}), current: paths.length, total: paths.length, status: summary.duplicatePaths?.length ? "duplicates" : "complete", message: summary.duplicatePaths?.length ? "Duplicate files found." : `${summary.importedCount} imported.`, results: summary.results ?? [] }));
      setError("");
    } catch (importError) {
      setImportProgress((current) => ({ ...(current ?? {}), status: "error", message: String(importError) }));
      setError(String(importError));
    } finally {
      importActiveProjectsRef.current.delete(projectId);
      setImportActive(importActiveProjectsRef.current.size > 0);
    }
  }

  function closeImport() {
    setImportOpen(false);
  }

  function dismissWelcome() {
    releaseIntroPlayed.current=true;
    setWelcomeOpen(false);
    try {
      localStorage.setItem(WELCOME_STORAGE_KEY, "seen");
    } catch {
      // The current session can continue even if the preference cannot be saved.
    }
  }

  function dismissWhatsNew() {
    setWhatsNewOpen(false);
    if (!whatsNewPreview) {
      try {
        localStorage.setItem(WHATS_NEW_STORAGE_KEY, "seen");
      } catch {
        // The release note can still be dismissed for this session.
      }
    }
    setWhatsNewPreview(false);
  }

  function previewWhatsNew() {
    releaseIntroPlayed.current=false;
    setProfileOpen(false);
    setWhatsNewPreview(true);
    setWhatsNewOpen(true);
  }

  const visibleSelection = filteredProjects.find((project) => project.id === selectedId)?.id ?? filteredProjects[0]?.id ?? "";
  const libraryShowing = activeView === "library";
  const projectShowing = activeView === "project" && Boolean(selectedProject);
  const gridShowing = libraryShowing && libraryLayout === "grid";
  const carouselShowing = libraryShowing && libraryLayout === "carousel";

  const beginListenSurface = useCallback((binding, launch = {}) => {
    if (!binding) return;
    const source = launch.artworkElement ?? launch.artwork ?? launch.trigger ?? null;
    const bounds = source?.getBoundingClientRect?.();
    const launchElement = source?.tagName === "IMG" ? source : source?.querySelector?.("img") ?? null;
    setListenOriginRect(bounds && bounds.width > 0 && bounds.height > 0
      ? { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height }
      : null);
    setListenMotionLaunch({
      id: ++listenMotionSequenceRef.current,
      kind: launch.kind ?? "carousel",
      returnLabel: activeView === "library"
        ? `Back to ${libraryLayout === "grid" ? "Grid" : "Carousel"}`
        : `Back to ${{ project: "Project", sequence: "Sequence", capsule: "Capsule" }[activeView] ?? "Library"}`,
      element: launchElement,
      projectId: launch.projectId ?? binding.projectId ?? launchElement?.dataset?.listenArtworkProjectId ?? "",
      trackId: launch.trackId ?? binding.trackId ?? launchElement?.dataset?.listenArtworkTrackId ?? "",
    });
    listenReturnFocusRef.current = launch.trigger ?? null;
    launch.trigger?.focus?.({ preventScroll: true });
    setQueueOpen(false);
    setVolumeOpen(false);
    setPlayerMenuOpen(false);
    dispatchListenUi({ type: "OPEN_LISTEN", binding });
  }, [activeView, libraryLayout]);

  const closeListen = useCallback(() => dispatchListenUi({ type: "CLOSE_LISTEN" }), []);
  const finishListenOpening = useCallback(() => dispatchListenUi({ type: "LISTEN_OPENED" }), []);
  const finishListenClosing = useCallback(() => {
    const trigger = listenReturnFocusRef.current;
    listenReturnFocusRef.current = null;
    dispatchListenUi({ type: "LISTEN_CLOSED" });
    setListenOriginRect(null);
    setListenMotionLaunch(null);
    window.requestAnimationFrame(() => {
      if (trigger?.isConnected && !trigger.inert) trigger.focus({ preventScroll: true });
    });
  }, []);

  const changeCarouselSurface = useCallback((surface, projectId, launch) => {
    // The card that launched a surface is authoritative, including after a
    // short carousel has moved through its empty slots.
    if (surface !== "closed") setSelectedId(projectId);
    if (surface === "closed") {
      dispatchListenUi({ type: "CLOSE_CAROUSEL_SURFACE", projectId });
    } else if (surface === "listen") {
      const project = projects.find((item) => item.id === projectId);
      if (!project) return;
      const selection = resolveCarouselListenTarget({
        project,
        currentTracks: currentVersions(project),
        activePlayback: activePlaybackProject && activePlaybackTrack
          ? { projectId: activePlaybackProject.id, trackId: activePlaybackTrack.id }
          : null,
        lastSelectedTrackId: lastListenSelectionRef.current.get(project.id)
          ?? (playingProjectId === project.id ? playingTrackId : ""),
      });
      if (!selection.track) {
        setNotice("This project has no available track to listen to.");
        return;
      }
      if (selection.binding.type === "preview") lastListenSelectionRef.current.set(project.id, selection.track.id);
      beginListenSurface(selection.binding, {
        ...launch,
        kind: "carousel",
        projectId: project.id,
        trackId: selection.track.id,
      });
    } else {
      dispatchListenUi({ type: "OPEN_CAROUSEL_SURFACE", surface, projectId });
    }
  }, [activePlaybackProject, activePlaybackTrack, beginListenSurface, playingProjectId, playingTrackId, projects]);

  const openListenFromPlayer = useCallback(async (artworkElement, trigger) => {
    const target = resolveFloatingListenTarget({
      fallbackProject: displayProject,
      fallbackTrack: displayTrack,
      activePlayback: activePlaybackProject && activePlaybackTrack
        ? { project: activePlaybackProject, track: activePlaybackTrack }
        : null,
    });
    if (!target.binding) return;
    if (listenUiState.carouselSurface.type === "notes" && !(await flushNoteSave())) return;
    if (target.binding.type === "preview") lastListenSelectionRef.current.set(target.project.id, target.track.id);
    beginListenSurface(target.binding, {
      artworkElement,
      trigger,
      kind: "player",
      projectId: target.project.id,
      trackId: target.track.id,
    });
  }, [activePlaybackProject, activePlaybackTrack, beginListenSurface, displayProject, displayTrack, listenUiState.carouselSurface.type, noteContextKey]);

  const playListenTarget = useCallback((project, track, startAtMs = 0) => {
    if (!project || !track) return;
    lastListenSelectionRef.current.set(project.id, track.id);
    dispatchListenUi({ type: "BIND_LISTEN_PLAYBACK" });
    startPlayback(project, track, -1, null, clampPreviewPosition(startAtMs, track.durationMs), true, playbackRef.current.sequenceMode);
  }, []);

  const browseListenPreview = useCallback((direction) => {
    if (direction === "playback") {
      if (activePlaybackProject && activePlaybackTrack) dispatchListenUi({ type: "BIND_LISTEN_PLAYBACK" });
      return;
    }
    if (!listenProject || !listenTrack) return;
    const tracks = playbackTracks(listenProject, listenTrack.id);
    if (!tracks.length) return;
    const currentIndex = tracks.findIndex((item) => item.id === listenTrack.id);
    const nextTrack = tracks[(Math.max(0, currentIndex) + (direction < 0 ? -1 : 1) + tracks.length) % tracks.length];
    lastListenSelectionRef.current.set(listenProject.id, nextTrack.id);
    dispatchListenUi({ type: "BIND_LISTEN_PREVIEW", projectId: listenProject.id, trackId: nextTrack.id, pendingSeekMs: 0 });
  }, [activePlaybackProject, activePlaybackTrack, listenProject, listenTrack]);

  const updateListenPreviewSeek = useCallback((pendingSeekMs, duration) => {
    if (listenBinding.type !== "preview") return;
    dispatchListenUi({
      type: "UPDATE_LISTEN_PREVIEW_SEEK",
      projectId: listenBinding.projectId,
      trackId: listenBinding.trackId,
      pendingSeekMs,
      durationMs: duration,
    });
  }, [listenBinding]);

  const selectQueuedPlaybackTrack = useCallback((track, index) => {
    const active = playbackRef.current;
    if (!active.project || !track) return;
    dispatchListenUi({ type: "BIND_LISTEN_PLAYBACK" });
    lastListenSelectionRef.current.set(active.project.id, track.id);
    startPlayback(active.project, track, index, active.queue, 0, true, active.sequenceMode);
  }, []);

  function jumpListenToMoment(project, track, moment) {
    if (!project || !track || !moment) return;
    const targetMs = clampPreviewPosition(moment.timeMs, track.durationMs || durationMs);
    const active = playbackRef.current;
    const sameTrack = active.projectId === project.id && active.trackId === track.id;
    if (sameTrack && playbackState !== "ended" && playbackState !== "error") {
      playbackRef.current = { ...active, pendingSeekMs: targetMs };
      setElapsedMs(targetMs);
      const audio = audioRef.current;
      if (audio && audio.readyState >= 1 && Number.isFinite(audio.duration)) {
        try { audio.currentTime = Math.min(targetMs / 1000, audio.duration); } catch { /* metadata may still be settling */ }
      }
      return;
    }
    dispatchListenUi({ type: "BIND_LISTEN_PLAYBACK" });
    startPlayback(project, track, -1, null, targetMs, true, active.sequenceMode);
  }

  useEffect(() => {
    const surface = listenUiState.carouselSurface;
    if (surface.type === "closed") return;
    if (!carouselShowing || surface.projectId !== visibleSelection || !filteredProjects.some((project) => project.id === surface.projectId)) {
      dispatchListenUi({ type: "CLOSE_CAROUSEL_SURFACE", projectId: surface.projectId });
    }
  }, [carouselShowing, filteredProjects, listenUiState.carouselSurface, visibleSelection]);

  useLayoutEffect(() => {
    const position = libraryPositionRef.current;
    let scrollTop = 0;
    if (activeView === "library") {
      libraryPositionRef.current = null;
      if (libraryLayout === "grid" && position?.layout === "grid") {
        const card = stageRef.current?.querySelector(`[data-grid-project="${CSS.escape(position.projectId)}"]`);
        card?.focus({ preventScroll: true });
        scrollTop = position.scrollTop;
      }
    }
    window.scrollTo({ top: scrollTop, behavior: "instant" });
  }, [activeView, libraryLayout]);

  useLayoutEffect(() => {
    const transition = coverTransitionRef.current;
    coverTransitionRef.current = null;
    const stage = stageRef.current;
    if (!stage || transition?.view !== activeView) return;

    // Grid has already restored its scroll position in the layout effect above.
    const opening = activeView === "project";
    if (opening && transition.projectId !== selectedId) return;
    const cover = opening
      ? stage.querySelector(".project-detail-screen .project-sleeve-shell")
      : findLibraryCover(libraryLayout, transition.projectId, transition.offset);
    const details = opening ? stage.querySelector(".project-main-column") : null;
    const carousel = !opening && libraryLayout === "carousel" ? stage.querySelector(".library-screen") : null;
    return animateCover(stage, transition.source, cover, { details, carousel });
  }, [activeView, libraryLayout, selectedId]);
  const topbarImportProject = libraryShowing ? null : selectedProject;
  const dropProject = libraryShowing && libraryDropTarget
    ? filteredProjects.find((project) => project.id === libraryDropTarget.projectId)
    : null;

  return <div className={`opal-app${visibleAppearance.themeId === "custom" && visibleBackgroundUrl ? " has-custom-background" : ""}`} data-overlay-background data-welcome-arrival={welcomeArrival} data-view={activeView} data-library-layout={libraryShowing ? libraryLayout : undefined} data-listen-transition={listenUiState.listen.transition}>
    <div className={`ambient-field${visibleAppearance.themeId === "custom" && visibleBackgroundUrl ? " has-custom-image" : ""}`} aria-hidden="true">
      {visibleAppearance.themeId === "custom" && visibleBackgroundUrl && <img className="appearance-background-image" src={visibleBackgroundUrl} alt="" />}
    </div>
    <header className="topbar" onMouseDown={handleWindowMouseDown} inert={libraryShowing && listenUiState.carouselSurface.type === "listen"}>
      <div className={`header-bar${searchOpen ? " is-searching" : ""}${developmentBadgeVisible ? " has-development-badge" : ""}`}>
        <div className="header-leading">
          <div className="topbar-left"><button className="brand-lockup" type="button" onClick={() => returnToLibrary()} aria-label="Open OPAL library"><img className="brand-mark" src="/opal-mark.png" alt="" /><span className="brand-name">OPAL</span></button>{IS_DEVELOPMENT_BUILD && developmentBadgeVisible && <span className="development-badge">Development</span>}</div>
          <div className="header-tools" role="group" aria-label="Library tools">
            <div className={`header-search${searchOpen ? " is-open" : ""}`} role="search" onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget) && !query) setSearchOpen(false);
            }} onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
              setSearchOpen(false);
              searchToggleRef.current?.focus();
            }}>
              <button ref={searchToggleRef} type="button" className="header-search-toggle" aria-label={searchOpen ? "Focus search" : "Search library"} aria-expanded={searchOpen} aria-controls="header-search-input" title="Search (⌘/Ctrl K)" onClick={() => { setSearchOpen(true); searchInputRef.current?.focus(); }}><MagnifyingGlass size={17} weight="regular" /></button>
              <input id="header-search-input" ref={searchInputRef} value={query} onFocus={() => setSearchOpen(true)} onChange={(event) => setQuery(event.target.value)} placeholder="Search" aria-label="Search library" />
              <button type="button" className="header-search-close" hidden={!searchOpen && !query} aria-label={query ? "Clear and close search" : "Close search"} onClick={() => { setQuery(""); setSearchOpen(false); searchToggleRef.current?.focus(); }}><X size={14} /></button>
            </div>
            <button
              type="button"
              className={`topbar-import${libraryShowing ? " project-add-glass" : ""}${importActive ? " is-busy" : ""}`}
              title={libraryShowing && !importActive ? "New project" : undefined}
              aria-label={importActive ? "Show import progress" : topbarImportProject ? `Import audio into ${topbarImportProject.title}` : "Create a new project"}
              onClick={() => importActive ? setImportOpen(true) : (topbarImportProject ? pickAudioFiles(topbarImportProject.id) : setCreateOpen(true))}
            ><Plus size={20} aria-hidden="true" /></button>
          </div>
        </div>
        <HeaderLayoutSwitch returnLayout={libraryLayout} layout={projectShowing ? "project" : gridShowing ? "grid" : carouselShowing ? "carousel" : "none"} onChange={returnToLibrary} />
        <div className="topbar-actions">
          <HeaderSort
            scope={projectShowing ? "tracks" : "projects"}
            mode={projectShowing ? projectSortPreference.sortMode : sortMode}
            direction={projectSortPreference.sortDirection}
            onChange={projectShowing ? changeProjectSortMode : setSortMode}
            onDirectionChange={(direction) => updateProjectSort({ sortDirection: direction })}
            hidden={!libraryShowing && !projectShowing}
          />
          <button type="button" className="header-account" onClick={() => { setProfileOpen(false); setAccountOpen((open) => !open); }} aria-label="Open profile" aria-haspopup="dialog" aria-expanded={accountOpen} title="Profile"><UserCircle size={20} aria-hidden="true" /></button>
          <button type="button" className="profile-button" onClick={openProfile} aria-label="Open OPAL settings" aria-expanded={profileOpen} title="Settings"><GearSix size={17} aria-hidden="true" /></button>
          {accountOpen && <LocalProfilePopover stats={profileStats} onClose={() => setAccountOpen(false)} />}
          {profileOpen && <ProfilePopover nativeAvailable={isTauri()} storageInfo={storageInfo} storageError={storageError} importProgress={importProgress} updateStatus={updateStatus} updateAvailable={Boolean(availableUpdate)} onCheckUpdates={checkForUpdates} onOpenUpdates={openUpdates} onAppearance={openAppearance} developmentBadgeVisible={developmentBadgeVisible} onToggleDevelopmentBadge={IS_DEVELOPMENT_BUILD ? () => setDevelopmentBadgeVisible((visible) => !visible) : undefined} onPreviewUpdateBanner={IS_DEVELOPMENT_BUILD ? () => {
          setProfileOpen(false);
          setUpdateBannerPreview((current) => current + 1);
        } : undefined} onPreviewWhatsNew={IS_DEVELOPMENT_BUILD || APP_VERSION === WHATS_NEW_RELEASE.version ? previewWhatsNew : undefined} onRevealFolder={revealStorageFolder} onExportBackup={exportLibraryBackup} onRestoreBackup={restoreLibraryBackup} onRetryStorage={refreshStorageInfo} onDiagnostics={openDiagnostics} onReplayWelcome={() => { setProfileOpen(false); releaseIntroPlayed.current=false; setWelcomeOpen(true); }} onClose={() => setProfileOpen(false)} />}</div>
      </div>
    </header>
    {appearanceOpen && <AppearanceDialog
      appliedAppearance={appearance}
      backgroundUrl={appearanceAssetUrl}
      assetMissing={appearanceAssetMissing}
      nativeAvailable={isTauri()}
      assetStorageReady={appearanceAssetsReady}
      onPreview={(previewAppearance, previewUrl) => {
        setAppearancePreview({ appearance: previewAppearance, backgroundUrl: previewUrl ?? null });
      }}
      onApply={applyAppearanceDraft}
      onClose={closeAppearance}
    />}
    {error && <div className="error-banner" role="alert"><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Dismiss message"><X size={14} /></button></div>}
    {notice && <NoticeBanner key={notice} message={notice} onDismiss={dismissNotice} />}
    {!updateOpen && !updateCardPreviewOpen && (availableUpdate || showUpdateBannerPreview) && (
      <button
        key={showUpdateBannerPreview ? `update-preview-${updateBannerPreview}` : "available-update"}
        type="button"
        className="update-available-banner"
        onClick={showUpdateBannerPreview ? () => { setUpdateBannerPreview(0); setUpdateCardPreviewOpen(true); } : openUpdates}
        title={showUpdateBannerPreview ? "Preview the update card" : undefined}
      >
        <CloudCheck size={15} aria-hidden="true" />
        <span>{showUpdateBannerPreview ? `Demo · OPAL ${WHATS_NEW_RELEASE.version} is ready` : `OPAL ${availableUpdate.version} is ready`}</span>
        <ArrowUpRight size={14} aria-hidden="true" />
      </button>
    )}
    <main ref={stageRef} className="stage">
      <div className="library-drop-status" role="status">
        {dropProject && <span><Plus size={14} aria-hidden="true" />Add to {dropProject.title}</span>}
      </div>
    {compatibilityMode ? <CompatibilityView onRevealFolder={revealStorageFolder} /> : recoveryMode ? <RecoveryView onRevealFolder={revealStorageFolder} onRestore={restoreLibraryBackup} onRetry={retryStorage} /> : activeView === "project" && selectedProject ? <ProjectView reviewOpenOnly={reviewOpenOnly} returnLayout={libraryLayout} key={selectedProject.id} project={selectedProject} sortPreference={projectSortPreference} onSortPreferenceChange={updateProjectSort} onSortModeChange={changeProjectSortMode} capsules={capsuleSummaries} capsulesLoading={capsuleShelfLoading} onOpenCapsule={requestOpenCapsule} playingTrackId={playingProjectId === selectedProject.id ? playingTrackId : ""} isPlaying={playbackState === "playing"} focusedTrackId={focusedTrackId} selectedMomentId={selectedMomentId} section={projectSection} onSectionChange={changeProjectSection} noteTargetId={noteTargetId} noteText={noteText} noteStatus={noteStatus} nativeAvailable={isTauri()} onBack={() => returnToLibrary()} onTrackInfo={(track) => setTrackInfo({ project: selectedProject, track })} onTogglePlayback={togglePlayback} onTrackSelect={(track) => playLibraryTrack(selectedProject, track)} onMomentSelect={selectMoment} onMomentJump={jumpToMoment} onMomentUpdate={updateMoment} onMomentDelete={removeMoment} onJumpUnresolved={jumpUnresolved} onPlay={() => playbackTracks(selectedProject)[0] && startPlayback(selectedProject, playbackTracks(selectedProject)[0], 0)} reviewPanel={alphaWorkspace?.mode === "review" && alphaWorkspace.projectId === selectedProject.id ? <AlphaWorkspace inline {...alphaWorkspace} project={selectedProject} projects={projects} onClose={options => {if(options?.remaining){setReviewOpenOnly(true);const t=currentVersions(selectedProject).find(t=>t.moments?.some(m=>!m.isResolved));if(t)setNoteTargetId(t.id);}setAlphaWorkspace(null);}} onReload={id => refreshProject(id)} onPromote={t => promoteVersion(t, selectedProject.id)}/> : null} onOpenReview={() => openAlpha("review", selectedProject)} onCloseReview={() => setAlphaWorkspace(null)} onAddReviewMoment={chosen => { const t=chosen || currentVersions(selectedProject).find(t=>t.source?.kind==="local"); if(t) void openAlpha("edit",selectedProject,t,null,{startMs:0}); }} onCompareMoment={(a,b,m) => openAlpha("compare", selectedProject, a, b, m)} onOpenSequence={() => openSequenceRoom(selectedProject)} onCreateCapsule={() => openCapsuleBuilder(selectedProject)} onExportPackage={() => exportProjectToPhone(selectedProject.id)} onImportReview={() => importPhoneReview(selectedProject.id)} onNoteChange={handleNoteChange} onFlushNotes={flushNoteSave} onNoteTargetChange={changeNoteTarget} onImport={() => pickAudioFiles(selectedProject.id)} onAddVersion={(group) => pickAudioFiles(selectedProject.id, group.id)} onEditProject={() => setEditOpen(true)} onEditArtwork={pickArtwork} onRemoveArtwork={removeArtwork} onRemoveProject={() => removeProject(selectedProject)} onRenameTrack={renameTrack} onReorderGroups={reorderTrackGroups} onRemoveTrack={(group) => removeTrack(selectedProject, group)} projects={projects} onChangeSelectedTracks={changeSelectedTracks} /> : activeView === "sequence" && selectedProject ? <SequenceRoom project={selectedProject} playingTrackId={playingProjectId === selectedProject.id ? playingTrackId : ""} playbackState={playbackState} elapsedMs={elapsedMs} durationMs={durationMs || displayTrack?.durationMs || 0} onBack={leaveSequenceRoom} onPlayTrack={playSequenceTrack} onAuditionTransition={auditionTransition} onReorderGroups={reorderTrackGroups} onUpdateTransition={updateTransition} onPlay={() => toggleSequencePlayback(selectedProject)} onPrevious={playPrevious} onNext={playNext} onProgressChange={seekPlayback} onCreateCapsule={() => openCapsuleBuilder(selectedProject)} /> : activeView === "capsule" && selectedProject && capsule ? <CapsuleView capsule={capsule} project={selectedProject} playingTrackId={playingProjectId === selectedProject.id ? playingTrackId : ""} playbackState={playbackState} elapsedMs={elapsedMs} durationMs={durationMs || displayTrack?.durationMs || 0} onBack={leaveCapsuleView} onPlayTrack={playCapsuleTrack} onPlay={() => toggleCapsulePlayback(capsule)} onPrevious={playPrevious} onNext={playNext} onProgressChange={seekPlayback} onCopyReference={() => copyCapsuleReference(capsule)} onOpenResponse={() => setCapsuleResponseOpen(true)} onAddResponse={addCapsuleResponse} /> : <LibraryView carouselSurface={listenUiState.carouselSurface} onCarouselSurfaceChange={changeCarouselSurface} listenState={listenUiState.listen} noteManager={noteContextManagerRef.current} preferredNoteTargetId={noteTargetId ?? "project"} nativeAvailable={isTauri()} onFlushNotes={flushNoteSave} layout={libraryLayout} dropTargetKey={dropProject ? libraryDropTarget.key : undefined} loading={loading} projects={filteredProjects} selectedId={visibleSelection} query={query} trackMatches={trackMatches} onOpenProject={openProject} onPlayTrack={playLibraryTrack} onAddTracks={pickAudioFiles} playingProjectId={playingProjectId} playingTrackId={playingTrackId} playbackState={playbackState} progress={progressValue} onCreateProject={() => setCreateOpen(true)} onClearSearch={() => setQuery("")} onStep={stepLibrarySelection} onProjectSelect={setSelectedId} />}</main>
    {activeView !== "sequence" && activeView !== "capsule" && displayProject && displayTrack && <Player
      project={displayProject}
      track={displayTrack}
      selectedMomentId={selectedMomentId}
      status={playbackState}
      playbackError={playbackError}
      isPlaying={playbackState === "playing"}
      progress={progressValue}
      elapsedMs={elapsedMs}
      durationMs={durationMs || displayTrack.durationMs}
      volume={volume}
      muted={muted}
      volumeUnavailableMessage={displayTrack.source?.kind === "appleMusic" ? "Use your Mac’s volume keys for Apple Music." : ""}
      volumeOpen={volumeOpen}
      queueOpen={queueOpen}
      menuOpen={playerMenuOpen}
      shuffleEnabled={shuffleEnabled}
      repeatMode={repeatMode}
      listenOpen={listenSurfaceActive}
      listenTransition={listenUiState.listen.transition}
      onExpandListen={(event, artworkElement) => openListenFromPlayer(artworkElement, event.currentTarget)}
      onTogglePlay={togglePlayback}
      onPrevious={playPrevious}
      onNext={playNext}
      onProgressChange={seekPlayer}
      onCreateMoment={(timeMs) => createMoment(displayProject, displayTrack, timeMs)}
      onSelectMoment={(moment) => selectMoment(displayProject, displayTrack, moment)}
      onVolumeChange={(event) => { setVolume(Number(event.target.value)); setMuted(false); }}
      onToggleMute={() => setMuted((value) => !value)}
      onToggleVolume={() => setVolumeOpen((openState) => !openState)}
      onToggleQueue={() => setQueueOpen((openState) => !openState)}
      onToggleMenu={() => setPlayerMenuOpen((openState) => !openState)}
      onToggleShuffle={toggleShuffle}
      onToggleRepeat={cycleRepeatMode}
      onOpenProject={() => openProject(displayProject.id)}
      onShowTrack={() => openProject(displayProject.id, displayTrack.id)}
      onOpenNotes={() => openProject(displayProject.id, displayTrack.id, displayTrack.id)}
      onRevealFile={async () => { try { await invoke("revealManagedFile", { managedFileRef: displayTrack.managedFileRef }); } catch (revealError) { setError(String(revealError)); } }}
      onShowInfo={() => setTrackInfo({ project: displayProject, track: displayTrack })}
    />}
    {activeView !== "sequence" && activeView !== "capsule" && queueOpen && displayProject && <QueuePopover project={displayProject} currentIndex={displayQueueIndex} onSelect={(track, index) => { startPlayback(displayProject, track, index); setQueueOpen(false); }} onClose={() => setQueueOpen(false)} />}
    {listenSurfaceActive && <ListenSurface
      transition={listenUiState.listen.transition}
      binding={listenBinding}
      project={listenProject}
      track={listenTrack}
      projects={projects}
      noteManager={noteContextManagerRef.current}
      playbackProject={activePlaybackProject}
      playbackTrack={activePlaybackTrack}
      playbackState={playbackState}
      playbackError={playbackError}
      elapsedMs={elapsedMs}
      durationMs={durationMs}
      queue={playbackRef.current.queue}
      queueIndex={playbackRef.current.index}
      volume={volume}
      muted={muted}
      volumeUnavailableMessage={activePlaybackTrack?.source?.kind === "appleMusic" ? "Use your Mac’s volume keys for Apple Music." : ""}
      shuffleEnabled={shuffleEnabled}
      repeatMode={repeatMode}
      utility={listenUiState.listen.utility}
      originRect={listenOriginRect}
      motionLaunch={listenMotionLaunch}
      customBackgroundActive={visibleAppearance.themeId === "custom" && Boolean(visibleBackgroundUrl)}
      nativeAvailable={isTauri()}
      childDialogOpen={Boolean(trackInfo && listenSurfaceActive)}
      onClose={closeListen}
      onOpened={finishListenOpening}
      onClosed={finishListenClosing}
      onPlayDisplayed={playListenTarget}
      onTogglePlayback={togglePlayback}
      onPrevious={playPrevious}
      onNext={playNext}
      onBrowsePreview={browseListenPreview}
      onPreviewSeek={updateListenPreviewSeek}
      onWindowMouseDown={handleWindowMouseDown}
      onPlaybackSeek={seekPlayback}
      onToggleShuffle={toggleShuffle}
      onToggleRepeat={cycleRepeatMode}
      onOpenUtility={(utility) => dispatchListenUi({ type: "OPEN_LISTEN_UTILITY", utility })}
      onCloseUtility={() => dispatchListenUi({ type: "CLOSE_LISTEN_UTILITY" })}
      onVolumeChange={(event) => { setVolume(Number(event.target.value)); setMuted(false); }}
      onToggleMute={() => setMuted((value) => !value)}
      onSelectQueueTrack={selectQueuedPlaybackTrack}
      onCreateMoment={createMoment}
      onFlushNotes={flushNoteSave}
      onOpenTrackDetails={(project, track) => setTrackInfo({ project, track })}
      onJumpToMoment={jumpListenToMoment}
    />}
    {showWelcome && (
      <CinematicWelcome projects={projects} mode="welcome" onIntroComplete={()=>{releaseIntroPlayed.current=true;}} onClose={dismissWelcome}>
        <Onboarding onClose={dismissWelcome} onEnter={() => { dismissWelcome(); void returnToLibrary(); }} />
      </CinematicWelcome>
    )}
    {showWhatsNew && (
      <CinematicWelcome projects={projects} mode="update" skipIntro={releaseIntroPlayed.current} onIntroComplete={()=>{releaseIntroPlayed.current=true;}} onClose={dismissWhatsNew}>
        <WhatsNew onClose={dismissWhatsNew} />
      </CinematicWelcome>
    )}
    {IS_DEVELOPMENT_BUILD && updateCardPreviewOpen && <UpdateDialog
      preview
      update={{ version: WHATS_NEW_RELEASE.version, body: WHATS_NEW_RELEASE.summary }}
      appVersion={APP_VERSION}
      status="available"
      progress={{ received: 0, total: 0 }}
      onClose={() => setUpdateCardPreviewOpen(false)}
    />}
    {updateOpen && <UpdateDialog update={availableUpdate} appVersion={APP_VERSION} status={updateStatus} progress={updateProgress} error={updateError} busy={Boolean(importActive || libraryOperation)} onCheck={checkForUpdates} onInstall={installAvailableUpdate} onClose={() => setUpdateOpen(false)} />}
    {createOpen && <CreateProjectPrompt onClose={() => setCreateOpen(false)} onCreate={createProject} />}
    {editOpen && selectedProject && <ProjectEditorPrompt project={selectedProject} onClose={() => setEditOpen(false)} onSave={updateProject} />}
    {addTracksTarget && addTracksProject && <AddTracksPrompt
      project={addTracksProject}
      onClose={() => setAddTracksTarget(null)}
      onChooseFiles={() => { const target = addTracksTarget; setAddTracksTarget(null); void pickLocalAudioFiles(target.projectId, target.groupId); }}
      onAppleMusic={appleMusicAvailable ? () => openAppleMusicLink(addTracksProject.id) : null}
    />}
    {appleMusicProject && <AppleMusicLinkDialog
      project={appleMusicProject}
      onClose={() => setAppleMusicLinkProjectId("")}
      onAdded={(updatedProject, existed) => finishAppleMusicImport(updatedProject, existed)}
    />}
    {spotifyLinkProject && <SpotifyLinkDialog
      project={spotifyLinkProject}
      onClose={() => setSpotifyLinkProjectId("")}
      onAdded={(updatedProject, existed) => finishSpotifyLinkImport(updatedProject, existed)}
    />}
    {importOpen && importProject && <ImportPrompt project={importProject} groupTitle={importTargetGroup?.title} progress={importProgress} duplicatePaths={duplicatePaths} onClose={closeImport} onChooseFiles={() => pickAudioFiles(importProject.id, importTargetGroupId)} onRetryImport={() => { const request = lastImportRequestRef.current; if (request) runImport(request.projectId, request.paths, request.allowDuplicates, request.groupId); }} onImportDuplicates={() => runImport(importProject.id, duplicatePaths, true, importTargetGroupId)} onSkipDuplicates={() => { setDuplicatePaths([]); setImportProgress((current) => ({ ...(current ?? {}), status: "complete", message: "Duplicates skipped." })); }} />}
    {capsuleCreateOpen && selectedProject && <CreateCapsulePrompt project={selectedProject} onClose={() => setCapsuleCreateOpen(false)} onCreate={(options) => createCapsule(selectedProject, options)} />}
    {capsuleUnlockTarget && <CapsuleUnlockPrompt summary={capsuleUnlockTarget} error={capsuleUnlockError} onClose={() => { setCapsuleUnlockTarget(null); setCapsuleUnlockError(""); }} onSubmit={(password) => openCapsuleSummary(capsuleUnlockTarget, password)} />}
    {capsuleResponseOpen && capsule && <CapsuleResponsePrompt capsule={capsule} currentTrack={selectedProject?.tracks.find((track) => track.id === playingTrackId) ?? capsule.tracks[0]} timeMs={playingProjectId === selectedProject?.id ? elapsedMs : 0} onClose={() => setCapsuleResponseOpen(false)} onSend={addCapsuleResponse} />}
    {trackInfo && !confirmState && <TrackInfoDialog key={trackInfo.track.id} project={projects.find((project) => project.id === trackInfo.project.id) ?? trackInfo.project} track={trackInfo.track}
      importBusy={importActive && importTargetId === trackInfo.project.id && importTargetGroupId === (trackInfo.track.groupId ?? trackInfo.track.id)}
      importProgress={importTargetId === trackInfo.project.id && importTargetGroupId === (trackInfo.track.groupId ?? trackInfo.track.id) ? importProgress : null}
      isPlaying={playingTrackId === trackInfo.track.id && playbackState === "playing"}
      playbackProgress={playingTrackId === trackInfo.track.id ? progressValue : 0}
      onTogglePlay={() => playLibraryTrack(trackInfo.project, trackInfo.track)}
      onCompare={(a, b) => openAlpha("compare", trackInfo.project, a, b)}
      onPromote={async (version) => {
        const updated = await promoteVersion(version, trackInfo.project.id);
        if (!updated) throw new Error("Could not make this version current.");
        setTrackInfo(current => current ? {project: updated, track: updated.tracks.find(t => t.id === version.id) || version} : current);
      }}
      onOpenProvider={() => openProviderUrl(trackInfo.track.source?.canonicalUrl)}
      onSeek={(event) => {
        const time = Number(event.target.value) / 100 * trackInfo.track.durationMs;
        if (playingTrackId === trackInfo.track.id) seekPlayback(event);
        else startPlayback(trackInfo.project, trackInfo.track, -1, null, time, false);
      }}
      onRemoveVersion={(version, group) => removeVersion(projects.find((project) => project.id === trackInfo.project.id) ?? trackInfo.project, version, group)}
      onSelectVersion={async (version) => {
        setTrackInfo(current => current ? {...current, track: version} : current);
        startPlayback(trackInfo.project, version);
        return true;
      }} onClose={() => setTrackInfo(null)} onAddVersion={() => { const group = groupTracks(trackInfo.project).find((item) => item.versions.some((version) => version.id === trackInfo.track.id)); if (group) pickAudioFiles(trackInfo.project.id, group.id); }} />}
    {diagnosticsOpen && <DiagnosticsDialog diagnostics={diagnostics} notice={diagnosticsNotice} onCopy={copyDiagnostics} onExport={exportDiagnostics} onClose={() => setDiagnosticsOpen(false)} />}
    {alphaWorkspace && alphaWorkspace.mode !== "review" && (() => {
      const project = projects.find(p => p.id === alphaWorkspace.projectId);
      return project ? <AlphaWorkspace {...alphaWorkspace} project={project} projects={projects}
        onClose={() => setAlphaWorkspace(null)} onReload={id => refreshProject(id)}
        onPromote={async track => {
          const updated = await promoteVersion(track, project.id);
          if (!updated) throw new Error("Could not make this version current.");
        }} /> : null;
    })()}
    {confirmState && <ConfirmDialog {...confirmState} busy={confirmBusy} onClose={() => { if (!confirmBusy) setConfirmState(null); }} onConfirm={async () => { if (confirmBusy) return; const action = confirmState.onConfirm; setConfirmBusy(true); try { if ((await action()) !== false) setConfirmState(null); } finally { setConfirmBusy(false); } }} />}
  </div>;
}

function LibraryGrid({ projects, selectedId, dropTargetKey, query, trackMatches, onOpenProject, onCreateProject, onClearSearch }) {
  return <section className="library-grid-view view-stack" aria-label="OPAL library">
    {projects.length ? <div className="projects-grid">
      {projects.map((project) => {
        function openProject() {
          onOpenProject(project.id, trackMatches.get(project.id)?.id ?? "");
        }

        return <article className="project-card" key={project.id}>
          <div className="project-card-art"
            data-audio-drop-project={project.id}
            data-audio-drop-key={`grid:${project.id}`}
            data-drop-active={dropTargetKey === `grid:${project.id}` || undefined}
          >
            <button className="project-card-open" type="button" onClick={openProject} data-grid-project={project.id} aria-label={`Open ${project.title}`} aria-current={project.id === selectedId || undefined}>
              <img src={project.artwork} alt="" />
            </button>
          </div>
          <div className="project-card-meta">
            <button className="project-card-title" type="button" onClick={openProject}>{project.title}</button>
            <div className="project-card-subline"><span>{project.artist?.trim() || `${project.count} ${project.count === 1 ? "track" : "tracks"}`}</span><span>{project.duration}</span></div>
          </div>
        </article>;
      })}
      <button className="project-create-card" type="button" onClick={onCreateProject}>
        <span><Plus size={20} /></span><strong>New project</strong>
      </button>
    </div> : <LibraryEmpty query={query} onCreateProject={onCreateProject} onClearSearch={onClearSearch} />}
  </section>;
}

function LibraryEmpty({ query, onCreateProject, onClearSearch }) {
  const hasSearch = Boolean(query.trim());
  return <div className="empty-library glass">
    <div className="empty-library-art" aria-hidden="true">{hasSearch ? <MagnifyingGlass size={27} weight="regular" /> : <img src="/opal-mark.png" alt="" />}</div>
    <span className="eyebrow">{hasSearch ? "Library search" : "Your listening room"}</span>
    <h1 id="empty-library-title">{hasSearch ? "Nothing found" : <>A home for every <em>version.</em></>}</h1>
    <p>{hasSearch ? <>No project matches “{query}”. Clear your search to see the full collection.</> : "Keep each track, its alternate takes, listening notes, and the moments you want to return to together."}</p>
    <div className="empty-library-actions">
      <button className="button button-primary" type="button" onClick={hasSearch ? onClearSearch : onCreateProject}>{hasSearch ? "Clear search" : "Create a project"}<ArrowUpRight size={14} /></button>
    </div>
  </div>;
}

function LibraryView({ layout, dropTargetKey, loading, projects: visibleProjects, selectedId, query, trackMatches, onOpenProject, onCreateProject, onClearSearch, onStep, onProjectSelect, onPlayTrack, onAddTracks, playingProjectId, playingTrackId, playbackState, progress, carouselSurface, onCarouselSurfaceChange, listenState, noteManager, preferredNoteTargetId, nativeAvailable, onFlushNotes }) {
  if (loading) return <section className="library-screen view-stack loading-library"><div className="library-loading glass"><CircleNotch size={23} weight="thin" /></div></section>;
  if (layout === "grid") return <LibraryGrid
    projects={visibleProjects}
    selectedId={selectedId}
    dropTargetKey={dropTargetKey}
    query={query}
    trackMatches={trackMatches}
    onOpenProject={onOpenProject}
    onCreateProject={onCreateProject}
    onClearSearch={onClearSearch}
  />;
  if (!visibleProjects.length && !query.trim()) return <EmptyProjectCarousel onCreateProject={onCreateProject} />;
  if (!visibleProjects.length) return <section className="library-screen view-stack empty-library-screen" aria-labelledby="empty-library-title">
    <LibraryEmpty query={query} onCreateProject={onCreateProject} onClearSearch={onClearSearch} />
  </section>;
  return <ProjectCarousel
    key={JSON.stringify(visibleProjects.map((project) => project.id))}
    projects={visibleProjects}
    selectedId={selectedId}
    dropTargetKey={dropTargetKey}
    trackMatches={trackMatches}
    onOpenProject={onOpenProject}
    onCreateProject={onCreateProject}
    onStep={onStep}
    onProjectSelect={onProjectSelect}
    onPlayTrack={onPlayTrack}
    onAddTracks={onAddTracks}
    playingProjectId={playingProjectId}
    playingTrackId={playingTrackId}
    playbackState={playbackState}
    progress={progress}
    surface={carouselSurface}
    listenState={listenState}
    noteManager={noteManager}
    preferredNoteTargetId={preferredNoteTargetId}
    nativeAvailable={nativeAvailable}
    onFlushNotes={onFlushNotes}
    onSurfaceChange={onCarouselSurfaceChange}
  />;
}

function ProjectCarousel({ projects, selectedId, dropTargetKey, trackMatches, onOpenProject, onCreateProject, onStep, onProjectSelect, onPlayTrack, onAddTracks, playingProjectId, playingTrackId, playbackState, progress, surface, listenState, noteManager, preferredNoteTargetId, nativeAvailable, onFlushNotes, onSurfaceChange }) {
  const count = projects.length;
  const selectedIndex = Math.max(0, projects.findIndex((project) => project.id === selectedId));
  const [position, setPosition] = useState({ index: selectedIndex, cursor: selectedIndex });
  const ringSize = Math.max(5, count);
  const directionRef = useRef(1);
  let cursor = position.cursor;
  if (selectedIndex !== position.index) {
    const currentIndex = ((cursor % ringSize) + ringSize) % ringSize;
    let delta = selectedIndex - currentIndex;
    if (Math.abs(delta) > ringSize / 2) delta -= Math.sign(delta) * ringSize;
    if (Math.abs(delta) === ringSize / 2) delta = directionRef.current * Math.abs(delta);
    cursor += delta;
    setPosition({ index: selectedIndex, cursor });
  }
  const emptySelected = !projects[((cursor % ringSize) + ringSize) % ringSize];
  const selected = projects[((cursor % ringSize) + ringSize) % ringSize] ?? projects[selectedIndex];
  const orbitRef = useRef(null);
  const previewCloseRef = useRef(null);
  const notesEditorRef = useRef(null);
  const notesRetryRef = useRef(null);
  const notesCloseRef = useRef(null);
  const surfaceOpen = !emptySelected && surface.projectId === selected.id && ["tracks", "notes"].includes(surface.type);
  const previewOpen = surfaceOpen && surface.type === "tracks";
  const notesOpen = surfaceOpen && surface.type === "notes";
  const listenOpen = listenState?.transition && listenState.transition !== "closed";
  const previewTrackId = playingProjectId === selected.id ? playingTrackId : "";
  const tracks = useMemo(() => currentVersions(selected), [selected]);
  const hasPlayableTracks = useMemo(() => playbackTracks(selected).length > 0, [selected]);
  const pointerRef = useRef(null);
  const suppressClickRef = useRef(false);
  const wheelRef = useRef({ delta: 0, lastEvent: 0, lastStep: -Infinity });
  const actionReturnRef = useRef(null);
  const notesSheetRef = useRef(null);
  const notesClosingRef = useRef(false);
  const notesCloseTimerRef = useRef(null);
  const [notesClosing, setNotesClosing] = useState(false);
  const visibleRadius = 2;
  const cards = carouselSlots(projects, cursor);

  useEffect(() => () => window.clearTimeout(notesCloseTimerRef.current), []);

  useEffect(() => {
    if (surface.type !== "closed" && (emptySelected || surface.projectId !== selected.id)) onSurfaceChange("closed", surface.projectId);
  }, [onSurfaceChange, selected.id, surface, emptySelected]);

  useOverlayLayer({
    active: previewOpen,
    elementRef: orbitRef,
    initialFocus: false,
    trapFocus: true,
    onEscape: () => closePreview(),
  });

  useOverlayLayer({
    active: notesOpen,
    elementRef: notesSheetRef,
    initialFocus: false,
    onEscape: () => notesCloseRef.current?.(),
  });

  useEffect(() => {
    const orbit = orbitRef.current;
    function handleWheel(event) {
      if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      if (notesOpen) {
        event.preventDefault();
        return;
      }
      if (event.target.closest(".library-sleeve-back, .library-carousel-action-group") ) return;
      event.preventDefault();
      const now = performance.now();
      const wheel = wheelRef.current;
      if (now - wheel.lastEvent > 150 || Math.sign(wheel.delta) !== Math.sign(event.deltaX)) wheel.delta = 0;
      wheel.lastEvent = now;
      if (now - wheel.lastStep < 320) return;
      wheel.delta += event.deltaX * (event.deltaMode ? 16 : 1);
      if (Math.abs(wheel.delta) < 40) return;
      directionRef.current = Math.sign(wheel.delta);
      wheel.delta = 0;
      wheel.lastStep = now;
      if (orbit.contains(document.activeElement?.closest(".library-sleeve-back, .library-carousel-action-group"))) {
        orbit.focus({ preventScroll: true });
      }
      step(directionRef.current);
    }

    orbit.addEventListener("wheel", handleWheel, { passive: false });
    return () => orbit.removeEventListener("wheel", handleWheel);
  }, [count, cursor, onStep, onProjectSelect, notesOpen]);

  useLayoutEffect(() => {
    if (previewOpen) {
      previewCloseRef.current?.focus({ preventScroll: true });
    } else if (notesOpen) {
      notesEditorRef.current?.focus({ preventScroll: true });
    } else if (actionReturnRef.current) {
      actionReturnRef.current.focus({ preventScroll: true });
      actionReturnRef.current = null;
    }
  }, [notesOpen, previewOpen]);

  function closePreview() {
    if (notesOpen) {
      if (notesClosingRef.current) return;
      notesClosingRef.current = true;
      setNotesClosing(true);
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      notesCloseTimerRef.current = window.setTimeout(() => {
        notesClosingRef.current = false;
        setNotesClosing(false);
        onSurfaceChange("closed", selected.id);
      }, reducedMotion ? 90 : 190);
      return;
    }
    onSurfaceChange("closed", selected.id);
  }

  function step(direction) {
    if (notesOpen) return;
    const orbit = orbitRef.current;
    if (orbit?.contains(document.activeElement?.closest(".library-sleeve-back, .library-carousel-action-group"))) {
      orbit.focus({ preventScroll: true });
    }
    directionRef.current = direction;
    if (count < 5) {
      const nextCursor = cursor + direction;
      setPosition({ ...position, cursor: nextCursor });
      const nextProject = projects[((nextCursor % ringSize) + ringSize) % ringSize];
      // Keep the app selection in sync with the visible card. Otherwise its
      // surface guard immediately closes Notes/Tracks for the newly centred card.
      if (nextProject) onProjectSelect(nextProject.id);
    } else onStep(direction);
  }

  function handlePointerDown(event) {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClickRef.current = false;
    if (notesOpen || event.target.closest(".library-sleeve-back, .library-carousel-action-group")) return;
    pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
  }

  function handlePointerMove(event) {
    const pointer = pointerRef.current;
    if (!pointer || event.pointerId !== pointer.id) return;
    const x = event.clientX - pointer.x;
    const y = event.clientY - pointer.y;
    if (!pointer.dragging) {
      if (Math.abs(x) < 8 || Math.abs(x) < Math.abs(y) * 1.2) return;
      pointer.dragging = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.classList.add("is-dragging");
    }
  }

  function finishPointer(event, cancelled = false) {
    const pointer = pointerRef.current;
    if (!pointer || event.pointerId !== pointer.id) return;
    pointerRef.current = null;
    if (!pointer.dragging) return;
    suppressClickRef.current = true;
    event.currentTarget.classList.remove("is-dragging");
    const x = event.clientX - pointer.x;
    if (!cancelled && Math.abs(x) >= 48) step(x < 0 ? 1 : -1);
  }

  function openCard(project, offset, event) {
    if (notesOpen || (event.detail > 0 && suppressClickRef.current)) return;
    onOpenProject(project.id, trackMatches.get(project.id)?.id ?? "", null, offset);
  }

  function stopActionGesture(event) {
    event.stopPropagation();
  }

  return (
    <section className="library-screen view-stack" aria-label="OPAL library">
      <h1 className="library-accessible-title">Library</h1>
      <div className="carousel-wrap">
        {<button type="button" className="carousel-control carousel-control-left" onClick={() => step(-1)} aria-label="Previous project" disabled={notesOpen}><CaretLeft size={22} /></button>}
        <div
          ref={orbitRef}
          className="sleeve-orbit"
          data-notes-open={notesOpen || notesClosing ? "true" : undefined}
          role="group"
          tabIndex={-1}
          aria-label="Project carousel. Swipe or use the arrow keys to browse."
          onKeyDown={(event) => {
            if (notesOpen || event.target.closest(".library-sleeve-back, .library-carousel-action-group")) return;
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus({ preventScroll: true });
            step(event.key === "ArrowLeft" ? -1 : 1);
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={(event) => { if (!pointerRef.current?.dragging) finishPointer(event, true); }}
          onPointerUp={finishPointer}
          onPointerCancel={(event) => finishPointer(event, true)}
          onLostPointerCapture={(event) => finishPointer(event, true)}
        >
          {cards.map(({ project, offset, slot, key, create, mirror }) => {
            if (!project) return <CarouselEmptySleeve key={key} offset={offset} buffered={Math.abs(offset) > visibleRadius} create={create} disabled={notesOpen || listenOpen} onCreateProject={onCreateProject} />;
            const buffered = Math.abs(offset) > visibleRadius;
            const isSelected = offset === 0;
            const flipped = isSelected && previewOpen;
            const cardKey = `carousel:${slot}:${project.id}`;
            return (
              <div
                key={key}
                className={`sleeve${isSelected ? " is-selected" : ""}${buffered ? " is-buffered" : ""}`}
                data-offset={offset}
                data-flipped={flipped}
                data-notes-closing={isSelected && notesClosing ? "true" : undefined}
                data-audio-drop-project={buffered ? undefined : project.id}
                data-audio-drop-key={buffered ? undefined : cardKey}
                data-drop-active={dropTargetKey === cardKey || undefined}
                aria-hidden={buffered || mirror || undefined}
              >
                <div className="library-sleeve-turn">
                  <div className="library-sleeve-face library-sleeve-front" aria-hidden={flipped || undefined} inert={flipped || notesOpen}>
                    <button
                      type="button"
                      className="library-sleeve-open"
                      aria-current={isSelected || undefined}
                      tabIndex={buffered || mirror ? -1 : undefined}
                      disabled={buffered}
                      aria-label={`Open ${project.title} project`}
                      onClick={(event) => openCard(project, offset, event)}
                    ><span className="sleeve-image-wrap"><img data-listen-artwork-project-id={project.id} src={project.artwork} alt="" draggable="false" /></span></button>
                    <div className="sleeve-meta">
                      <strong>{project.title}</strong>
                      <div className="library-sleeve-detail">
                        <small title={project.artist || undefined}>{project.artist?.trim() || `${project.count} ${project.count === 1 ? "track" : "tracks"}`}</small>
                      </div>
                      {isSelected && <div className="library-carousel-action-group" role="group" aria-label="Project actions" data-window-drag-ignore onPointerDown={stopActionGesture} onMouseDown={stopActionGesture} onClick={stopActionGesture}>
                        <button className="library-sleeve-track-toggle sleeve-secondary sleeve-notes-action" type="button" aria-label="Notes" aria-haspopup="dialog" aria-expanded={notesOpen} onClick={(event) => {
                          actionReturnRef.current = event.currentTarget;
                          onSurfaceChange("notes", selected.id);
                        }}><NotePencil size={14} aria-hidden="true" /><span>Notes</span></button>
                        <button className="library-sleeve-track-toggle sleeve-listen-action" type="button" aria-label={hasPlayableTracks ? "Listen" : "Listen unavailable. Add a local or Apple Music track first."} aria-haspopup="dialog" title={hasPlayableTracks ? "Listen" : "Add a local or Apple Music track to listen"} disabled={!hasPlayableTracks} onClick={(event) => {
                          const artworkElement = event.currentTarget.closest(".sleeve")?.querySelector(".library-sleeve-front .sleeve-image-wrap img");
                          onSurfaceChange("listen", selected.id, { trigger: event.currentTarget, artworkElement });
                        }}><Headphones size={14} aria-hidden="true" /><span>Listen</span></button>
                        <button className="library-sleeve-track-toggle sleeve-secondary sleeve-tracks-action" type="button" aria-expanded={previewOpen} aria-controls="library-track-preview" onClick={(event) => {
                          actionReturnRef.current = event.currentTarget;
                          onSurfaceChange("tracks", selected.id);
                        }}><ListBullets size={14} aria-hidden="true" /><span>Tracks</span></button>
                      </div>}
                    </div>
                  </div>
                  {isSelected && <div className="library-sleeve-face library-sleeve-back" aria-hidden={!flipped} inert={!flipped}>
                    {previewOpen && <>
                      <div className="sleeve-image-wrap">
                        <CarouselTrackPreview
                          id="library-track-preview"
                          project={selected}
                          tracks={tracks}
                          flipped={flipped}
                          onPlayTrack={onPlayTrack}
                          onAddTracks={onAddTracks}
                          playingTrackId={previewTrackId}
                          playbackState={playbackState}
                          progress={progress}
                        />
                      </div>
                      <div className="sleeve-meta">
                        <strong>{project.title}</strong>
                        <button
                          ref={previewCloseRef}
                          className="library-sleeve-track-toggle"
                          type="button"
                          aria-label="Return to cover"
                          aria-expanded={flipped}
                          aria-controls="library-track-preview"
                          onClick={closePreview}
                        ><ArrowCounterClockwise size={14} />Cover</button>
                      </div>
                    </>}
                  </div>}
                </div>
                {isSelected && notesOpen && <div ref={notesSheetRef} className="sleeve-notes-sheet" role="dialog" aria-labelledby="library-notes-title" data-window-drag-ignore inert={notesClosing}>
                  <CarouselNotesSurface
                    project={selected}
                    manager={noteManager}
                    nativeAvailable={nativeAvailable}
                    preferredTargetId={preferredNoteTargetId}
                    onFlushNotes={onFlushNotes}
                    onClose={closePreview}
                    editorRef={notesEditorRef}
                    retryRef={notesRetryRef}
                    closeRef={notesCloseRef}
                  />
                </div>}
              </div>
            );
          })}
        </div>
        {<button type="button" className="carousel-control carousel-control-right" onClick={() => step(1)} aria-label="Next project" disabled={notesOpen}><CaretRight size={22} /></button>}
      </div>
      <div className="carousel-caption library-carousel-actions">
        {!emptySelected && <button className="caption-open" type="button" aria-label={`Open ${selected.title} project`} onClick={() => onOpenProject(selected.id, trackMatches.get(selected.id)?.id ?? "")} disabled={notesOpen}>
          <span>{selected.description?.trim() || `${selected.count} ${selected.count === 1 ? "track" : "tracks"} · ${selected.duration}`}</span>
          <ArrowUpRight size={16} />
        </button>}
      </div>
    </section>
  );
}

function SleeveWall({ projects, selectedId, query, sortMode, trackMatches, onSortChange, onProjectSelect, onOpenProject, onCreateProject, onImport }) {
  return <section className="library-screen sleeve-wall-screen view-stack">
    <div className="library-heading-row sleeve-wall-heading"><div><span className="eyebrow">A gathered collection</span><h1>Library</h1></div><div className="sleeve-wall-actions"><label className="sort-control"><span>Sort</span><select value={sortMode} onChange={(event) => onSortChange(event.target.value)} aria-label="Sort projects"><option value="updated">Recently updated</option><option value="newest">Newest</option><option value="alphabetical">A–Z</option></select><CaretDown size={13} /></label><button className="button button-ghost" type="button" onClick={onCreateProject}><Plus size={14} />New project</button></div></div>
    <div className="sleeve-wall" aria-label="Project sleeve wall">{projects.map((project) => { const match = trackMatches.get(project.id); return <article className={`wall-sleeve ${project.id === selectedId ? "is-selected" : ""}`} key={project.id}><button className="wall-sleeve-open" type="button" onClick={() => { onProjectSelect(project.id); onOpenProject(project.id, match?.id ?? ""); }} aria-label={`Open ${project.title}`}><img src={project.artwork} alt="" /><span className="wall-sleeve-glint" aria-hidden="true" /></button><div className="wall-sleeve-meta"><strong title={project.title}>{project.title}</strong><span>{project.count} tracks <em>·</em> {project.duration}</span>{match && <small className="search-hit">Match: {match.title}</small>}</div></article>; })}<button className="wall-create-card" type="button" onClick={onCreateProject}><Plus size={22} /><strong>New project</strong><span>Keep the wall growing</span></button></div>
    <div className="sleeve-wall-footer"><span>{projects.length} projects</span><button className="rail-import" type="button" onClick={onImport}><Plus size={17} /><span>Import audio</span></button><span>{query ? `Results for “${query}”` : "Local library"}</span></div>
  </section>;
}

function CapsuleShelf({ capsules, loading, onOpen }) {
  return <section className="capsule-shelf glass" aria-label="Local capsules">
    <div className="capsule-shelf-heading"><div><h2>Capsules</h2></div><span>{capsules.length} {capsules.length === 1 ? "capsule" : "capsules"}</span></div>
    {loading ? <p className="capsule-shelf-empty" role="status">Loading local Capsules…</p> : capsules.length ? <div className="capsule-shelf-grid">{capsules.map((summary) => {
      const unavailable = summary.isExpired || summary.missingVersionCount > 0;
      const stateLabel = summary.isExpired ? "Expired" : summary.missingVersionCount ? `${summary.missingVersionCount} version${summary.missingVersionCount === 1 ? "" : "s"} unavailable` : summary.hasPassword ? "Password required" : "Local only";
      return <button className="capsule-shelf-card" key={summary.id} type="button" onClick={() => onOpen(summary)} disabled={unavailable}>
        <span className="capsule-shelf-card-top"><span className={`capsule-shelf-state ${unavailable ? "is-unavailable" : ""}`}>{summary.hasPassword && !unavailable && <LockKey size={12} />}{stateLabel}</span><span className="capsule-shelf-expiry">{summary.isExpired ? "Expired" : formatCapsuleExpiry(summary.expiresAt)}</span></span>
        <span className="capsule-shelf-card-copy"><strong>{summary.title}</strong><small>{summary.trackCount} selected {summary.trackCount === 1 ? "version" : "versions"} <span>·</span> {summary.includeNotes ? "Notes included" : "Listening only"}</small></span>
        {!unavailable && <ArrowUpRight className="capsule-shelf-open" size={14} />}
      </button>;
    })}</div> : <p className="capsule-shelf-empty">No Capsules yet. Create one from the project menu.</p>}
  </section>;
}

function ProjectArtwork({ title, artwork, nativeAvailable, onChange }) {
  return <div className="project-cover-column">
    <div className="project-sleeve-shell">
      <button className="project-sleeve-trigger" type="button" onClick={onChange} disabled={!nativeAvailable} aria-label={`Change artwork for ${title}`} title={nativeAvailable ? "Change project artwork" : "Open the native OPAL app to change artwork"}>
        <img className="project-sleeve" src={artwork} alt="" />
        <span className="project-sleeve-change"><ImageSquare size={15} />Change artwork</span>
      </button>
    </div>
  </div>;
}

function ProjectMomentsPanel({project,reviewPanel,onlyOpen,selectedMomentId,onClose,onReview,onAdd,onSelect,onJump,onUpdate,onDelete,onCompare,playingTrackId,isPlaying,onTogglePlayback}) {
  const [scope,setScope]=useState('current'),[showResolved,setShowResolved]=useState(false);
  const reviewing=!!reviewPanel,listRef=useRef(null);
  useEffect(()=>{if(listRef.current)listRef.current.scrollTop=0;},[scope,showResolved,reviewing]);
  useEffect(()=>{if(onlyOpen && !reviewing){setShowResolved(false);setScope('current');}},[onlyOpen,reviewing]);
  useEffect(()=>{if(scope!=='current' && !project.tracks.some(t=>t.id===scope))setScope('current');},[project,scope]);
  const tracks=project.tracks.filter(t=>t.source?.kind==='local');
  const sections=momentSections(project,scope,showResolved);
  const addTrack=tracks.find(t=>t.id===scope) || tracks.find(t=>t.isCurrent);
  return <DialogFrame titleId={reviewPanel?'a6-title':'moments-panel-title'} onClose={onClose} dismissOnBackdrop={false} className="moments-panel moments-simple">
    <button type="button" className="modal-close" onClick={onClose} aria-label="Close moments"><X size={18}/></button>
    {reviewPanel?<div className="moments-review-view">{reviewPanel}</div>:<>
      <header className="moments-panel-heading"><img src={project.artwork} alt=""/><div><span className="eyebrow">{project.title}</span><h2 id="moments-panel-title">Moments</h2></div></header>
      <div className="moments-panel-toolbar"><label><span className="sr-only">Moments for</span><select aria-label="Moments for" value={scope} onChange={e=>setScope(e.target.value)}><option value="current">All tracks</option>{groupTracks(project).map(g=><optgroup key={g.id} label={g.title}>{g.versions.filter(t=>t.source?.kind==='local').map(t=><option key={t.id} value={t.id}>{g.title} · {t.versionName || 'Original'}</option>)}</optgroup>)}</select></label><ReviewEntry compact project={project} onOpen={onReview} disabled={!addTrack}/><button className="button button-ghost moments-icon-button" disabled={!addTrack} onClick={()=>onAdd(addTrack)} aria-label="Add moment" title="Add moment"><Plus size={18}/></button><button type="button" className="button button-ghost moments-icon-button moments-resolved-toggle" aria-label={showResolved?'Hide resolved moments':'Show resolved moments'} title={showResolved?'Hide resolved moments':'Show resolved moments'} aria-pressed={showResolved} onClick={()=>setShowResolved(v=>!v)}><CheckCircle size={19} weight={showResolved?"fill":"regular"}/></button></div>
      <div ref={listRef} className="moments-panel-list">{sections.length?sections.map(({track,moments})=><section className="moments-track-section" key={track.id}><header><div><h3>{track.title}</h3><small>{track.versionName || 'Original'}</small></div></header><div className="moments-rows">{[...moments].sort((a,b)=>a.timeMs-b.timeMs).map(moment=><FocusedMomentRow key={moment.id} project={project} track={track} moment={moment} selected={selectedMomentId===moment.id} playing={isPlaying && playingTrackId===track.id && selectedMomentId===moment.id} onPlay={()=>{if(isPlaying && playingTrackId===track.id && selectedMomentId===moment.id)onTogglePlayback();else onJump(project,track,moment,true);}} onUpdate={changes=>onUpdate(project,moment,changes)} onDelete={()=>onDelete(project,moment)} onCompare={groupTracks(project).find(g=>g.versions.some(v=>v.id===track.id))?.versions.some(v=>v.id!==track.id && v.source?.kind==='local')?()=>{const other=groupTracks(project).find(g=>g.versions.some(v=>v.id===track.id)).versions.find(v=>v.id!==track.id && v.source?.kind==='local');onCompare(track,other,{startMs:moment.timeMs,momentId:moment.id,text:moment.text,state:moment.state});}:null}/>)}</div></section>):<div className="moments-panel-empty"><Waveform size={28}/><h3>{showResolved?'No moments yet':'All clear'}</h3><p>{showResolved?'Add a moment while listening.':'Your open moments will appear here.'}</p></div>}</div>
    </>}
  </DialogFrame>;
}

function MomentPopover({open,onChange,label,children}) {
  const buttonRef=useRef(null),menuRef=useRef(null),[position,setPosition]=useState({top:0,left:0});
  useOverlayLayer({active:open,elementRef:menuRef,onEscape:()=>onChange(false),trapFocus:true});
  useLayoutEffect(()=>{if(!open)return;const r=buttonRef.current.getBoundingClientRect(),height=menuRef.current?.offsetHeight || 200;setPosition({left:Math.max(12,Math.min(window.innerWidth-212,r.right-200)),top:Math.max(12,Math.min(window.innerHeight-height-12,r.bottom+8))});},[open]);
  useEffect(()=>{if(!open)return;const close=e=>{if(!menuRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target))onChange(false);};document.addEventListener('pointerdown',close,true);return()=>document.removeEventListener('pointerdown',close,true);},[open]);
  return <><button ref={buttonRef} className="moments-menu-trigger" type="button" aria-label={label} aria-expanded={open} onClick={()=>onChange(!open)}><DotsThree size={20}/></button>{open && createPortal(<div data-overlay-layer ref={menuRef} className="moments-popover" style={position} aria-label={label}>{children}</div>,document.body)}</>;
}

function FocusedMomentRow({track,moment,selected,playing,onPlay,onUpdate,onDelete,onCompare}) {
  const [menu,setMenu]=useState(false),[editing,setEditing]=useState(false),[text,setText]=useState(moment.text),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>setText(moment.text),[moment.text]);
  async function update(changes){if(busy)return;setBusy(true);setError('');try{const ok=await onUpdate(changes);if(ok===false)throw new Error('Couldn’t save this moment. Try again.');setEditing(false);setMenu(false);}catch(e){setError(String(e.message || e));}finally{setBusy(false);}}
  return <article className={`moments-row ${selected?'is-selected':''} ${moment.isResolved?'is-resolved':''}`}>
    <button className="moments-row-play" onClick={onPlay} aria-label={`${playing?'Pause':'Play'} moment at ${formatTime(moment.timeMs)}`}><span>{playing?<Pause size={14} weight="fill"/>:<Play size={14} weight="fill"/>}</span><time>{formatTime(moment.timeMs)}</time></button>
    <button className="moments-row-note" onClick={()=>{setEditing(v=>!v);setMenu(false);}} aria-expanded={editing}><strong>{moment.text || momentStateLabel(moment.state)}</strong><small className="moment-tone" data-state={moment.state}>{momentStateLabel(moment.state)}{moment.isResolved?' · Resolved':''}</small></button>
    <div className="moments-row-actions"><MomentPopover open={menu} onChange={setMenu} label={`Options for moment at ${formatTime(moment.timeMs)}`}><button disabled={busy} onClick={()=>{setEditing(true);setMenu(false);}}>Edit note</button><button disabled={busy} onClick={()=>update({isResolved:!moment.isResolved})}>{moment.isResolved?'Reopen':'Resolve'}</button>{onCompare && <button onClick={()=>{setMenu(false);onCompare();}}>Compare versions</button>}<div className="moments-decision-options" role="group" aria-label="Decision">{MOMENT_STATES.map(state=><button key={state} className="moment-tone" data-state={state} aria-pressed={moment.state===state} disabled={busy} onClick={()=>update({state})}><span aria-hidden="true"/>{momentStateLabel(state)}</button>)}</div></MomentPopover><button type="button" className="moments-row-remove" disabled={busy} aria-label={`Remove moment at ${formatTime(moment.timeMs)}`} title="Remove moment" onClick={()=>{setMenu(false);onDelete();}}><Trash size={15}/></button></div>
    {editing && <form className="moments-row-editor" onSubmit={e=>{e.preventDefault();void update({text});}}><textarea autoFocus rows={2} aria-label={`Note at ${formatTime(moment.timeMs)}`} value={text} maxLength={10000} onChange={e=>setText(e.target.value)}/><div><button className="button button-ghost" type="button" disabled={busy} onClick={()=>{setText(moment.text);setEditing(false);}}>Cancel</button><button className="button button-primary" disabled={busy || text===moment.text}>Save</button></div></form>}
    {error && <p className="moments-row-error" role="alert">{error}</p>}
  </article>;
}

function ProjectNotesPanel({ onlyOpen=false, project, projectId, noteContextId, noteLabel, notePicker, noteText, noteStatus, nativeAvailable, onNoteChange, onFlushNotes, momentTrack, selectedMomentId, onMomentSelect, onMomentJump, onMomentUpdate, onMomentDelete, onJumpUnresolved, onCompareMoment }) {
  const [expanded, setExpanded] = useState(false);
  const canExpand = noteText.length > 220 || noteText.split(/\r?\n/).length > 3;

  useEffect(() => setExpanded(false), [projectId, noteContextId]);

  async function closeExpandedNotes() {
    if (onFlushNotes && !(await onFlushNotes())) return;
    setExpanded(false);
  }

  return <>
    <aside className="notes-panel glass">
      <div className="notes-heading">
        <div><h2>Notes</h2>{notePicker}</div>
        <span className={`notes-state is-${noteStatus}`} aria-live="polite">{noteStatus === "saving" ? "Saving" : noteStatus === "error" ? "Couldn’t save" : <><Check size={12} />Saved</>}</span>
      </div>
      <textarea key={`${projectId}:${noteContextId}`} className="notes-preview-input" rows={4} aria-label={`${noteLabel} notes`} placeholder={noteContextId === "project" ? "A thought to keep with this project…" : "A thought to keep with this track…"} value={noteText} onChange={(event) => onNoteChange(event.target.value)} disabled={!nativeAvailable} />
      {canExpand && <button className="notes-expand-trigger" type="button" onClick={() => setExpanded(true)} aria-expanded={expanded}>
        Show more<CaretDown size={14} />
      </button>}
    </aside>
    {expanded && <DialogFrame titleId="project-notes-title" onClose={closeExpandedNotes} className="notes-expand-dialog">
      <button className="modal-close" type="button" onClick={closeExpandedNotes} aria-label="Close notes"><X size={18} /></button>
      <span className="eyebrow">{noteLabel}</span>
      <h2 id="project-notes-title">Notes</h2>
      <div className="notes-expanded-heading"><span>Autosaves as you write.</span><span className={`notes-state is-${noteStatus}`} aria-live="polite">{noteStatus === "saving" ? "Saving" : noteStatus === "error" ? "Couldn’t save" : <><Check size={12} />Saved</>}</span></div>
      <textarea className="notes-expanded-input" aria-label={`${noteLabel} notes`} value={noteText} onChange={(event) => onNoteChange(event.target.value)} disabled={!nativeAvailable} autoFocus />
      <button className="button button-primary modal-cta" type="button" onClick={closeExpandedNotes}>Done</button>
    </DialogFrame>}
  </>;
}

function ProjectView({ reviewOpenOnly, reviewPanel, returnLayout, project, sortPreference, onSortPreferenceChange: updateSort, onSortModeChange, capsules, capsulesLoading, onOpenCapsule, playingTrackId, isPlaying, focusedTrackId, selectedMomentId, section, onSectionChange, noteTargetId, noteText, noteStatus, nativeAvailable, onBack, onTrackInfo, onTrackSelect, onMomentSelect, onMomentJump, onMomentUpdate, onMomentDelete, onJumpUnresolved, onPlay, onTogglePlayback, onOpenReview, onCloseReview, onAddReviewMoment, onCompareMoment, onOpenSequence, onCreateCapsule, onExportPackage, onImportReview, onNoteChange, onNoteTargetChange, onFlushNotes, onImport, onAddVersion, onEditProject, onEditArtwork, onRemoveArtwork, onRemoveProject, onRenameTrack, onReorderGroups, onRemoveTrack, projects, onChangeSelectedTracks }) {
  const [momentsOpen,setMomentsOpen]=useState(false);
  useEffect(()=>{if(selectedMomentId && section==="notes")setMomentsOpen(true);},[selectedMomentId]);
  const baseGroups = useMemo(() => groupTracks(project), [project]);
  const { sortMode: trackSortMode, sortDirection } = sortPreference;
  const groups = useMemo(
    () => sortProjectGroups(baseGroups, trackSortMode, sortDirection),
    [baseGroups, trackSortMode, sortDirection],
  );

  const [editingTrack, setEditingTrack] = useState(null);
  const [editingGroupId, setEditingGroupId] = useState("");
  const [editingTitle, setEditingTitle] = useState("");
  const [selectedIds, setSelectedIds] = useState(new Set());
  const selectionAnchorRef = useRef(null);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [dropHint, setDropHint] = useState(null);
  const [selectionMessage, setSelectionMessage] = useState("");
  useEffect(() => {
    const valid = new Set(baseGroups.map(group => group.id));
    setSelectedIds(current => [...current].some(id => !valid.has(id)) ? new Set([...current].filter(id => valid.has(id))) : current);
  }, [baseGroups]);
  function selectRow(event, id) {
    if (!event.shiftKey && !event.metaKey && !event.ctrlKey) return false;
    event.preventDefault();
    setSelectedIds(current => selectTrackRange(groups.map(group => group.id), current, selectionAnchorRef.current, id, { range: event.shiftKey, toggle: event.metaKey || event.ctrlKey }));
    if (!event.shiftKey) selectionAnchorRef.current = id;
    setTrackMenuId("");
    return true;
  }
  async function runSelectionAction(ids, destination) {
    if (selectionBusy) return;
    setSelectionBusy(true);
    setTrackMenuId("");
    try { if (await onChangeSelectedTracks(project, ids, destination)) setSelectedIds(new Set()); }
    finally { setSelectionBusy(false); }
  }
  function selectionKeys(event) {
    if (section !== "tracks" || selectionBusy) return;
    if (event.target.closest("input, textarea, select, [data-popover]")) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      event.preventDefault(); setSelectedIds(new Set(groups.map(group => group.id)));
    } else if (event.key === "Escape") { dragRef.current = null; window.cancelAnimationFrame(dragScrollFrameRef.current); setDraggedGroupId(""); setDropHint(null); setSelectedIds(new Set()); setTrackMenuId(""); }
    else if (selectedIds.size && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault(); void runSelectionAction(groups.filter(group => selectedIds.has(group.id)).map(group => group.id), null);
    } else if (selectedIds.size && event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      const order = groups.map(group => group.id);
      const direction = event.key === "ArrowUp" ? -1 : 1;
      const edge = direction < 0 ? order.findIndex(id => selectedIds.has(id)) : order.findLastIndex(id => selectedIds.has(id));
      const target = order[edge + direction];
      if (target) void saveTrackOrder(insertTrackSelection(order, selectedIds, target, direction > 0));
    }
  }
  async function saveTrackOrder(ids) {
    if (selectionBusy) return;
    setSelectionBusy(true);
    setDragPreviewIds(ids);
    try {
      if ((await onReorderGroups(ids)) !== false) { updateSort({ sortMode: "manual" }); setSelectionMessage("Track order saved"); }
    } finally { setDragPreviewIds(null); setSelectionBusy(false); }
  }
  const [draggedGroupId, setDraggedGroupId] = useState("");
  const [dragPreviewIds, setDragPreviewIds] = useState(null);
  const dragRef = useRef(null);
  const dragScrollFrameRef = useRef(null);
  useEffect(() => () => { window.cancelAnimationFrame(dragScrollFrameRef.current); dragRef.current = null; }, []);
  function scrollDuringTrackDrag() {
    const drag = dragRef.current;
    if (!drag?.active) return;
    const delta = drag.y < 100 ? -10 : drag.y > window.innerHeight - 120 ? 10 : 0;
    if (delta) window.scrollBy(0, delta);
    dragScrollFrameRef.current = window.requestAnimationFrame(scrollDuringTrackDrag);
  }
  const suppressTrackClickRef = useRef(false);
  const [activeGroupId, setActiveGroupId] = useState(groups[0]?.id ?? "");
  const [trackMenuId, setTrackMenuId] = useState("");
  const closeTrackMenu = useCallback(() => setTrackMenuId(""), []);
  const [projectActionsOpen, setProjectActionsOpen] = useState(false);
  const [projectSortOpen, setProjectSortOpen] = useState(false);
  const projectActionsRef = useRef(null);
  const projectActionsTriggerRef = useRef(null);
  useOverlayLayer({
    active: projectActionsOpen,
    elementRef: projectActionsRef,
    initialFocus: false,
    trapFocus: true,
    onEscape: () => {
      setProjectActionsOpen(false);
      projectActionsTriggerRef.current?.focus({ preventScroll: true });
    },
  });

  useEffect(() => {
    if (!groups.some((group) => group.id === activeGroupId)) setActiveGroupId(groups[0]?.id ?? "");
  }, [groups, activeGroupId]);

  useEffect(() => {
    if (!focusedTrackId || section !== "tracks") return undefined;
    const timer = setTimeout(() => document.getElementById(`track-${focusedTrackId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 100);
    return () => clearTimeout(timer);
  }, [focusedTrackId, section]);

  useEffect(() => {
    if (!projectActionsOpen) return undefined;
    function handlePointerDown(event) {
      if (!projectActionsRef.current?.contains(event.target)) setProjectActionsOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [projectActionsOpen]);

  function startEditing(group) {
    setEditingTrack(group.current);
  }

  async function finishEditing(group) {
    const title = editingTitle.trim();
    setEditingGroupId("");
    if (title && title !== group.title) await onRenameTrack(group.current.id, title);
  }

  function sortGroups(mode) {
    onSortModeChange(mode);
    setProjectSortOpen(false);
  }

  function startTrackReorder(event, groupId) {
    if (event.button !== 0 || selectionBusy || editingGroupId || event.shiftKey || event.metaKey || event.ctrlKey) return;
    if (event.target.closest("input, textarea, .track-actions")) return;
    suppressTrackClickRef.current = false;
    event.stopPropagation();
    const ids = selectedIds.has(groupId) ? selectedIds : new Set([groupId]);
    dragRef.current = { groupId, ids, order: groups.map(group => group.id), pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, targetId: groupId, after: false };
  }
  function moveTrackReorder(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5) {
      drag.active = true;
      suppressTrackClickRef.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.y = event.clientY;
      dragScrollFrameRef.current = window.requestAnimationFrame(scrollDuringTrackDrag);
      setSelectedIds(new Set(drag.ids));
      setDraggedGroupId(drag.groupId);
    }
    if (!drag.active) return;
    event.preventDefault();
    drag.y = event.clientY;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-track-group]");
    if (target && !drag.ids.has(target.dataset.trackGroup)) {
      drag.targetId = target.dataset.trackGroup;
      drag.after = event.clientY > target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
      setDropHint(current => current?.id === drag.targetId && current.after === drag.after ? current : { id: drag.targetId, after: drag.after });
    } else { drag.targetId = drag.groupId; setDropHint(null); }
  }
  function finishTrackReorder(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    window.cancelAnimationFrame(dragScrollFrameRef.current);
    if (drag.active && event.type !== "pointercancel" && event.type !== "lostpointercapture") {
      const ids = insertTrackSelection(drag.order, drag.ids, drag.targetId, drag.after);
      if (ids.some((id, index) => id !== drag.order[index])) void saveTrackOrder(ids);
    }
    setDraggedGroupId(""); setDropHint(null);
  }

  const displayGroups = dragPreviewIds ? dragPreviewIds.map((id) => groups.find((group) => group.id === id)).filter(Boolean) : groups;

  const noteLabel = noteTargetId ? project.tracks.find((track) => track.id === noteTargetId)?.versionName ?? "Version" : "Project";
  const momentTrack = project.tracks.find((track) => track.id === noteTargetId) ?? project.tracks.find((track) => track.id === playingTrackId) ?? groups.find((group) => group.id === activeGroupId)?.current ?? groups[0]?.current ?? null;
  function runProjectAction(action) {
    setProjectActionsOpen(false);
    setProjectSortOpen(false);
    action();
  }
  return <section className="project-screen project-detail-screen view-stack" onKeyDown={selectionKeys}>
    {editingTrack && <MetadataEditor kind="track" context={project.title} title={editingTrack.title} artist={editingTrack.artist} onClose={() => setEditingTrack(null)} onSave={(title,artist) => onRenameTrack(editingTrack.id,title,artist)}/>}
    <div className="project-topline">
      <button className="back-action" type="button" onClick={onBack}><ArrowLeft size={16} />{returnLayout === "grid" ? "Grid" : "Carousel"}</button>
    </div>
    <div className="project-detail-layout">
      <div className="project-artwork-rail">
        <ProjectArtwork title={project.title} artwork={project.artwork} nativeAvailable={nativeAvailable} onChange={onEditArtwork} />
        {project.description && <p className="project-description project-description-inline">{project.description}</p>}
      </div>
      <div className="project-main-column">
        <header className="project-header">
          <div className="project-heading-copy">
            <h1>{project.title}</h1>
            <p className="project-summary-line">{project.artist?.trim() && <><span className="project-summary-artist">{project.artist.trim()}</span><span aria-hidden="true">·</span></>}<span>{groups.length} {groups.length === 1 ? "track" : "tracks"}</span><span aria-hidden="true">·</span><span>{project.duration}</span></p>
          </div>
          <div className="heading-actions">
            <button className="button button-primary project-play-button" type="button" onClick={onPlay} disabled={!groups.length}><Play size={16} weight="fill" />Play</button>
            <div className="project-action-menu-wrap" ref={projectActionsRef}>
              <button ref={projectActionsTriggerRef} className="button button-ghost project-more-trigger" type="button" onClick={() => { setProjectActionsOpen((open) => !open); setProjectSortOpen(false); }} aria-expanded={projectActionsOpen} aria-controls={projectActionsOpen ? `project-actions-${project.id}` : undefined} aria-label="More project actions"><DotsThree size={23} weight="bold" /></button>
              {projectActionsOpen && <div id={`project-actions-${project.id}`} className="project-actions-menu glass" role="group" aria-label="Project actions">
                {SEQUENCE_ROOM_ENABLED && <button type="button" disabled={!groups.length} onClick={() => runProjectAction(onOpenSequence)}><Queue size={16} />Sequence room</button>}
                {CAPSULES_ENABLED && <button type="button" disabled={!groups.length} onClick={() => runProjectAction(onCreateCapsule)}><ShareNetwork size={16} />Make capsule</button>}
                {IS_DEVELOPMENT_BUILD && <>
                <span className="project-actions-divider" />
                <button type="button" disabled={!nativeAvailable} title={nativeAvailable ? "Create a portable package for OPAL on iPhone" : "Project packages require the installed OPAL desktop app"} onClick={() => runProjectAction(onExportPackage)}><Export size={16} />Send to iPhone</button>
                <button type="button" disabled={!nativeAvailable} title={nativeAvailable ? "Import timestamped moments from OPAL on iPhone" : "Review imports require the installed OPAL desktop app"} onClick={() => runProjectAction(onImportReview)}><ArrowSquareOut size={16} />Import phone review</button>
                <span className="project-actions-divider" />
                </>}
                <button type="button" className={`project-sort-trigger${projectSortOpen ? " is-open" : ""}`} onClick={() => setProjectSortOpen((open) => !open)} aria-expanded={projectSortOpen}><ArrowsDownUp size={16} /><span>Sort</span>{projectSortOpen ? <CaretDown size={14} /> : <CaretRight size={14} />}</button>
                {projectSortOpen && <div className="project-sort-options" role="group" aria-label="Sort project tracks">
                  {[["manual", "Manual"], ["alphabetical", "Alphabetical"], ["fileCreated", "Date created"], ["fileModified", "Date modified"]].map(([mode, label]) => <button type="button" key={mode} aria-pressed={trackSortMode === mode} onClick={() => sortGroups(mode)}>{trackSortMode === mode ? <Check size={15} /> : <span className="project-sort-check-spacer" />}<span>{label}</span></button>)}
                  {trackSortMode !== "manual" && <div className="project-sort-direction" role="group" aria-label="Sort direction">
                    {[["asc", trackSortMode === "alphabetical" ? "A–Z" : "Oldest first"], ["desc", trackSortMode === "alphabetical" ? "Z–A" : "Newest first"]].map(([direction, label]) => <button type="button" key={direction} aria-pressed={sortDirection === direction} onClick={() => { updateSort({ sortDirection: direction }); setProjectSortOpen(false); }}>{sortDirection === direction ? <Check size={15} /> : <span className="project-sort-check-spacer" />}<span>{label}</span></button>)}
                  </div>}
                </div>}
                <span className="project-actions-divider" />
                <button type="button" onClick={() => runProjectAction(onEditProject)}><NotePencil size={16} />Edit details</button>
                <button type="button" onClick={() => runProjectAction(onEditArtwork)}><ImageSquare size={16} />Change artwork</button>
                {project.artworkRef && <button type="button" onClick={() => runProjectAction(onRemoveArtwork)}><Trash size={16} />Remove artwork</button>}
                <span className="project-actions-divider" />
                <button className="is-danger" type="button" onClick={() => runProjectAction(onRemoveProject)}><Trash size={16} />Delete project</button>
              </div>}
            </div>
          </div>
        </header>
        <div className="project-section-nav" role="group" aria-label="Project sections">
          <button type="button" aria-pressed={section === "tracks"} onClick={() => onSectionChange("tracks")}><ListBullets size={16} />Tracks</button>
          <button type="button" aria-pressed={section === "notes"} onClick={() => onSectionChange("notes")}><NotePencil size={16} />Notes &amp; Moments</button>
          {CAPSULES_ENABLED && <button type="button" aria-pressed={section === "capsules"} onClick={() => onSectionChange("capsules")}><ShareNetwork size={16} />Capsules</button>}
        </div>
        {section === "tracks" && <section className="project-detail-pane tracklist-panel" aria-label="Project tracks">
          <button className="project-add-tracks" type="button" onClick={onImport}><Plus size={17} />Add tracks</button>
          <span className="track-selection-announcement" role="status">{selectionBusy ? "Saving track changes" : draggedGroupId ? "Moving selected tracks. Release at the insertion line." : selectionMessage}</span>
          {groups.length === 0 && <p className="project-track-empty">Add a track to start your project.</p>}
          <div className="track-list">{displayGroups.map((group, index) => {
            const current = group.current;
            const isAppleMusic = isAppleMusicTrack(current);
            const isSpotify = isSpotifyLinkTrack(current);
            const isFocused = group.versions.some((version) => version.id === focusedTrackId);
            const isCurrent = group.versions.some((version) => version.id === playingTrackId);
            const menuOpen = trackMenuId === group.id;
            function playTrack(event) {
              if (selectRow(event, group.id) || selectionBusy) return;
              setSelectedIds(new Set());
              selectionAnchorRef.current = group.id;
              if (suppressTrackClickRef.current) return;
              setActiveGroupId(group.id);
              onTrackSelect(current);
            }
            return <div className={`project-track-group ${dropHint?.id === group.id ? dropHint.after ? "drop-after" : "drop-before" : ""}`} data-track-group={group.id} key={group.id}>
              <div
                className={`track-row ${isCurrent ? "is-current" : ""} ${isFocused ? "is-search-match" : ""} ${draggedGroupId && selectedIds.has(group.id) ? "is-dragging" : ""} ${selectedIds.has(group.id) ? "is-selected" : ""}`}
                id={`track-${isFocused ? focusedTrackId : group.id}`}
                onMouseDown={event => event.stopPropagation()}
                onPointerDown={event => startTrackReorder(event, group.id)}
                onPointerMove={moveTrackReorder}
                onPointerUp={finishTrackReorder}
                onPointerCancel={finishTrackReorder}
                onLostPointerCapture={finishTrackReorder}
                onClickCapture={event => { if (suppressTrackClickRef.current) { event.preventDefault(); event.stopPropagation(); suppressTrackClickRef.current = false; } }}
                onContextMenu={(event) => { event.preventDefault(); if (!selectedIds.has(group.id)) setSelectedIds(new Set([group.id])); setTrackMenuId(group.id); }}
              >


                {editingGroupId === group.id ? <div className="track-main">
                  <span className="track-number">{index + 1}</span>
                  <input className="track-title-editor" aria-label="Track name" autoFocus value={editingTitle} onChange={(event) => setEditingTitle(event.target.value)} onBlur={() => finishEditing(group)} onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") { setEditingGroupId(""); setEditingTitle(group.title); }
                  }} />
                </div> : <button type="button" className={`track-main${isSpotify ? " track-main-external" : ""}`} onClick={playTrack} aria-label={`${selectedIds.has(group.id) ? "Selected. " : ""}${isSpotify ? "Open in Spotify" : "Play"} ${group.title}`} aria-current={isCurrent ? "true" : undefined}>
                  <span className="track-number" aria-hidden="true">
                    {selectedIds.has(group.id)
                      ? <span className="track-selection-mark"><Check size={12} weight="bold" /></span>
                      : isCurrent && isPlaying ? <TrackPlaybackIndicator />
                      : isSpotify ? <ArrowSquareOut size={13} /> : <><span className="track-number-label">{index + 1}</span><Play size={13} weight="fill" /></>}
                  </span>
                  <span className="track-name"><strong>{group.title}</strong><small>{isAppleMusic ? <>Apple Music · {current.artist || project.artist || current.source.artistName}</> : isSpotify ? "Open in Spotify" : [current?.artist || project.artist, current?.versionName || "Original"].filter(Boolean).join(" · ")}</small></span>
                </button>}
                <span className="track-duration">{current?.duration ?? "0:00"}</span>
                <div className="track-actions" onPointerDown={(event) => event.stopPropagation()}>
                  {group.versions.length > 1 && <button type="button" className="track-action project-versions-trigger" aria-label={`${group.versions.length} versions of ${group.title}. Open track workspace`} aria-haspopup="dialog" title={`${group.versions.length} versions · Track workspace`} onClick={() => { setTrackMenuId(""); onTrackInfo(current); }}><span>{group.versions.length}</span></button>}
                  <span className="track-menu-wrap">
                    <button type="button" className={`track-action track-menu-trigger ${menuOpen ? "is-active" : ""}`} onClick={() => setTrackMenuId(menuOpen ? "" : group.id)} aria-label={`Open actions for ${group.title}`} aria-expanded={menuOpen}><DotsThree size={20} weight="bold" /></button>
                    {menuOpen && <TrackMenu group={group}
                      selectionIds={selectedIds.has(group.id) && selectedIds.size ? groups.filter(item => selectedIds.has(item.id)).map(item => item.id) : [group.id]}
                      projects={projects.filter(item => item.id !== project.id)}
                      onSelectionAction={runSelectionAction}
                      onSelectionReorder={(ids, edge) => { setTrackMenuId(""); const order = groups.map(item => item.id); const chosen = new Set(ids); void saveTrackOrder(edge === "top" ? [...order.filter(id => chosen.has(id)), ...order.filter(id => !chosen.has(id))] : [...order.filter(id => !chosen.has(id)), ...order.filter(id => chosen.has(id))]); }}
                      onRename={() => { setTrackMenuId(""); startEditing(group); }}
                      onAddVersion={!isAppleMusicTrack(current) && !isSpotifyLinkTrack(current) ? () => { setTrackMenuId(""); onAddVersion(group); } : undefined}
                      onNotes={() => { setTrackMenuId(""); onNoteTargetChange(current.id); }}
                      onInfo={() => { setTrackMenuId(""); onTrackInfo(current); }}
                      onRemove={() => { setTrackMenuId(""); onRemoveTrack(group); }}
                      onClose={closeTrackMenu}
                    />}
                  </span>
                </div>
              </div>
            </div>;
          })}</div>
        </section>}
        {section === "notes" && <section className="project-detail-pane" aria-label="Project notes and moments">
          <ReviewEntry moments project={project} onOpen={()=>setMomentsOpen(true)} disabled={!nativeAvailable}/>
          {momentsOpen && <ProjectMomentsPanel playingTrackId={playingTrackId} isPlaying={isPlaying} onTogglePlayback={onTogglePlayback} project={project} reviewPanel={reviewPanel} onlyOpen={reviewOpenOnly} selectedMomentId={selectedMomentId} onClose={()=>{setMomentsOpen(false);onCloseReview?.();}} onReview={onOpenReview} onAdd={onAddReviewMoment} onSelect={(track,moment)=>onMomentSelect(project,track,moment)} onJump={onMomentJump} onUpdate={onMomentUpdate} onDelete={onMomentDelete} onJumpUnresolved={onJumpUnresolved} onCompare={onCompareMoment}/>}
          <div><ProjectNotesPanel
            notePicker={<label className="project-note-picker">
              <select aria-label="Notes for" value={noteTargetId ?? ""} onChange={(event) => onNoteTargetChange(event.target.value || null)}>
                <option value="">Project</option>
                {groups.map((group) => <optgroup key={group.id} label={group.title}>
                  {group.versions.map((version) => <option key={version.id} value={version.id}>{group.title} · {version.versionName}</option>)}
                </optgroup>)}
              </select>
            </label>}
            project={project}
            projectId={project.id}
            noteContextId={noteTargetId ?? "project"}
            noteLabel={noteLabel}
            noteText={noteText}
            noteStatus={noteStatus}
            nativeAvailable={nativeAvailable}
            onNoteChange={onNoteChange}
            onFlushNotes={onFlushNotes}
            momentTrack={momentTrack}
            selectedMomentId={selectedMomentId}
            onMomentSelect={(moment) => onMomentSelect(project, momentTrack, moment)}
            onMomentJump={onMomentJump}
            onMomentUpdate={onMomentUpdate}
            onMomentDelete={onMomentDelete}
            onCompareMoment={onCompareMoment}
            onJumpUnresolved={(direction) => onJumpUnresolved(project, momentTrack, direction)}
          /></div>
        </section>}
        {CAPSULES_ENABLED && section === "capsules" && <section className="project-detail-pane" aria-label="Project capsules">
          <button className="project-add-tracks" type="button" onClick={onCreateCapsule} disabled={!groups.length}><Plus size={17} />Make capsule</button>
          <CapsuleShelf capsules={capsules} loading={capsulesLoading} onOpen={onOpenCapsule} />
        </section>}
      </div>
    </div>
  </section>;
}

function SequenceRoom({ project, playingTrackId, playbackState, elapsedMs, durationMs, onBack, onPlayTrack, onAuditionTransition, onReorderGroups, onUpdateTransition, onPlay, onPrevious, onNext, onProgressChange, onCreateCapsule }) {
  const groups = useMemo(() => groupTracks(project), [project]);
  const tracks = groups.map((group) => group.current).filter(Boolean);
  const [draggedGroupId, setDraggedGroupId] = useState("");
  const current = tracks.find((track) => track.id === playingTrackId) ?? tracks[0] ?? null;
  const progress = durationMs > 0 ? Math.min(100, (elapsedMs / durationMs) * 100) : 0;
  const status = playbackState === "transition" ? "Between tracks" : playbackState === "transition-paused" ? "Paused" : playbackState === "playing" ? "Playing" : playbackState === "loading" ? "Loading" : playbackState === "error" ? "Unavailable" : "Ready";

  function moveGroup(targetId) {
    if (!draggedGroupId || draggedGroupId === targetId) return;
    const ids = groups.map((group) => group.id).filter((id) => id !== draggedGroupId);
    const targetIndex = ids.indexOf(targetId);
    ids.splice(targetIndex, 0, draggedGroupId);
    setDraggedGroupId("");
    onReorderGroups(ids);
  }

  if (!current) return <section className="sequence-room sequence-room-empty"><button className="back-action" type="button" onClick={onBack}><ArrowLeft size={16} />Project</button><div><span className="eyebrow">Sequence</span><h1>No tracks yet</h1><p>Add tracks to build a listening order.</p></div></section>;

  return <section className="sequence-room view-stack">
    <div className="sequence-room-topline"><button className="back-action" type="button" onClick={onBack}><ArrowLeft size={16} />Project</button><div className="sequence-room-title"><span className="eyebrow">Sequence</span><h1>{project.title}</h1></div>{CAPSULES_ENABLED && <div className="sequence-room-actions"><button className="button button-capsule" type="button" onClick={onCreateCapsule}><ShareNetwork size={14} />Make capsule</button></div>}</div>
    <div className="sequence-hero">
      <div className="sequence-artwork-wrap"><img src={project.artwork} alt={`${project.title} artwork`} /></div>
      <div className="sequence-hero-copy"><span className="eyebrow">{status}</span><h2>{current.title}</h2><p>{current.versionName} <span>·</span> {current.duration}</p><div className="sequence-transport"><button type="button" onClick={onPrevious} aria-label="Previous track"><SkipBack size={17} weight="fill" /></button><button className="sequence-play" type="button" onClick={onPlay} aria-label={playbackState === "playing" ? "Pause sequence" : "Play sequence"}>{playbackState === "playing" ? <Pause size={19} weight="fill" /> : <Play size={19} weight="fill" />}</button><button type="button" onClick={onNext} aria-label="Next track"><SkipForward size={17} weight="fill" /></button></div><div className="sequence-progress"><div><span>{formatTime(elapsedMs)}</span><span>{formatTime(durationMs)}</span></div><input aria-label="Sequence playback position" type="range" min="0" max="100" value={progress} onChange={onProgressChange} disabled={!durationMs || !onProgressChange} /></div></div>
    </div>
    <div className="sequence-arc"><div className="sequence-section-heading"><h2>Tracks</h2><span>{tracks.length} {tracks.length === 1 ? "track" : "tracks"}</span></div><div className="sequence-track-list">{tracks.map((track, index) => { const groupId = trackGroupId(track); const following = tracks[index + 1] ?? null; return <React.Fragment key={track.id}><div className={`sequence-track ${track.id === current.id ? "is-current" : ""} ${draggedGroupId === groupId ? "is-dragging" : ""}`} draggable onDragStart={() => setDraggedGroupId(groupId)} onDragEnd={() => setDraggedGroupId("")} onDragOver={(event) => event.preventDefault()} onDrop={() => moveGroup(groupId)}><span className="sequence-track-number">{String(index + 1).padStart(2, "0")}</span><span className="sequence-drag-handle" aria-hidden="true"><DotsSixVertical size={14} /></span><button type="button" className="sequence-track-button" onClick={() => onPlayTrack(project, track, index)}><strong>{track.title}</strong><small>{track.versionName} · {track.duration}</small></button></div>{following && <SequenceTransition project={project} fromTrack={track} toTrack={following} transition={sequenceTransition(project, track, following)} onUpdateTransition={onUpdateTransition} onAuditionTransition={onAuditionTransition} />}</React.Fragment>; })}</div></div>
  </section>;
}

function SequenceTransition({ project, fromTrack, toTrack, transition, onUpdateTransition, onAuditionTransition }) {
  const [gapMs, setGapMs] = useState(transition?.gapMs ?? 0);
  const [note, setNote] = useState(transition?.note ?? "");
  useEffect(() => {
    setGapMs(transition?.gapMs ?? 0);
    setNote(transition?.note ?? "");
  }, [transition?.gapMs, transition?.note, fromTrack.id, toTrack.id]);

  function save() {
    if (gapMs === (transition?.gapMs ?? 0) && note === (transition?.note ?? "")) return;
    void onUpdateTransition(project, trackGroupId(fromTrack), trackGroupId(toTrack), gapMs, note);
  }

  return <div className="sequence-transition"><div className="sequence-transition-line"><span className="sequence-transition-rule" /><span className="eyebrow">Transition</span><span className="sequence-transition-gap">{formatGap(gapMs)} gap</span><button type="button" onClick={() => onAuditionTransition(project, fromTrack, toTrack)}><Waveform size={13} />Audition</button><span className="sequence-transition-rule" /></div><div className="sequence-gap-control"><span>Silence</span><input aria-label={`Gap between ${fromTrack.title} and ${toTrack.title}`} type="range" min="0" max="30000" step="500" value={gapMs} onChange={(event) => setGapMs(Number(event.target.value))} onPointerUp={save} /><span>{formatGap(gapMs)}</span></div><input className="sequence-transition-note" aria-label={`Note between ${fromTrack.title} and ${toTrack.title}`} placeholder="Add a note for this transition" value={note} onChange={(event) => setNote(event.target.value)} onBlur={save} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} /></div>;
}

function formatCapsuleExpiry(expiresAt) {
  if (!expiresAt) return "No expiry";
  return `Expires ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(expiresAt))}`;
}

function CapsuleUnlockPrompt({ summary, error, onClose, onSubmit }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (!password.trim() || busy) return;
    setBusy(true);
    try { await onSubmit(password); } finally { setBusy(false); }
  }
  return <DialogFrame titleId="capsule-unlock-title" onClose={onClose} className="capsule-unlock-dialog">
    <button className="modal-close" type="button" onClick={onClose} aria-label="Close password prompt"><X size={18} /></button>
    <span className="eyebrow">Local Capsule</span>
    <h2 id="capsule-unlock-title">Unlock this listen</h2>
    <p>{summary.title}</p>
    <form onSubmit={submit}>
      <div className="capsule-password-field"><LockKey size={15} /><input autoFocus type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Capsule password" aria-label="Capsule password" /></div>
      {error && <span className="capsule-unlock-error" role="alert">{error}</span>}
      <span className="modal-note">The password is an opening check for this local Capsule. Audio and notes are not encrypted by it.</span>
      <button className="button button-primary modal-cta" type="submit" disabled={!password.trim() || busy}>{busy ? "Opening…" : "Open Capsule"}</button>
    </form>
  </DialogFrame>;
}

function CreateCapsulePrompt({ project, onClose, onCreate }) {
  const groups = useMemo(() => groupTracks(project), [project]);
  const exportableGroups = useMemo(() => groups.filter((group) => group.current?.source?.kind !== "appleMusic" && group.current?.source?.kind !== "spotifyLink"), [groups]);
  const omittedGroups = useMemo(() => groups.filter((group) => group.current?.source?.kind === "appleMusic" || group.current?.source?.kind === "spotifyLink"), [groups]);
  const [selectedVersions, setSelectedVersions] = useState(() => Object.fromEntries(exportableGroups.map((group) => [group.id, group.current?.id ?? ""])));
  const [includeNotes, setIncludeNotes] = useState(false);
  const [password, setPassword] = useState("");
  const [expiry, setExpiry] = useState("never");
  const [title, setTitle] = useState(`${project.title} · listening capsule`);
  const [message, setMessage] = useState("");

  function toggleGroup(group) {
    setSelectedVersions((current) => ({ ...current, [group.id]: current[group.id] ? "" : group.current?.id ?? group.versions[0]?.id ?? "" }));
  }

  function submit(event) {
    event.preventDefault();
    const trackIds = exportableGroups.map((group) => selectedVersions[group.id]).filter(Boolean);
    const expiryMs = expiry === "day" ? 24 * 60 * 60 * 1000 : expiry === "week" ? 7 * 24 * 60 * 60 * 1000 : expiry === "month" ? 30 * 24 * 60 * 60 * 1000 : 0;
    onCreate({ trackIds, includeNotes, password, expiresAt: expiryMs ? Date.now() + expiryMs : null, title, message });
  }

  const selectedCount = Object.values(selectedVersions).filter(Boolean).length;
  return (
    <DialogFrame titleId="capsule-create-title" onClose={onClose} className="capsule-create-dialog">
      <header className="capsule-compose-header">
              <img src={project.artwork} alt="" />
        <div>
          <span>{project.title}</span>
          <h2 id="capsule-create-title">New listening capsule</h2>
        </div>
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close capsule builder"><X size={17} /></button>
      </header>
      <form onSubmit={submit}>
        <div className="capsule-compose-body">
          <section className="capsule-selection" aria-label="Track selection">
            <div className="capsule-selection-heading">
              <h3>Tracks</h3><span>{selectedCount} of {exportableGroups.length} included</span>
            </div>
            {omittedGroups.length > 0 && <div className="capsule-provider-omission" role="note">
              <strong>Provider tracks are left out of this Capsule</strong>
              <span>{omittedGroups.map((group) => `${group.title} · ${group.current?.source?.kind === "appleMusic" ? "Apple Music" : "Spotify"}`).join("; ")}</span>
            </div>}
            {!exportableGroups.length && <p className="capsule-no-local-tracks">Add a local audio track before creating a Capsule.</p>}
            <div className="capsule-selection-list">
              {groups.map((group) => {
                const sourceKind = group.current?.source?.kind;
                if (sourceKind === "appleMusic" || sourceKind === "spotifyLink") {
                  return <div className="capsule-selection-row is-omitted" key={group.id}>
                    <div className="capsule-omitted-track"><strong>{group.title}</strong><small>{sourceKind === "appleMusic" ? "Apple Music" : "Spotify"} · Not included</small></div>
                    <span className="capsule-omitted-status">Omitted</span>
                  </div>;
                }
                const selected = Boolean(selectedVersions[group.id]);
                return (
                  <div className="capsule-selection-row" key={group.id}>
                    <label title={group.title}>
                      <input type="checkbox" checked={selected} onChange={() => toggleGroup(group)} />
                      <strong>{group.title}</strong>
                    </label>
                    <select aria-label={`Version for ${group.title}`} value={selectedVersions[group.id] ?? ""} onChange={(event) => setSelectedVersions((current) => ({ ...current, [group.id]: event.target.value }))} disabled={!selected}>
                      {!selected && <option value="">Excluded</option>}
                      {group.versions.map((version) => <option key={version.id} value={version.id}>{version.versionName}{version.isCurrent ? " · current" : ""}</option>)}
                    </select>
                  </div>
                );
              })}
            </div>
          </section>
          <section className="capsule-compose-details" aria-label="Capsule details">
            <h3>Details</h3>
            <div className="modal-field"><label htmlFor="capsule-title">Title</label><input id="capsule-title" value={title} onChange={(event) => setTitle(event.target.value)} required /></div>
            <div className="modal-field"><label htmlFor="capsule-message">Message <span>Optional</span></label><textarea id="capsule-message" rows={2} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Add a message" /></div>
            <div className="capsule-form-grid">
              <div className="modal-field"><label htmlFor="capsule-expiry">Expires</label><select id="capsule-expiry" value={expiry} onChange={(event) => setExpiry(event.target.value)}><option value="never">Never</option><option value="day">24 hours</option><option value="week">7 days</option><option value="month">30 days</option></select></div>
              <div className="modal-field"><label htmlFor="capsule-password">Password <span>Optional</span></label><input id="capsule-password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /></div>
            </div>
            <label className="capsule-notes-toggle"><input type="checkbox" checked={includeNotes} onChange={(event) => setIncludeNotes(event.target.checked)} /> Include project and track notes</label>
          </section>
        </div>
        <footer className="capsule-compose-footer">
          <p><LockKey size={14} aria-hidden="true" /><span>Stored on this device. A password limits access in OPAL; audio and notes stay unencrypted.</span></p>
          <button className="button button-primary" type="submit" disabled={!selectedCount}>Create capsule <ArrowUpRight size={15} /></button>
        </footer>
      </form>
    </DialogFrame>
  );
}

function CapsuleView({ capsule, project, playingTrackId, playbackState, elapsedMs, durationMs, onBack, onPlayTrack, onPlay, onPrevious, onNext, onProgressChange, onCopyReference, onOpenResponse }) {
  const currentIndex = Math.max(0, capsule.tracks.findIndex((track) => track.id === playingTrackId));
  const current = capsule.tracks[currentIndex] ?? capsule.tracks[0];
  const next = capsule.tracks[currentIndex + 1] ?? null;
  const progress = durationMs > 0 ? Math.max(0, Math.min(100, (elapsedMs / durationMs) * 100)) : 0;
  const status = playbackState === "playing" ? "Listening now" : playbackState === "transition" ? "Between songs" : playbackState === "transition-paused" ? "Paused between songs" : "Ready to listen";
  const trackTitle = new Map(capsule.tracks.map((track) => [track.id, track.title]));
  if (!current) return <section className="capsule-room view-stack"><button className="back-action" type="button" onClick={onBack}><ArrowLeft size={16} />Project</button><div className="capsule-empty-state"><span className="eyebrow">Local Capsule</span><h1>No selected versions are available</h1><p>One or more versions in this Capsule may have been removed from the project.</p></div></section>;
  return <section className="capsule-room view-stack">
    <div className="capsule-room-topline">
      <button className="back-action" type="button" onClick={onBack}><ArrowLeft size={16} />Project</button>
      <div className="capsule-room-title"><span className="eyebrow">Listening capsule</span><h1>{capsule.title}</h1></div>
      <div className="capsule-room-actions"><span className="capsule-protection">{capsule.hasPassword ? <><LockKey size={13} />Password protected</> : <><ShieldCheck size={13} />Local only</>}</span><button className="button button-capsule" type="button" onClick={onCopyReference}><Copy size={14} />Copy local reference</button></div>
    </div>
    <div className="capsule-local-disclosure" role="note"><Info size={15} /><span><strong>Stored in this OPAL library.</strong> Passwords are an opening check only; audio and notes are not encrypted, and this reference does not share anything remotely.</span></div>
    <div className="capsule-hero">
      <div className="capsule-artwork-wrap"><img src={capsule.artwork} alt={`${capsule.projectTitle} artwork`} /><span>{formatCapsuleExpiry(capsule.expiresAt)}</span></div>
      <div className="capsule-hero-copy"><span className="eyebrow">{status}</span><h2>{capsule.projectTitle}</h2><p>{capsule.message || capsule.projectDescription || "A focused listen through the project."}</p><div className="capsule-hero-meta"><span>{capsule.tracks.length} selected versions</span><span>{capsule.includeNotes ? "Notes included" : "Listening only"}</span></div><div className="capsule-transport"><button type="button" onClick={onPrevious} aria-label="Previous capsule track"><SkipBack size={17} weight="fill" /></button><button className="capsule-play" type="button" onClick={onPlay} aria-label={playbackState === "playing" ? "Pause capsule" : "Play capsule"}>{playbackState === "playing" ? <Pause size={19} weight="fill" /> : <Play size={19} weight="fill" />}</button><button type="button" onClick={onNext} aria-label="Next capsule track"><SkipForward size={17} weight="fill" /></button></div><div className="capsule-progress"><div><span>{formatTime(elapsedMs)}</span><span>{formatTime(durationMs)}</span></div><input aria-label="Capsule playback position" type="range" min="0" max="100" value={progress} onChange={onProgressChange} disabled={!durationMs || !onProgressChange} /></div><button className="capsule-response-cta" type="button" onClick={onOpenResponse}><PaperPlaneTilt size={14} />Respond to this moment</button></div>
      <div className="capsule-next-card"><span className="eyebrow">Next in the presentation</span>{next ? <button type="button" onClick={() => onPlayTrack(capsule, next, currentIndex + 1)}><strong>{next.title}</strong><small>{next.versionName} · {next.duration}</small><span>Play next <ArrowUpRight size={13} /></span></button> : <div className="sequence-finale"><strong>End of capsule</strong><small>The listen resolves here.</small></div>}</div>
    </div>
    <div className="capsule-room-grid">
      <div className="capsule-sequence"><div className="capsule-section-heading"><div><span className="eyebrow">Intended order</span><h2>{capsule.title}</h2></div><span>{currentIndex + 1} / {capsule.tracks.length}</span></div><div className="capsule-track-list">{capsule.tracks.map((track, index) => <button type="button" className={`capsule-track ${track.id === current.id ? "is-current" : ""}`} key={track.id} onClick={() => onPlayTrack(capsule, track, index)}><span className="capsule-track-number">{String(index + 1).padStart(2, "0")}</span><span><strong>{track.title}</strong><small>{track.versionName} · {track.duration}</small></span>{track.id === current.id && <span className="capsule-now">Now</span>}<Play size={13} weight="fill" /></button>)}</div></div>
      <aside className="capsule-notes"><span className="eyebrow">{capsule.includeNotes ? "Artist notes" : "A quiet listen"}</span><h2>{capsule.includeNotes ? "Hear the thinking around it." : "The sequence stays in focus."}</h2>{capsule.includeNotes ? <div className="capsule-note-list">{capsule.projectNote?.text && <p>{capsule.projectNote.text}</p>}{capsule.tracks.filter((track) => track.note?.text).map((track) => <div key={track.id}><small>{track.title} · {track.versionName}</small><p>{track.note.text}</p></div>)}{capsule.transitions.filter((transition) => transition.note).map((transition) => <div key={transition.id}><small>Between songs</small><p>{transition.note}</p></div>)}{!capsule.projectNote?.text && !capsule.tracks.some((track) => track.note?.text) && !capsule.transitions.some((transition) => transition.note) && <p className="capsule-muted-copy">No notes were added to this presentation.</p>}</div> : <p>Only the selected versions and their intended order are included in this local presentation.</p>}<div className="capsule-arc-summary"><span>Project arc</span><strong>{capsule.projectTitle}</strong><small>{formatCapsuleExpiry(capsule.expiresAt)}</small></div></aside>
    </div>
    <section className="capsule-responses"><div className="capsule-section-heading"><div><span className="eyebrow">Decision trail</span><h2>Responses</h2></div><span>{capsule.responses.length ? `${capsule.responses.length} returned` : "Nothing returned yet"}</span></div>{capsule.responses.length ? <div className="capsule-response-list">{capsule.responses.map((response) => <article key={response.id}><span className={`capsule-response-state state-${response.state}`}>{momentStateLabel(response.state)}</span><div><strong>{trackTitle.get(response.trackId) ?? "Track"} · {formatTime(response.timeMs)}</strong><p>{response.text}</p></div><small>Returned to OPAL</small></article>)}</div> : <div className="capsule-response-empty"><Broadcast size={17} /><span>Responses stay in this local library and appear on the matching version.</span></div>}</section>
  </section>;
}

function CapsuleResponsePrompt({ capsule, currentTrack, timeMs, onClose, onSend }) {
  const [trackId, setTrackId] = useState(currentTrack?.id ?? capsule.tracks[0]?.id ?? "");
  const [responseTime, setResponseTime] = useState(timeMs || 0);
  const [state, setState] = useState("question");
  const [text, setText] = useState("");
  const track = capsule.tracks.find((item) => item.id === trackId) ?? capsule.tracks[0];
  useEffect(() => {
    setTrackId(currentTrack?.id ?? capsule.tracks[0]?.id ?? "");
    setResponseTime(timeMs || 0);
  }, [currentTrack?.id, timeMs, capsule.id]);
  return <DialogFrame titleId="capsule-response-title" onClose={onClose} className="capsule-response-dialog"><button className="modal-close" type="button" onClick={onClose} aria-label="Close capsule response"><X size={18} /></button><span className="eyebrow">Return a moment</span><h2 id="capsule-response-title">Leave a response</h2><p>This will come back to the artist as an unresolved OPAL moment.</p><form onSubmit={(event) => { event.preventDefault(); onSend(capsule, track, responseTime, state, text); }}><div className="capsule-form-grid"><div className="modal-field"><label htmlFor="capsule-response-track">Track</label><select id="capsule-response-track" value={trackId} onChange={(event) => setTrackId(event.target.value)}>{capsule.tracks.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.versionName}</option>)}</select></div><div className="modal-field"><label htmlFor="capsule-response-state">Decision</label><select id="capsule-response-state" value={state} onChange={(event) => setState(event.target.value)}>{MOMENT_STATES.map((item) => <option key={item} value={item}>{MOMENT_STATE_LABELS[item]}</option>)}</select></div></div><div className="modal-field"><label htmlFor="capsule-response-time">Moment <span>{formatTime(responseTime)}</span></label><input id="capsule-response-time" type="range" min="0" max={track?.durationMs || 0} value={responseTime} onChange={(event) => setResponseTime(Number(event.target.value))} disabled={!track?.durationMs} /></div><div className="modal-field"><label htmlFor="capsule-response-text">Response</label><textarea id="capsule-response-text" autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder="What should the artist hear here?" required /></div><button className="button button-primary modal-cta" type="submit" disabled={!text.trim()}><PaperPlaneTilt size={14} />Return to OPAL</button></form></DialogFrame>;
}

function handleActionMenuKeyDown(event, menuRef, onClose) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') ?? [])];
  if (!items.length) return;
  event.preventDefault();
  const currentIndex = items.indexOf(document.activeElement);
  const nextIndex = event.key === "Home" ? 0
    : event.key === "End" ? items.length - 1
      : (currentIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[nextIndex]?.focus();
}

function TrackMenu({ group, onRename, onAddVersion, onNotes, onInfo, onRemove, onClose, selectionIds = [], projects = [], onSelectionAction, onSelectionReorder }) {
  const [choosingProject, setChoosingProject] = useState(false);
  const multiple = selectionIds.length > 1;
  const menuRef = useRef(null);
  useOverlayLayer({ elementRef: menuRef, initialFocus: false, trapFocus: true, onEscape: onClose });
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const anchor = menu.parentElement;
    const trackList = menu.closest(".track-list");
    const panel = menu.closest(".tracklist-panel");
    const player = document.querySelector(".player-shell");
    const gap = 12;

    function revealMenu() {
      const scale = menu.getBoundingClientRect().width / menu.offsetWidth || 1;
      const viewportBottom = Math.min(window.innerHeight, player?.getBoundingClientRect().top ?? Infinity);
      const visibleBottom = viewportBottom - gap;
      menu.style.setProperty("--track-menu-available-height", `${Math.max(0, visibleBottom - gap) / scale}px`);
      // Measure from the anchor so the menu's entrance animation doesn't affect the clearance.
      const menuBottom = anchor.getBoundingClientRect().top + (menu.offsetTop + menu.offsetHeight) * scale;
      const overflow = Math.max(0, menuBottom - trackList.getBoundingClientRect().bottom);
      panel.style.setProperty("--track-menu-clearance", `${Math.ceil(overflow / scale)}px`);
      if (menuBottom > visibleBottom) {
        window.scrollBy({ top: Math.ceil(menuBottom - visibleBottom), behavior: "instant" });
      }
    }

    revealMenu();
    window.addEventListener("resize", revealMenu);
    const observer = player ? new ResizeObserver(revealMenu) : null;
    observer?.observe(player);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", revealMenu);
      panel.style.removeProperty("--track-menu-clearance");
    };
  }, [choosingProject]);

  useEffect(() => {
    function handlePointerDown(event) {
      if (!menuRef.current?.parentElement?.contains(event.target)) onClose();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    menuRef.current?.querySelector("button")?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [onClose]);

  return <div ref={menuRef} className="track-menu glass" data-popover role="menu" aria-label={`Actions for ${group.title}`} onKeyDown={(event) => handleActionMenuKeyDown(event, menuRef, onClose)}>
    <div className="track-menu-heading" aria-hidden="true">{multiple ? `${selectionIds.length} selected tracks` : "Track actions"}</div>
    {onSelectionAction && <>
      <button type="button" role="menuitem" aria-expanded={choosingProject} onClick={() => setChoosingProject(value => !value)}><FolderOpen size={14} />Move to project<CaretDown size={12} /></button>
      {choosingProject && <div className="track-move-destinations">{projects.length ? projects.map(item => <button key={item.id} type="button" role="menuitem" onClick={() => onSelectionAction(selectionIds, item.id)} title={item.title}>{item.title}</button>) : <span>Create another project first</span>}</div>}
      <span className="project-menu-divider" />
    </>}
    {!multiple && <>
    {onInfo && <button type="button" role="menuitem" onClick={onInfo}><SlidersHorizontal size={14}/>Track workspace</button>}
    <button type="button" role="menuitem" onClick={onRename}><NotePencil size={14}/>Edit track</button>
    <span className="project-menu-divider" aria-hidden="true"/>
    <button type="button" role="menuitem" onClick={onNotes}><NotePencil size={14}/>Open notes</button>
    {onAddVersion && <button type="button" role="menuitem" onClick={onAddVersion}><Plus size={14}/>Add version</button>}
    <span className="project-menu-divider" aria-hidden="true"/>
    </>}
    <button type="button" className="track-menu-danger" role="menuitem" onClick={multiple ? () => onSelectionAction(selectionIds, null) : onRemove}><Trash size={14} />{multiple ? `Remove ${selectionIds.length} tracks` : "Remove track"}</button>
  </div>;
}

function VersionMenu({ anchor, version, index, versionCount, onMove, onRename, onPromote, onNotes, onInfo, onRemove, onReveal, onClose }) {
  const menuRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [position, setPosition] = useState(null);
  useOverlayLayer({ elementRef: menuRef, initialFocus: false, trapFocus: true, onEscape: () => closeRef.current() });

  useLayoutEffect(() => {
    function positionMenu() {
      if (!anchor?.isConnected) { closeRef.current(); return; }
      const rect = anchor.getBoundingClientRect();
      const menu = menuRef.current;
      const scale = Number.parseFloat(getComputedStyle(menu).zoom) || 1;
      const gap = 8;
      const available = window.innerHeight - gap * 2;
      const height = Math.min(menu.scrollHeight * scale, available);
      const width = menu.offsetWidth * scale;
      const top = rect.bottom + gap + height <= window.innerHeight - gap
        ? rect.bottom + gap
        : Math.max(gap, rect.top - gap - height);
      setPosition({ top: top / scale, left: Math.max(gap, Math.min(rect.right - width, window.innerWidth - width - gap)) / scale, maxHeight: available / scale });
    }
    positionMenu();
    window.addEventListener("resize", positionMenu);
    window.addEventListener("scroll", positionMenu, true);
    const focusFrame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", positionMenu, true);
    };
  }, [anchor]);

  useEffect(() => {
    function handlePointerDown(event) {
      if (!menuRef.current?.contains(event.target) && !anchor?.contains(event.target)) closeRef.current();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [anchor]);
  return createPortal(<div ref={menuRef} className="version-menu glass" style={{ ...position, visibility: position ? "visible" : "hidden" }} data-popover role="menu" aria-label={`Actions for ${version.versionName}`} onKeyDown={(event) => handleActionMenuKeyDown(event, menuRef, onClose)}>
    <span className="eyebrow">Version actions</span>
    {onNotes && <button type="button" role="menuitem" onClick={onNotes}><NotePencil size={14} />{version.note?.text ? "Edit notes" : "Open notes"}</button>}
    {onInfo && <button type="button" role="menuitem" onClick={onInfo}><SlidersHorizontal size={14} />Track workspace</button>}
    <span className="project-menu-divider" aria-hidden="true" />
    {onMove && <button type="button" role="menuitem" onClick={() => onMove(-1)} disabled={index === 0}><CaretLeft size={14} />Move earlier</button>}
    {onMove && <button type="button" role="menuitem" onClick={() => onMove(1)} disabled={index === versionCount - 1}><CaretRight size={14} />Move later</button>}
    {onRename && <button type="button" role="menuitem" onClick={onRename}><NotePencil size={14} />Rename version</button>}
    <button type="button" role="menuitem" onClick={onPromote} disabled={version.isCurrent}><Check size={14} />{version.isCurrent ? "Current version" : "Make current"}</button>
    {onReveal && <button type="button" role="menuitem" onClick={onReveal}><FolderOpen size={14} />Reveal in folder</button>}
    {onRemove && <button type="button" className="track-menu-danger" role="menuitem" onClick={onRemove} disabled={versionCount <= 1}><Trash size={14} />Delete version</button>}
  </div>, document.body);
}

function MomentList({ onlyOpen=false, project, track, selectedMomentId, onSelectMoment, onJumpMoment, onUpdateMoment, onDeleteMoment, onJumpUnresolved, onCompareMoment }) {
  const moments = [...(track.moments ?? [])].sort((left, right) => left.timeMs - right.timeMs);
  const group = groupTracks(project).find((item) => item.versions.some((version) => version.id === track.id));
  const versions = group?.versions ?? [track];
  const [compareMomentId, setCompareMomentId] = useState("");
  const selectedMoment = moments.find((moment) => moment.id === compareMomentId) ?? null;

  useEffect(() => {
    if (compareMomentId && !moments.some((moment) => moment.id === compareMomentId)) setCompareMomentId("");
  }, [compareMomentId, moments]);

  const [showResolved,setShowResolved]=useState(!onlyOpen);
  useEffect(()=>setShowResolved(!onlyOpen),[onlyOpen]);
  const visibleMoments=showResolved?moments:moments.filter(m=>!m.isResolved);
  const unresolvedCount = moments.filter((moment) => !moment.isResolved).length;
  return <section className="moment-section" aria-label="Moments"><div className="moment-section-heading"><div><h3>Moments</h3></div><div className="moment-nav"><button className="moment-filter-toggle" type="button" onClick={()=>setShowResolved(v=>!v)}>{showResolved?"Open only":"Show resolved"}</button><button type="button" onClick={() => onJumpUnresolved(-1)} disabled={!unresolvedCount} aria-label="Previous unresolved moment" title="Previous unresolved moment"><CaretLeft size={13} /></button><span>{unresolvedCount ? `${unresolvedCount} open` : "All clear"}</span><button type="button" onClick={() => onJumpUnresolved(1)} disabled={!unresolvedCount} aria-label="Next unresolved moment" title="Next unresolved moment"><CaretRight size={13} /></button></div></div>{visibleMoments.length ? <div className="moment-list">{visibleMoments.map((moment) => <MomentCard key={moment.id} project={project} track={track} moment={moment} versions={versions} selected={moment.id === selectedMomentId} onSelect={onSelectMoment} onJump={onJumpMoment} onUpdate={onUpdateMoment} onDelete={onDeleteMoment} onCompare={() => setCompareMomentId(compareMomentId === moment.id ? "" : moment.id)} />)}</div> : <div className="moment-empty"><Waveform size={16} /><span>{!showResolved && moments.length?"All moments resolved.":"Click the waveform to leave a timestamped decision."}</span></div>}{selectedMoment && <MomentCompare project={project} track={track} moment={selectedMoment} versions={versions} onJumpMoment={onJumpMoment} onClose={() => setCompareMomentId("")} onOpen={(other) => onCompareMoment?.(track, other, {startMs:selectedMoment.timeMs, momentId:selectedMoment.id, text:selectedMoment.text, state:selectedMoment.state})} />}</section>;
}

function MomentCard({ project, track, moment, versions, selected, onSelect, onJump, onUpdate, onDelete, onCompare }) {
  const [draftText, setDraftText] = useState(moment.text);
  useEffect(() => setDraftText(moment.text), [moment.id, moment.text]);
  const saveText = () => {
    if (draftText !== moment.text) onUpdate(project, moment, { text: draftText });
  };
  return <article className={`moment-card state-${moment.state} ${moment.isResolved ? "is-resolved" : ""} ${selected ? "is-selected" : ""}`} onClick={() => onSelect?.(moment)}><div className="moment-card-top"><button type="button" className="moment-time" onClick={() => onJump(project, track, moment)}><span className="moment-dot" aria-hidden="true" />{formatTime(moment.timeMs)}</button><span className={`moment-decision state-${moment.state}`}>{momentStateLabel(moment.state)}</span><button type="button" className="moment-resolve" onClick={() => onUpdate(project, moment, { isResolved: !moment.isResolved })}>{moment.isResolved ? "Reopen" : "Resolve"}</button><button type="button" className="moment-remove" onClick={(event) => { event.stopPropagation(); onDelete?.(project, moment); }} aria-label={`Remove moment at ${formatTime(moment.timeMs)}`} title="Remove moment"><Trash size={13} /></button></div><div className="moment-state-picker" aria-label={`Decision for ${formatTime(moment.timeMs)}`}>{MOMENT_STATES.map((state) => <button type="button" key={state} className={moment.state === state ? "is-active" : ""} onClick={() => onUpdate(project, moment, { state })} aria-pressed={moment.state === state}>{momentStateLabel(state)}</button>)}</div><input className="moment-text" value={draftText} onChange={(event) => setDraftText(event.target.value)} onBlur={saveText} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} placeholder="What should change here?" aria-label={`Note for moment at ${formatTime(moment.timeMs)}`} /><div className="moment-card-footer"><span>{moment.isResolved ? "Kept in history" : ["keep","idea"].includes(moment.state) ? "Saved moment" : "Needs a decision"}</span>{versions.length > 1 && <button type="button" className="moment-compare-button" onClick={onCompare}>Compare versions</button>}</div></article>;
}

function MomentCompare({ project, track, moment, versions, onJumpMoment, onClose, onOpen }) {
  const otherVersions = versions.filter((version) => version.id !== track.id);
  const [compareVersionId, setCompareVersionId] = useState(otherVersions[0]?.id ?? "");
  useEffect(() => {
    if (!otherVersions.some((version) => version.id === compareVersionId)) setCompareVersionId(otherVersions[0]?.id ?? "");
  }, [compareVersionId, otherVersions]);
  const compareTrack = otherVersions.find((version) => version.id === compareVersionId) ?? otherVersions[0] ?? null;
  const compareMoment = compareTrack?.moments?.find((item) => item.lineageId === moment.lineageId) ?? null;
  return <div className="moment-compare"><div className="moment-compare-heading"><div><span className="eyebrow">Same marked section</span><strong>Compare versions</strong></div><button type="button" onClick={onClose} aria-label="Close moment comparison"><X size={14} /></button></div>{otherVersions.length > 1 && <label className="moment-compare-select"><span>Compare with</span><select value={compareTrack?.id ?? ""} onChange={(event) => setCompareVersionId(event.target.value)}>{otherVersions.map((version) => <option key={version.id} value={version.id}>{version.versionName}</option>)}</select></label>}{compareTrack?.source?.kind === "local" && track.source?.kind === "local" && <button type="button" onClick={() => onOpen(compareTrack)}>Open listening workspace</button>}<div className="moment-compare-grid"><div className="moment-compare-card"><span className="eyebrow">A · {track.versionName}</span><strong>{formatTime(moment.timeMs)}</strong><small>{momentStateLabel(moment.state)}{moment.isResolved ? " · Resolved" : " · Open"}</small><button type="button" onClick={() => onJumpMoment(project, track, moment)}>Play this moment</button></div><div className="moment-compare-connector" aria-hidden="true">↔</div><div className="moment-compare-card"><span className="eyebrow">B · {compareTrack?.versionName ?? "Version"}</span>{compareTrack ? <><strong>{formatTime(compareMoment?.timeMs ?? moment.timeMs)}</strong><small>{compareMoment ? `${momentStateLabel(compareMoment.state)}${compareMoment.isResolved ? " · Resolved" : " · Open"}` : "No linked decision"}</small><button type="button" onClick={() => compareMoment && onJumpMoment(project, compareTrack, compareMoment)} disabled={!compareMoment}>Play this moment</button></> : <small>Add another version to compare this section.</small>}</div></div></div>;
}

function Player({ project, track, selectedMomentId, status, playbackError, isPlaying, progress, elapsedMs, durationMs, volume, muted, volumeUnavailableMessage = "", volumeOpen, queueOpen, menuOpen, shuffleEnabled, repeatMode, listenOpen, listenTransition, onExpandListen, onTogglePlay, onPrevious, onNext, onProgressChange, onCreateMoment, onSelectMoment, onVolumeChange, onToggleMute, onToggleVolume, onToggleQueue, onToggleMenu, onToggleShuffle, onToggleRepeat, onOpenProject, onShowTrack, onOpenNotes, onRevealFile, onShowInfo }) {
  const [showWaveform, setShowWaveform] = useState(false);
  const seekGroupId = `player-seek-${useId().replace(/:/g, "")}`;
  const statusText = status === "loading" ? "Loading" : status === "error" ? "Unavailable" : status === "transition" ? "Breathing room" : status === "transition-paused" ? "Paused between songs" : `${track.versionName ?? "Original"} · ${project.title}`;
  const repeatLabel = repeatMode === "track" ? "Repeat track" : repeatMode === "project" ? "Repeat project" : "Repeat off";
  return <section className="player-shell glass" aria-label="Audio player" data-listen-hidden={listenOpen && listenTransition === "open" ? "true" : undefined} aria-hidden={listenOpen || undefined} inert={listenOpen || undefined}>
    <div className="player-controls">
      <button type="button" onClick={onPrevious} aria-label="Previous track" title="Previous track"><Rewind size={20} weight="fill" /></button>
      <button type="button" className="play-button" onClick={onTogglePlay} aria-label={isPlaying ? "Pause" : "Play"} aria-keyshortcuts="Space" title={`${isPlaying ? "Pause" : "Play"} (Space)`}>{isPlaying ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}</button>
      <button type="button" onClick={onNext} aria-label="Next track" title="Next track"><FastForward size={20} weight="fill" /></button>
    </div>
    <div className="player-center" key={`${project.id}:${track.id}`}>
      <div className="player-cover-wash" data-playing={isPlaying} aria-hidden="true">
        <span className="player-cover-tide"><img src={project.artwork} alt="" /></span>
        <span className="player-cover-tide player-cover-current"><img src={project.artwork} alt="" /></span>
      </div>
      <div className="player-track">
        <img data-player-artwork data-listen-artwork-project-id={project.id} data-listen-artwork-track-id={track.id} src={project.artwork} alt="" />
        <span><strong>{track.title}</strong><small>{playbackError || statusText}</small></span>
        {track.source?.kind === "local" && <button
          className="player-waveform-action"
          type="button"
          onClick={() => setShowWaveform((visible) => !visible)}
          aria-label="Waveform view"
          aria-pressed={showWaveform}
          aria-controls={seekGroupId}
          title={showWaveform ? "Show progress bar" : "Show waveform"}
        ><Waveform size={18} weight="bold" /></button>}
        <button
          className="player-expand"
          type="button"
          onClick={(event) => onExpandListen?.(event, event.currentTarget.closest(".player-center")?.querySelector(".player-track > img"))}
          aria-label="Expand Listen"
          aria-controls="listen-surface"
          title="Expand Listen"
        ><ArrowUpRight size={15} aria-hidden="true" /></button>
        <span className="player-menu-wrap"><button className="player-more" type="button" onClick={onToggleMenu} aria-label="Open player menu" aria-expanded={menuOpen} title="Track options"><DotsThree size={18} /></button>{menuOpen && <PlayerMenu track={track} elapsedMs={elapsedMs} onCreateMoment={onCreateMoment} onOpenProject={onOpenProject} onShowTrack={onShowTrack} onOpenNotes={onOpenNotes} onRevealFile={onRevealFile} onShowInfo={onShowInfo} onClose={onToggleMenu} />}</span>
      </div>
      <div className="player-progress">
        <span className="player-time">{formatTime(elapsedMs)}</span>
        <WaveformProgress id={seekGroupId} track={track} showWaveform={showWaveform} moments={track.moments} selectedMomentId={selectedMomentId} progress={progress} durationMs={durationMs} onChange={onProgressChange} onSelectMoment={onSelectMoment} onCreateMoment={onCreateMoment} formatTime={formatTime} momentStateLabel={momentStateLabel} />
        <span className="player-time">{formatTime(durationMs)}</span>
      </div>
    </div>
    <div className="player-actions">
      <button className={`player-action-button ${shuffleEnabled ? "is-active" : ""}`} type="button" onClick={onToggleShuffle} aria-label={shuffleEnabled ? "Turn shuffle off" : "Turn shuffle on"} aria-pressed={shuffleEnabled} title={shuffleEnabled ? "Shuffle on" : "Shuffle off"}><Shuffle size={18} /></button>
      <button className={`player-action-button repeat-button ${repeatMode !== "off" ? "is-active" : ""}`} type="button" onClick={onToggleRepeat} aria-label={repeatLabel} aria-pressed={repeatMode !== "off"} title={repeatLabel}>{repeatMode === "track" ? <RepeatOnce size={18} /> : <Repeat size={18} />}</button>
      <button className={`queue-button ${queueOpen ? "is-active" : ""}`} type="button" onClick={onToggleQueue} aria-label="Open queue" aria-expanded={queueOpen} title="Queue"><ListBullets size={18} /></button>
      <div className={`volume-control ${volumeOpen ? "is-open" : ""}`}><button className="player-action-button volume-button" type="button" onClick={onToggleVolume} aria-label={volumeOpen ? "Close volume" : "Open volume"} aria-expanded={volumeOpen} title={volumeUnavailableMessage || "Volume"}>{muted ? <SpeakerX size={18} /> : <SpeakerHigh size={18} />}</button>{volumeOpen && <VolumePopover volume={volume} muted={muted} onChange={onVolumeChange} onToggleMute={onToggleMute} onClose={onToggleVolume} unavailableMessage={volumeUnavailableMessage} />}</div>
    </div>
  </section>;
}

function ProfilePopover({ developmentBadgeVisible, onToggleDevelopmentBadge, nativeAvailable, storageInfo, storageError, importProgress, updateStatus, updateAvailable, onCheckUpdates, onOpenUpdates, onAppearance, onPreviewUpdateBanner, onPreviewWhatsNew, onRevealFolder, onExportBackup, onRestoreBackup, onRetryStorage, onDiagnostics, onReplayWelcome, onClose }) {
  const popoverRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useOverlayLayer({ elementRef: popoverRef, trapFocus: true, onEscape: () => onCloseRef.current() });
  useEffect(() => {
    function handlePointerDown(event) {
      if (!popoverRef.current?.contains(event.target) && !event.target.closest?.(".profile-button")) onCloseRef.current();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, []);
  const nativeHint = "Available in the native OPAL app.";
  return (
    <div ref={popoverRef} className="profile-popover glass" data-popover role="dialog" aria-label="Settings">
      <div className="profile-heading">
        <h2>Settings</h2>
        <button type="button" className="popover-close" onClick={onClose} aria-label="Close settings"><X size={15} /></button>
      </div>
      <div className="storage-card">
        <div className="storage-card-heading"><Database size={16} /><span>Library storage</span><strong>{storageInfo ? formatBytes(storageInfo.totalBytes) : "—"}</strong></div>
        {storageError ? (
          <div className="popover-error" role="alert"><span>Couldn’t load storage details.</span><button type="button" onClick={onRetryStorage}>Retry</button></div>
        ) : (
          <>
            <p>{storageInfo ? `${storageInfo.projectCount} projects · ${storageInfo.trackCount} tracks` : nativeAvailable ? "Loading storage details…" : "Storage details unavailable in preview."}</p>

          </>
        )}
      </div>
      <button type="button" className="settings-appearance-action" onClick={onAppearance}>
        <span className="settings-appearance-icon"><ImageSquare size={17} /></span>
        <span className="settings-appearance-copy"><strong>Appearance</strong><small>Themes & background</small></span>
        <CaretRight className="settings-appearance-chevron" size={15} />
      </button>
      <div className="popover-actions">
        <button type="button" className="settings-update-action" onClick={updateAvailable ? onOpenUpdates : onCheckUpdates} disabled={!nativeAvailable || updateStatus === "checking"}>
          <CloudCheck size={15} />{updateStatus === "checking" ? "Checking for updates…" : updateAvailable ? "Update available" : "Check for updates"}
        </button>
      </div>
      <details className="settings-library-details"><summary><FolderOpen size={15} /><span>Library & backups</span><CaretDown size={11} /></summary><div className="popover-actions settings-library-actions">
        <button type="button" onClick={onRevealFolder} disabled={!nativeAvailable} title={nativeAvailable ? "Reveal the OPAL library folder" : nativeHint}><FolderOpen size={15} />Reveal library folder</button>
        <button type="button" onClick={onExportBackup} disabled={!nativeAvailable} title={nativeAvailable ? "Export a complete OPAL backup" : nativeHint}><Export size={15} />Export library backup</button>
        <button type="button" onClick={onRestoreBackup} disabled={!nativeAvailable} title={nativeAvailable ? "Restore a complete OPAL backup" : nativeHint}><ArrowSquareOut size={15} />Restore backup</button>
      </div>
      </details>
      {(onReplayWelcome || onPreviewWhatsNew || onPreviewUpdateBanner || onToggleDevelopmentBadge) && <details className="settings-release-details"><summary>{IS_DEVELOPMENT_BUILD ? "Release previews" : "What’s new"}<CaretDown size={11} /></summary><div className="popover-actions">
        {onToggleDevelopmentBadge && <button type="button" role="switch" aria-checked={developmentBadgeVisible} onClick={onToggleDevelopmentBadge}><span className="settings-badge-indicator" aria-hidden="true">{developmentBadgeVisible && <Check size={11} />}</span>Show development badge</button>}
        {onPreviewWhatsNew && <button type="button" onClick={onPreviewWhatsNew}><Sparkle size={15} />{IS_DEVELOPMENT_BUILD ? `Preview ${WHATS_NEW_RELEASE.label} card` : `What’s new in ${WHATS_NEW_RELEASE.label}`}</button>}
        {onReplayWelcome && <button type="button" onClick={onReplayWelcome}><Play size={15} />Replay welcome</button>}
        {onPreviewUpdateBanner && <button type="button" onClick={onPreviewUpdateBanner}><CloudCheck size={15} />Preview update banner</button>}
      </div></details>}
      {importProgress?.status === "processing" && <div className="profile-import-status"><CircleNotch size={14} className="spin" />Importing {importProgress.current ?? 0}/{importProgress.total ?? 0}</div>}
      <div className="popover-footer">
        <span>{APP_VERSION}</span>
        <button type="button" onClick={onDiagnostics} disabled={!nativeAvailable} title={nativeAvailable ? "Open diagnostics" : nativeHint}><Info size={14} />Diagnostics</button>
      </div>
    </div>
  );
}

function RecoveryView({ onRevealFolder, onRestore, onRetry }) {
  return <section className="recovery-screen view-stack"><div className="recovery-card glass"><WarningCircle size={30} /><span className="eyebrow">Local library</span><h1>Recovery needed</h1><p>OPAL could not safely open the library database. Your managed files were left in place.</p><div className="recovery-actions"><button className="button button-primary" type="button" onClick={onRestore}>Restore backup</button><button className="button button-ghost" type="button" onClick={onRetry}>Try again</button><button className="text-action" type="button" onClick={onRevealFolder}>Reveal library folder <FolderOpen size={14} /></button></div></div></section>;
}

function CompatibilityView({ onRevealFolder }) {
  return <section className="recovery-screen view-stack"><div className="recovery-card glass"><WarningCircle size={30} /><span className="eyebrow">Local library</span><h1>Newer OPAL version required</h1><p>This library was opened by a newer OPAL build. Install a newer build to continue. OPAL has left the library and its managed files unchanged.</p><div className="recovery-actions"><button className="button button-ghost" type="button" onClick={onRevealFolder}>Reveal library folder <FolderOpen size={14} /></button></div></div></section>;
}

function PlayerMenu({ track, elapsedMs, onCreateMoment, onOpenProject, onShowTrack, onOpenNotes, onRevealFile, onShowInfo, onClose }) {
  const menuRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useOverlayLayer({ elementRef: menuRef, trapFocus: true, onEscape: () => onCloseRef.current() });
  useEffect(() => {
    function handlePointerDown(event) {
      if (!menuRef.current?.contains(event.target) && !event.target.closest?.(".player-more")) onCloseRef.current();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, []);
  const run = (action) => {
    onClose();
    action();
  };
  return <div ref={menuRef} className="player-menu glass" data-popover role="menu" aria-label={`Actions for ${track.title}`}><span className="eyebrow">Current track</span><button type="button" role="menuitem" aria-keyshortcuts="M" title="Press M to add a moment at the playhead" onClick={() => run(() => onCreateMoment?.(elapsedMs))} disabled={!onCreateMoment || !track.durationMs}><NotePencil size={15} />Add moment here <kbd>M</kbd></button><button type="button" role="menuitem" onClick={() => run(onOpenProject)}><FolderOpen size={15} />Open project</button><button type="button" role="menuitem" onClick={() => run(onShowTrack)}><ListBullets size={15} />Show in project</button><button type="button" role="menuitem" onClick={() => run(onOpenNotes)}><NotePencil size={15} />Open track notes</button><button type="button" role="menuitem" onClick={() => run(onRevealFile)} disabled={!track.managedFilePath} title={track.managedFilePath ? "Reveal the managed audio file" : "The managed audio file is missing"}><ArrowSquareOut size={15} />Reveal managed file</button><button type="button" role="menuitem" onClick={() => run(onShowInfo)}><Info size={15} />Track information</button></div>;
}

function localCompareCandidate(track, versions) {
  if (track.source?.kind !== "local" || !track.managedFilePath) return null;
  return versions.find(v => v.id !== track.id && v.source?.kind === "local" && v.managedFilePath && v.isCurrent)
    || versions.find(v => v.id !== track.id && v.source?.kind === "local" && v.managedFilePath);
}

function TrackInfoDialog({ project, track, onClose, onAddVersion, onSelectVersion, onCompare, onPromote, onRemoveVersion, importProgress, importBusy = false, isPlaying, playbackProgress = 0, onTogglePlay, onSeek, onOpenProvider }) {
  const seekGroupId = `track-details-seek-${useId().replace(/:/g, "")}`;
  const [fileInfo, setFileInfo] = useState(null);
  const [loadingFileInfo, setLoadingFileInfo] = useState(isTauri() && track.source?.kind === "local");
  const [notice, setNotice] = useState("");
  const [activatingVersionId, setActivatingVersionId] = useState("");

  async function activateVersion(version) {
    if (activatingVersionId || importBusy) return;
    setActivatingVersionId(version.id);
    setNotice("");
    try {
      if (!(await onSelectVersion(version))) {
        setNotice("Couldn’t change the active version. Please try again.");
      }
    } catch (error) {
      setNotice(String(error));
    } finally {
      setActivatingVersionId("");
    }
  }


  useEffect(() => {
    if (!isTauri() || track.source?.kind !== "local" || !track.managedFileRef) {
      setFileInfo(null);
      setLoadingFileInfo(false);
      return;
    }
    setLoadingFileInfo(true);
    let cancelled = false;
    invoke("getTrackFileInfo", { managedFileRef: track.managedFileRef })
      .then((info) => { if (!cancelled) setFileInfo(info); })
      .catch((error) => { if (!cancelled) setNotice(String(error)); })
      .finally(() => { if (!cancelled) setLoadingFileInfo(false); });
    return () => { cancelled = true; };
  }, [track.managedFileRef, track.source?.kind]);

  function displaySize(bytes) {
    if (bytes == null) return "Unavailable";
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB", "TB"];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1);
    return `${(bytes / 1024 ** (index + 1)).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${units[index]}`;
  }

  const group = groupTracks(project).find((item) => item.versions.some((version) => version.id === track.id));
  const versions = [...(group?.versions ?? [track])].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  const compareCandidate = localCompareCandidate(track, versions);
  const artist = track.artist?.trim() || project.artist?.trim() || "";
  const importing = importBusy;
  const versionsScrollRef = useRef(null);
  useEffect(() => {
    if (importing && versionsScrollRef.current) {
      versionsScrollRef.current.scrollTop = versionsScrollRef.current.scrollHeight;
    }
  }, [importing, importProgress?.fileName]);

  const tagsKey = `opal.track-tags.v1.${project.id}.${track.groupId ?? track.id}`;
  const [tags, setTags] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(tagsKey));
      return { key: typeof saved?.key === "string" ? saved.key : "", bpm: typeof saved?.bpm === "string" ? saved.bpm : "" };
    } catch { return { key: "", bpm: "" }; }
  });
  const [metadataPopover, setMetadataPopover] = useState("");
  const metadataRef = useRef(null);
  const metadataTriggerRef = useRef(null);
  useOverlayLayer({
    active: Boolean(metadataPopover),
    elementRef: metadataRef,
    initialFocus: false,
    onEscape: () => {
      setMetadataPopover("");
      metadataTriggerRef.current?.focus({ preventScroll: true });
    },
  });

  useEffect(() => {
    if (!metadataPopover) return;
    function closeOutside(event) {
      if (!metadataRef.current?.contains(event.target)) setMetadataPopover("");
    }
    const frame = window.requestAnimationFrame(() => {
      const popover = metadataRef.current?.querySelector('[role="dialog"]');
      (popover?.querySelector('[aria-pressed="true"]') ?? popover?.querySelector("input") ?? popover?.querySelector("button"))?.focus();
    });
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, [metadataPopover]);

  function toggleMetadata(event, name) {
    metadataTriggerRef.current = event.currentTarget;
    setMetadataPopover((current) => current === name ? "" : name);
    setMenuVersionId("");
  }

  const [menuVersionId, setMenuVersionId] = useState("");
  const menuAnchorRef = useRef(null);

  function saveTag(field, value) {
    const next = { ...tags, [field]: value };
    setTags(next);
    try { localStorage.setItem(tagsKey, JSON.stringify(next)); }
    catch { setNotice("Couldn’t save the key and tempo on this device."); }
  }

  function adjustTempo(delta) {
    const current = Number(tags.bpm);
    const base = Number.isFinite(current) && current > 0 ? current : 120;
    saveTag("bpm", String(Math.max(1, Math.min(999, Math.round((base + delta) * 100) / 100))));
  }

  function normalizeTempo() {
    if (!tags.bpm) return;
    const value = Number(tags.bpm);
    saveTag("bpm", Number.isFinite(value) && value > 0 ? String(Math.max(1, Math.min(999, value))) : "");
  }

  function versionDate(version) {
    const timestamp = version.fileModifiedAt ?? version.fileCreatedAt;
    if (timestamp == null) return version.versionName ?? "Original";
    return new Date(timestamp).toLocaleString(undefined, { month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  }

  const technicalFacts = [
    track.source?.kind === "appleMusic" ? "Apple Music" : track.source?.kind === "spotifyLink" ? "Spotify" : null,
    track.source?.kind === "appleMusic" ? track.source.artistName : null,
    fileInfo?.sampleRate ? `${(fileInfo.sampleRate / 1000).toLocaleString(undefined, { maximumFractionDigits: 3 })} kHz` : null,
    fileInfo?.bitDepth ? `${fileInfo.bitDepth}-bit` : null,
    track.format,
    fileInfo ? displaySize(fileInfo.fileSize) : loadingFileInfo ? "Loading…" : null,
  ].filter(Boolean);

  return <DialogFrame titleId="track-info-title" onClose={onClose} className="info-dialog track-details-dialog">
    <div className="track-details-navigation">
      <button type="button" onClick={onClose} aria-label="Back to project"><CaretLeft size={22} /></button>
      <button type="button" onClick={onClose} aria-label="Close track workspace"><X size={22} /></button>
    </div>
    <header className={`track-details-summary${artist ? " has-artist" : ""}`}>
      <h2 id="track-info-title">{track.title}</h2>
      {artist && <p className="track-artist-credit">{artist}</p>}
      <div className="track-musical-tags" ref={metadataRef}>
        <div className="track-tag-control"><span>Key</span><button className="track-tag-trigger" type="button" aria-label={tags.key ? `Choose musical key, ${tags.key}` : "Choose musical key"} aria-haspopup="dialog" aria-expanded={metadataPopover === "key"} onClick={(event) => toggleMetadata(event, "key")}>{tags.key || "Set key"}</button></div>
        <div className="track-tag-control"><span>BPM</span><button className="track-tag-trigger" type="button" aria-label={tags.bpm ? `Set tempo, ${tags.bpm} BPM` : "Set tempo"} aria-haspopup="dialog" aria-expanded={metadataPopover === "bpm"} onClick={(event) => toggleMetadata(event, "bpm")}>{tags.bpm || "Set BPM"}</button></div>
        {metadataPopover === "key" && <div className="track-key-popover glass" role="dialog" aria-label="Musical key">
          <div className="track-accidental-keys">
            {[["C#", "Db"], ["D#", "Eb"], null, ["F#", "Gb"], ["G#", "Ab"], ["A#", "Bb"], null].map((pair, index) => pair ? <div className="track-key-pair" key={index}>{pair.map((note) => <button key={note} type="button" aria-pressed={tags.key.split(" ")[0] === note} onClick={() => saveTag("key", `${note} ${tags.key.endsWith("Minor") ? "Minor" : "Major"}`)}>{note}</button>)}</div> : <span key={index} aria-hidden="true" />)}
          </div>
          <div className="track-natural-keys">
            {["C", "D", "E", "F", "G", "A", "B"].map((note) => <button key={note} type="button" aria-pressed={tags.key.split(" ")[0] === note} onClick={() => saveTag("key", `${note} ${tags.key.endsWith("Minor") ? "Minor" : "Major"}`)}>{note}</button>)}
          </div>
          <div className="track-key-modes">
            {["Minor", "Major"].map((mode) => <button type="button" key={mode} aria-pressed={Boolean(tags.key) && tags.key.endsWith(mode)} onClick={() => {
              saveTag("key", `${tags.key.split(" ")[0] || "C"} ${mode}`);
              setMetadataPopover("");
              metadataTriggerRef.current?.focus();
            }}>{mode}</button>)}
          </div>
        </div>}
        {metadataPopover === "bpm" && <div className="track-bpm-popover glass" role="dialog" aria-label="Tempo">
          <button type="button" aria-label="Decrease BPM" disabled={Number(tags.bpm || 120) <= 1} onClick={() => adjustTempo(-1)}><Minus size={18} /></button>
          <input aria-label="Tempo in BPM" type="text" inputMode="decimal" maxLength={6} placeholder="120" value={tags.bpm} onChange={(event) => { if (/^\d{0,3}(\.\d{0,2})?$/.test(event.target.value)) saveTag("bpm", event.target.value); }} onBlur={normalizeTempo} onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); normalizeTempo(); setMetadataPopover(""); metadataTriggerRef.current?.focus(); }
            if (event.key === "ArrowUp" || event.key === "ArrowDown") { event.preventDefault(); adjustTempo(event.key === "ArrowUp" ? 1 : -1); }
          }} />
          <button type="button" aria-label="Increase BPM" disabled={Number(tags.bpm || 120) >= 999} onClick={() => adjustTempo(1)}><Plus size={18} /></button>
        </div>}
      </div>
      <p className="track-audio-summary">{technicalFacts.map((value, index) => <span key={index}>{value}</span>)}</p>
    </header>
    <div className="track-details-playback">
      <button className="track-details-play" type="button" onClick={onTogglePlay} disabled={track.source?.kind === "spotifyLink" || (!track.managedFilePath && track.source?.kind === "local") || !onTogglePlay} aria-label={isPlaying ? "Pause track" : track.source?.kind === "spotifyLink" ? "Open in Spotify" : "Play track"}>{isPlaying ? <Pause size={23} weight="fill" /> : track.source?.kind === "spotifyLink" ? <SpotifyLogo size={20} weight="fill" /> : <Play size={23} weight="fill" />}</button>
      <WaveformProgress id={seekGroupId} track={track} progress={playbackProgress} durationMs={track.durationMs} showWaveform={track.source?.kind === "local"} onChange={onSeek} formatTime={formatTime} momentStateLabel={momentStateLabel} />
    </div>
    <div className="track-details-toolbar"><span>{versions.length} {versions.length === 1 ? "version" : "versions"}</span></div>
    <section ref={versionsScrollRef} className="track-version-stack" aria-label="Song versions" tabIndex={0}>
      {versions.map((version) => <fieldset className={`track-version-card${version.isCurrent ? " is-current" : ""}`} key={version.id}>
        {version.isCurrent && <legend className="track-version-card-label">Active version</legend>}
        <button className="track-version-select" type="button" disabled={Boolean(activatingVersionId) || importing} onClick={() => activateVersion(version)} aria-pressed={track.id === version.id} aria-label={`Listen to ${version.originalFileName || version.sourceTitle || version.title}`}>
          <strong title={version.originalFileName || version.sourceTitle || version.title}>{version.originalFileName || version.sourceTitle || version.title}</strong>
          <span>{activatingVersionId === version.id ? "Saving…" : versionDate(version)}</span>
        </button>
        <button type="button" className="track-version-more" aria-label={`Actions for ${version.originalFileName || version.versionName}`} aria-haspopup="menu" aria-expanded={menuVersionId === version.id} onClick={(event) => { menuAnchorRef.current = event.currentTarget; setMenuVersionId(menuVersionId === version.id ? "" : version.id); }}><DotsThree size={21} weight="bold" /></button>
        {menuVersionId === version.id && <VersionMenu anchor={menuAnchorRef.current} version={version} index={versions.indexOf(version)} versionCount={versions.length} onClose={() => setMenuVersionId("")} onNotes={undefined} onInfo={undefined} onMove={undefined} onRename={undefined} onRemove={versions.length > 1 && !importing && onRemoveVersion ? () => { setMenuVersionId(""); onRemoveVersion(version, group); } : undefined} onPromote={() => { setMenuVersionId(""); Promise.resolve(onPromote(version)).catch(e => setNotice(String(e))); }} onReveal={version.managedFileRef ? () => { setMenuVersionId(""); invoke("revealManagedFile", { managedFileRef: version.managedFileRef }).catch((error) => setNotice(String(error))); } : undefined} />}
      </fieldset>)}
      {importing && <div className="track-version-card is-importing" role="status" aria-live="polite">
        <div className="track-version-select"><strong>{importProgress.fileName || "New version"}</strong><span><ArrowUpRight size={14} /> {displaySize(importProgress.bytesCopied ?? 0)}{importProgress.totalBytes ? ` / ${displaySize(importProgress.totalBytes)}` : ""} · {importProgress.totalBytes && importProgress.bytesCopied >= importProgress.totalBytes ? "Preparing…" : "Importing…"}</span></div>
        <div className="track-version-transfer-bar" style={{ width: `${importProgress.totalBytes ? Math.min(100, importProgress.bytesCopied / importProgress.totalBytes * 100) : 0}%` }} />
      </div>}
    </section>
    <footer className={`track-details-actions${compareCandidate ? "" : " track-details-actions-pair"}`}>
      {(notice || importProgress?.status === "error") && <p className="track-info-notice" role="status">{notice || importProgress.message}</p>}
      {compareCandidate && <button className="button button-ghost track-details-compare" type="button" onClick={() => onCompare(track, compareCandidate)}><ArrowsDownUp size={16}/> Compare</button>}
      {track.source?.kind === "appleMusic" || track.source?.kind === "spotifyLink" ? <button className="button button-ghost track-add-version" type="button" onClick={onOpenProvider}>{track.source.kind === "appleMusic" ? <AppleMusicIcon size={17} /> : <SpotifyLogo size={17} weight="fill" />}{track.source.kind === "appleMusic" ? "Open in Apple Music" : "Open in Spotify"}<ArrowSquareOut size={14} /></button> : <button className="button button-ghost track-add-version" type="button" disabled={importing} onClick={onAddVersion}><Waveform size={19} />{importing ? "Adding version…" : "Add new version"}</button>}
      <button className="button button-primary track-details-done" type="button" onClick={onClose}><Check size={16}/>Done</button>
    </footer>
  </DialogFrame>;
}

function DiagnosticsDialog({ diagnostics, notice, onCopy, onExport, onClose }) {
  const report = serializeDiagnosticsReport(diagnostics);
  return <DialogFrame titleId="diagnostics-title" onClose={onClose} className="info-dialog diagnostics-dialog">
    <button className="modal-close" type="button" onClick={onClose} aria-label="Close diagnostics"><X size={18} /></button>
    <div className="diagnostics-title-row"><h2 id="diagnostics-title">Diagnostics</h2><span>OPAL {diagnostics?.appVersion ?? APP_VERSION}</span></div>
    <p className="dialog-subtitle">A local snapshot of your app and library.</p>
    <dl className="info-list diagnostics-facts">
      <div><dt>Build</dt><dd>{diagnostics?.buildCommit ?? "Unavailable"}</dd></div>
      <div><dt>Platform</dt><dd>{diagnostics ? `${diagnostics.platform} · ${diagnostics.architecture}` : "Unavailable"}</dd></div>
      <div><dt>Database</dt><dd>{diagnostics?.databaseVersion ?? "Unavailable"}<small>schema {diagnostics?.schemaVersion ?? "—"}</small></dd></div>
      <div><dt>Integrity</dt><dd>{diagnostics?.integrity ?? "Unavailable"}</dd></div>
      <div><dt>Recent errors</dt><dd>{diagnostics?.recentErrors?.length ?? 0}</dd></div>
    </dl>
    <details className="diagnostics-report-disclosure"><summary>Inspect report <CaretDown size={13} /></summary><pre className="diagnostics-report" aria-label="Diagnostics report preview">{report}</pre></details>
    <p className="diagnostics-privacy"><ShieldCheck size={13} />Excludes music, notes, credentials and full paths.</p>
    <div className="diagnostics-actions">
      <button className="button button-ghost" type="button" onClick={onCopy}><Copy size={15} />Copy report</button>
      <button className="button button-primary" type="button" onClick={onExport}><Export size={15} />Export JSON</button>
    </div>
    <p className="diagnostics-notice" role="status" aria-live="polite">{notice}</p>
  </DialogFrame>;
}

function ConfirmDialog({ title, message, confirmLabel, destructive, busy, onClose, onConfirm }) {
  return <DialogFrame titleId="confirm-title" onClose={onClose} dismissOnBackdrop={!busy} className="confirm-dialog"><button className="modal-close" type="button" onClick={onClose} disabled={busy} aria-label="Close confirmation"><X size={18} /></button><span className="eyebrow">Please confirm</span><h2 id="confirm-title">{title}</h2><p className="dialog-subtitle">{message}</p><div className="confirm-actions"><button className="button button-ghost" type="button" onClick={onClose} disabled={busy}>Cancel</button><button className={`button ${destructive ? "button-danger" : "button-primary"}`} type="button" onClick={onConfirm} disabled={busy}>{busy ? "Working…" : confirmLabel}</button></div></DialogFrame>;
}

function QueuePopover({ project, currentIndex, onSelect, onClose }) {
  const popoverRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useOverlayLayer({ elementRef: popoverRef, trapFocus: true, onEscape: () => onCloseRef.current() });
  useEffect(() => {
    function handlePointerDown(event) {
      if (!popoverRef.current?.contains(event.target) && !event.target.closest?.(".queue-button")) onCloseRef.current();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, []);
  const nextTracks = currentVersions(project).slice(Math.max(0, currentIndex + 1), currentIndex + 4);
  return <div ref={popoverRef} className="queue-popover glass" data-popover role="dialog" aria-label="Playback queue"><div className="queue-heading"><span>Queue</span><button type="button" onClick={onClose}>Close</button></div>{nextTracks.length ? nextTracks.map((track, index) => <button className="queue-row" type="button" key={track.id} onClick={() => onSelect(track, currentIndex + index + 1)}><span>{String(index + 1).padStart(2, "0")}</span><strong>{track.title}</strong><small>{track.duration}</small></button>) : <div className="queue-empty">No more tracks</div>}</div>;
}

function CreateProjectPrompt({ onClose, onCreate }) {
  return <MetadataEditor kind="project" mode="create" title="" context="Your library" onClose={onClose} onSave={(title,artist,description)=>onCreate(title,description,artist)}/>;
}

function ProjectEditorPrompt({project,onClose,onSave}) {
  return <MetadataEditor kind="project" title={project.title} artist={project.artist} description={project.description} onClose={onClose} onSave={(title,artist,description)=>onSave(title,description,artist)}/>;
}

function AddTracksPrompt({ project, onClose, onChooseFiles, onAppleMusic }) {
  return <DialogFrame titleId="add-tracks-title" onClose={onClose} className="info-dialog provider-dialog add-tracks-dialog library-entry-dialog">
    <button className="modal-close" type="button" onClick={onClose} aria-label="Close add tracks"><X size={18} /></button>
    <span className="eyebrow">{project.title}</span>
    <h2 id="add-tracks-title">Add tracks</h2>
    <p className="dialog-subtitle">From your device or your music library.</p>
    <div className="provider-choice-list">
      <button type="button" className="provider-choice-audio" onClick={onChooseFiles}><span className="provider-choice-icon"><FileAudio size={22} weight="light" /></span><span className="provider-choice-copy"><strong>Audio files</strong><small>Import WAV, MP3, FLAC, AIFF or M4A</small></span><ArrowUpRight className="provider-choice-arrow" size={16} /></button>
      {onAppleMusic && <button type="button" onClick={onAppleMusic}><span className="provider-choice-icon provider-choice-icon-apple"><AppleMusicIcon size={34} /></span><span className="provider-choice-copy"><span className="provider-choice-title"><strong>Apple Music</strong><span className="provider-experimental">Experimental</span></span><small>Search or link a song, album or playlist</small></span><ArrowUpRight className="provider-choice-arrow" size={16} /></button>}
    </div>
  </DialogFrame>;
}

function ImportPrompt({ project, groupTitle, progress, duplicatePaths, onClose, onChooseFiles, onRetryImport, onImportDuplicates, onSkipDuplicates }) {
  const results = progress?.results ?? [];
  const total = progress?.total ?? 0;
  const current = Math.min(progress?.current ?? 0, total);
  const progressPercent = total ? (current / total) * 100 : 0;
  const importedCount = results.filter((result) => result.status === "imported").length;
  const compactAddMore = importedCount > 0 && progress?.status !== "processing";

  return <DialogFrame titleId="import-title" onClose={onClose} dismissOnBackdrop={false} className="library-entry-dialog audio-import-dialog">
    <button className="modal-close" type="button" onClick={onClose} aria-label="Close import prompt"><X size={18} /></button>
    <span className="eyebrow">{groupTitle ? "Add a version" : project.title}</span>
    <h2 id="import-title">{groupTitle ? "Add version to " + groupTitle : "Import audio"}</h2>
    <p>{groupTitle ? "This version stays with the track and keeps its own notes." : "Files are copied into OPAL storage. Originals stay untouched."}</p>
    {compactAddMore ? <div className="import-complete-action">
      <div className="import-complete-copy"><Check size={17} weight="bold" /><span><strong>{importedCount === 1 ? "Track added" : importedCount + " tracks added"}</strong><small>Ready in {project.title}</small></span></div>
      <button className="import-add-more" type="button" onClick={onChooseFiles}><Plus size={15} />Add more</button>
    </div> : <button className="drop-zone" type="button" onClick={onChooseFiles}><FileAudio size={26} weight="thin" /><strong>Choose audio</strong><span>WAV · MP3 · FLAC · AIFF · M4A</span></button>}
    {progress && <div className={"import-summary is-" + progress.status} aria-live="polite">
      <div className="import-summary-top"><span>{progress.status === "processing" ? "Importing" : progress.status === "error" ? "Import error" : progress.status === "duplicates" ? "Duplicates" : "Complete"}</span><strong>{current}/{total}</strong></div>
      <div className="import-progress-bar"><span style={{ width: String(progressPercent) + "%" }} /></div>
      {progress.message && <small>{progress.message}</small>}
    </div>}
    {results.length > 0 && <div className="import-results">{results.map((result) => <div className={"import-result is-" + result.status} key={result.path + "-" + result.status}><span><strong>{result.fileName}</strong><small>{result.message}</small></span><em>{result.status}</em></div>)}</div>}
    {progress?.status === "error" && <div className="import-actions"><button className="button button-primary" type="button" onClick={onRetryImport}>Retry import</button></div>}
    {duplicatePaths.length > 0 && <div className="import-actions"><button className="button button-primary" type="button" onClick={onImportDuplicates}>Import duplicates</button><button className="button button-ghost" type="button" onClick={onSkipDuplicates}>Skip duplicates</button></div>}
  </DialogFrame>;
}

export { App };
