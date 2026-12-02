export function parseAppleMusicSongUrl(value) {
  let url;
  try { url = new URL(value.trim()); } catch { return { error: "Paste a valid Apple Music song link." }; }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "music.apple.com") {
    return { error: "Use a link from music.apple.com." };
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const storefront = parts[0] ?? "";
  if (!/^[a-z]{2}$/i.test(storefront)) return { error: "This Apple Music link is missing its storefront." };
  const songIndex = parts.indexOf("song");
  const songPathId = songIndex >= 0 ? parts[songIndex + 2] : "";
  const queryId = url.searchParams.get("i") ?? "";
  const catalogId = /^\d+$/.test(queryId) ? queryId : /^\d+$/.test(songPathId) ? songPathId : "";
  if (!catalogId) {
    const resource = parts.find((part) => ["album", "playlist", "artist"].includes(part));
    return { error: resource === "album" || resource === "playlist"
      ? "This link points to a collection. Paste a song link or an album link with a song selected."
      : "This Apple Music link does not point to an individual song." };
  }
  return { catalogId, storefront: storefront.toLowerCase(), canonicalUrl: url.toString() };
}

export function parseAppleMusicCollectionUrl(value) {
  let url;
  try { url = new URL(value.trim()); } catch { return { error: "Paste a valid Apple Music album or playlist link." }; }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "music.apple.com") {
    return { error: "Use a link from music.apple.com." };
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const collectionIndex = parts.findIndex((part) => part === "album" || part === "playlist");
  if (collectionIndex < 0) return { error: "This link does not point to an Apple Music album or playlist." };
  const kind = parts[collectionIndex];
  const isLibrary = parts.slice(0, collectionIndex).includes("library");
  const storefront = isLibrary
    ? (parts.slice(0, collectionIndex).find((part) => /^[a-z]{2}$/i.test(part)) ?? "us").toLowerCase()
    : (parts[0] ?? "").toLowerCase();
  if (!isLibrary && !/^[a-z]{2}$/.test(storefront)) return { error: "This Apple Music link is missing its storefront." };
  const afterKind = parts.slice(collectionIndex + 1);
  const catalogId = afterKind.length > 1 ? afterKind[1] : afterKind[0];
  const validId = kind === "album" ? /^\d{1,32}$/.test(catalogId ?? "") : /^[A-Za-z0-9._-]{1,128}$/.test(catalogId ?? "");
  if (!validId) return { error: `This Apple Music ${kind} link does not contain a valid collection ID.` };
  return { kind, catalogId, storefront, canonicalUrl: url.toString(), isLibrary };
}

export function parseSpotifyTrackUrl(value) {
  let url;
  try { url = new URL(value.trim()); } catch { return { error: "Paste a valid Spotify song link." }; }
  if (url.protocol !== "https:") return { error: "Use a Spotify link over HTTPS." };
  const host = url.hostname.toLowerCase();
  if (host === "open.spotify.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const trackIndex = parts.indexOf("track");
    if (trackIndex < 0 || !parts[trackIndex + 1]) return { error: "Paste a Spotify song link. Album and playlist links are not supported." };
    const trackId = parts[trackIndex + 1];
    if (!/^[A-Za-z0-9]{8,128}$/.test(trackId)) return { error: "This Spotify link does not contain a valid track reference." };
    return { trackId, canonicalUrl: `https://open.spotify.com/track/${trackId}` };
  }
  if (host === "spotify.link") {
    const code = url.pathname.split("/").filter(Boolean).at(-1);
    if (!code || !/^[A-Za-z0-9_-]{4,64}$/.test(code)) return { error: "This Spotify short link is not valid." };
    return { trackId: `short:${code}`, canonicalUrl: url.toString() };
  }
  return { error: "Use a link from open.spotify.com or spotify.link." };
}
