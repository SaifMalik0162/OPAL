import { waveformSeed } from "./waveform.js";

export const WAVEFORM_CACHE_KEY = "opal-waveform-cache-v2";
export const MAX_PERSISTED_WAVEFORMS = 512;

function browserStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parseCache(serialized) {
  try {
    const value = JSON.parse(serialized ?? "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.assign(Object.create(null), value);
    }
  } catch { /* Corrupt or unavailable storage is a cache miss. */ }
  return Object.create(null);
}

function readCache(storage) {
  try { return parseCache(storage?.getItem(WAVEFORM_CACHE_KEY)); }
  catch { return Object.create(null); }
}

function writeCache(storage, cache) {
  try {
    storage?.setItem(WAVEFORM_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // A full or unavailable local store should never interrupt playback.
  }
}

function normalizedBars(value) {
  return Array.from(value ?? [], (bar) => Number(bar)).filter(Number.isFinite);
}

export function waveformRequestKey(track) {
  return track?.id ? `${track.id}\u0000${waveformSeed(track)}` : "";
}

export function createWaveformRepository(storageProvider = browserStorage, {
  schedule = callback => setTimeout(callback, 100),
  cancel = handle => clearTimeout(handle),
  eventTarget = () => typeof window === "undefined" ? null : window,
  maxEntries = MAX_PERSISTED_WAVEFORMS,
} = {}) {
  const memory = new Map();
  const inFlight = new Map();
  const activeSeedByTrack = new Map();
  const generationByTrack = new Map();

  const pendingWrites = new Map();
  let loadedStorage;
  let index = null;
  let scheduled = null;
  let listeningTarget = null;
  let disposed = false;

  function storage() {
    try {
      return typeof storageProvider === "function" ? storageProvider() : storageProvider;
    } catch { return null; }
  }

  function onStorage(event) {
    if (event.key !== null && event.key !== WAVEFORM_CACHE_KEY) return;
    if (event.storageArea && loadedStorage && event.storageArea !== loadedStorage) return;
    if (event.key === null || event.newValue === null) {
      pendingWrites.clear();
    } else {
      const before = parseCache(event.oldValue);
      const after = parseCache(event.newValue);
      for (const id of pendingWrites.keys()) {
        if (JSON.stringify(before[id]) !== JSON.stringify(after[id])) pendingWrites.delete(id);
      }
    }
    index = null;
    for (const id of memory.keys()) if (!pendingWrites.has(id)) memory.delete(id);
    // An external clear/invalidation must not be undone by an older analysis.
    for (const id of activeSeedByTrack.keys()) {
      generationByTrack.set(id, (generationByTrack.get(id) ?? 0) + 1);
    }
    activeSeedByTrack.clear();
  }

  function listenForChanges() {
    if (listeningTarget || disposed) return;
    const target = typeof eventTarget === "function" ? eventTarget() : eventTarget;
    if (!target?.addEventListener) return;
    listeningTarget = target;
    target.addEventListener("storage", onStorage);
    target.addEventListener("pagehide", flush);
  }

  function persistentIndex() {
    listenForChanges();
    const store = storage();
    if (loadedStorage !== store) {
      flush();
      loadedStorage = store;
      index = null;
    }
    if (!index) {
      index = readCache(store);
      for (const [id, entry] of pendingWrites) {
        if (entry) index[id] = entry;
        else delete index[id];
      }
    }
    return index;
  }

  function flush() {
    if (scheduled !== null) { cancel(scheduled); scheduled = null; }
    if (!pendingWrites.size) return;
    // Merge only this window's changes into the latest persisted cache, so a
    // coalesced write does not overwrite unrelated entries from another window.
    const cache = readCache(loadedStorage);
    for (const [id, entry] of pendingWrites) {
      delete cache[id];
      if (entry) cache[id] = entry;
    }
    const ids = Object.keys(cache);
    const limit = Math.max(1, maxEntries);
    for (let i = 0; i < ids.length - limit; i++) delete cache[ids[i]];
    pendingWrites.clear();
    index = cache;
    writeCache(loadedStorage, cache);
  }

  function queueWrite(id, entry) {
    const cache = persistentIndex();
    if (entry) cache[id] = entry;
    else delete cache[id];
    pendingWrites.set(id, entry);
    if (scheduled === null && !disposed) {
      try { scheduled = schedule(flush); }
      catch { flush(); }
    }
  }

  function dispose() {
    flush();
    disposed = true;
    listeningTarget?.removeEventListener("storage", onStorage);
    listeningTarget?.removeEventListener("pagehide", flush);
    listeningTarget = null;
  }

  function read(track) {
    if (!track?.id) return null;
    const seed = waveformSeed(track);
    const memoryEntry = memory.get(track.id);
    if (memoryEntry?.seed === seed && Array.isArray(memoryEntry.bars)) return memoryEntry.bars;
    const entry = persistentIndex()[track.id];
    if (!entry || entry.seed !== seed || !Array.isArray(entry.bars)) return null;
    memory.set(track.id, { seed, bars: entry.bars });
    return entry.bars;
  }

  function write(track, bars, expectedSeed = waveformSeed(track)) {
    if (!track?.id || !Array.isArray(bars)) return;
    const seed = waveformSeed(track);
    if (seed !== expectedSeed) return;
    const activeSeed = activeSeedByTrack.get(track.id);
    if (activeSeed && activeSeed !== seed) return;
    const safeBars = normalizedBars(bars);
    if (!safeBars.length) return;
    memory.set(track.id, { seed, bars: safeBars });
    queueWrite(track.id, { seed, bars: safeBars });
  }

  function load(track, analyze) {
    if (!track?.id || typeof analyze !== "function") return Promise.resolve(null);
    const seed = waveformSeed(track);
    const requestKey = waveformRequestKey(track);
    const generation = generationByTrack.get(track.id) ?? 0;
    activeSeedByTrack.set(track.id, seed);
    const cached = read(track);
    if (cached?.length) return Promise.resolve(cached);
    if (inFlight.has(requestKey)) return inFlight.get(requestKey);

    const pending = Promise.resolve()
      .then(analyze)
      .then((result) => {
        const bars = normalizedBars(result);
        if (
          bars.length
          && (generationByTrack.get(track.id) ?? 0) === generation
          && activeSeedByTrack.get(track.id) === seed
        ) write(track, bars, seed);
        return bars.length ? bars : null;
      })
      .finally(() => {
        if (inFlight.get(requestKey) === pending) inFlight.delete(requestKey);
      });
    inFlight.set(requestKey, pending);
    return pending;
  }

  function invalidate(trackId) {
    generationByTrack.set(trackId, (generationByTrack.get(trackId) ?? 0) + 1);
    memory.delete(trackId);
    activeSeedByTrack.delete(trackId);
    const requestPrefix = `${trackId}\u0000`;
    for (const requestKey of inFlight.keys()) {
      if (requestKey.startsWith(requestPrefix)) inFlight.delete(requestKey);
    }
    queueWrite(trackId, null);
  }

  return { read, write, load, invalidate, flush, dispose, getInFlightCount: () => inFlight.size };
}

const waveformRepository = createWaveformRepository();

export function readCachedWaveform(track) {
  return waveformRepository.read(track);
}

export function writeCachedWaveform(track, bars) {
  waveformRepository.write(track, bars);
}

export function loadWaveform(track, analyze) {
  return waveformRepository.load(track, analyze);
}
