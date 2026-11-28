const OPEN_DURATION = 460;
const CLOSE_DURATION = 280;
const FLIGHT_EASING = "cubic-bezier(.64, .04, .16, 1)";

export function artworkIdentityMatches(source, destination, opener = "carousel") {
  if (!source || !destination) return false;
  const sourceProjectId = source.dataset?.listenArtworkProjectId ?? source.projectId;
  const destinationProjectId = destination.dataset?.listenArtworkProjectId ?? destination.projectId;
  if (!sourceProjectId || sourceProjectId !== destinationProjectId) return false;
  const sourceArtwork = source.currentSrc || source.src;
  const destinationArtwork = destination.currentSrc || destination.src;
  if (sourceArtwork && destinationArtwork && sourceArtwork !== destinationArtwork) return false;
  if (opener !== "player") return true;
  const sourceTrackId = source.dataset?.listenArtworkTrackId ?? source.trackId;
  const destinationTrackId = destination.dataset?.listenArtworkTrackId ?? destination.trackId;
  return Boolean(sourceTrackId && sourceTrackId === destinationTrackId);
}

export function getArtworkFlightTransform(sourceRect, destinationRect) {
  if (!sourceRect || !destinationRect || !sourceRect.width || !sourceRect.height) return null;
  const x = destinationRect.left - sourceRect.left;
  const y = destinationRect.top - sourceRect.top;
  const scaleX = destinationRect.width / sourceRect.width;
  const scaleY = destinationRect.height / sourceRect.height;
  if (![x, y, scaleX, scaleY].every(Number.isFinite)) return null;
  return {
    from: "translate3d(0, 0, 0) scale(1, 1)",
    to: `translate3d(${x}px, ${y}px, 0) scale(${scaleX}, ${scaleY})`,
  };
}

function visibleLoadedImage(image) {
  if (!image?.isConnected || !image.complete || !image.naturalWidth || !image.animate) return false;
  const rect = image.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) return false;
  const style = window.getComputedStyle(image);
  return style.visibility !== "hidden" && Number(style.opacity) !== 0;
}

function radiusFor(image) {
  const frame = image.closest(".sleeve-image-wrap, .listen-artwork-frame") ?? image;
  return window.getComputedStyle(frame).borderRadius || "0px";
}

/**
 * Move one decorative artwork clone between measured image frames. All frame
 * coordinates are viewport coordinates; the clone is mounted under body so
 * workspace scaling and carousel transforms cannot affect its geometry.
 */
export function animateArtworkFlight(source, destination, { opener = "carousel", direction = "opening", onFinish } = {}) {
  if (!visibleLoadedImage(source) || !visibleLoadedImage(destination) || !artworkIdentityMatches(source, destination, opener)) return null;
  const sourceRect = source.getBoundingClientRect();
  const destinationRect = destination.getBoundingClientRect();
  const transform = getArtworkFlightTransform(sourceRect, destinationRect);
  if (!transform) return null;

  const clone = document.createElement("img");
  clone.className = "listen-artwork-flight";
  clone.src = source.currentSrc || source.src;
  clone.alt = "";
  clone.setAttribute("aria-hidden", "true");
  clone.setAttribute("data-listen-artwork-flight", direction);
  const startRadius = radiusFor(source);
  const endRadius = radiusFor(destination);
  Object.assign(clone.style, {
    left: `${sourceRect.left}px`,
    top: `${sourceRect.top}px`,
    width: `${sourceRect.width}px`,
    height: `${sourceRect.height}px`,
    borderRadius: startRadius,
  });
  document.body.append(clone);

  const originalVisibility = new Map([[source, source.style.visibility], [destination, destination.style.visibility]]);
  source.style.visibility = "hidden";
  destination.style.visibility = "hidden";

  const duration = direction === "opening" ? OPEN_DURATION : CLOSE_DURATION;
  let finished = false;
  let resizeHandler;
  let viewportHandler;
  let visibilityHandler;
  let identityObserver;
  let animation;

  function restore() {
    for (const [image, visibility] of originalVisibility) {
      image.style.visibility = visibility;
    }
    clone.remove();
    window.removeEventListener("resize", resizeHandler);
    window.visualViewport?.removeEventListener("resize", viewportHandler);
    document.removeEventListener("visibilitychange", visibilityHandler);
    identityObserver?.disconnect();
  }

  function finish() {
    if (finished) return;
    finished = true;
    animation?.cancel();
    restore();
    onFinish?.();
  }

  function cancel() {
    if (finished) return;
    finished = true;
    animation?.cancel();
    restore();
  }

  resizeHandler = finish;
  viewportHandler = finish;
  visibilityHandler = () => { if (document.visibilityState === "hidden") finish(); };
  window.addEventListener("resize", resizeHandler, { once: true });
  window.visualViewport?.addEventListener("resize", viewportHandler, { once: true });
  document.addEventListener("visibilitychange", visibilityHandler);
  if (typeof MutationObserver !== "undefined") {
    identityObserver = new MutationObserver(() => {
      if (!artworkIdentityMatches(source, destination, opener)) finish();
    });
    const observedAttributes = ["src", "data-listen-artwork-project-id", "data-listen-artwork-track-id"];
    identityObserver.observe(source, { attributes: true, attributeFilter: observedAttributes });
    identityObserver.observe(destination, { attributes: true, attributeFilter: observedAttributes });
  }
  try {
    animation = clone.animate([
      { transform: transform.from, borderRadius: startRadius, opacity: 1 },
      { transform: transform.to, borderRadius: endRadius, opacity: 1 },
    ], { duration, easing: FLIGHT_EASING, fill: "both" });
    animation.onfinish = finish;
    animation.oncancel = () => { if (!finished) finish(); };
  } catch {
    cancel();
    return null;
  }
  return { duration, cancel };
}

export const LISTEN_MOTION_DURATIONS = Object.freeze({ open: OPEN_DURATION, close: CLOSE_DURATION });
