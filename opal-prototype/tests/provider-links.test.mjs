import test from "node:test";
import assert from "node:assert/strict";
import { parseAppleMusicCollectionUrl, parseAppleMusicSongUrl, parseSpotifyTrackUrl } from "../src/provider-links.js";

test("Apple Music song links keep their storefront and catalog ID", () => {
  assert.deepEqual(parseAppleMusicSongUrl("https://music.apple.com/ca/song/example-song/1234567890"), {
    catalogId: "1234567890",
    storefront: "ca",
    canonicalUrl: "https://music.apple.com/ca/song/example-song/1234567890",
  });
});

test("Apple Music album links with a selected song resolve the i query parameter", () => {
  assert.equal(parseAppleMusicSongUrl("https://music.apple.com/us/album/example-album/111?i=222").catalogId, "222");
});

test("Apple Music collection links without a selected song are rejected", () => {
  assert.match(parseAppleMusicSongUrl("https://music.apple.com/us/album/example-album/111").error, /collection/i);
});

test("Apple Music album and playlist links resolve collection IDs and storefronts", () => {
  assert.deepEqual(parseAppleMusicCollectionUrl("https://music.apple.com/ca/album/example-album/1234567890?i=22"), {
    kind: "album",
    catalogId: "1234567890",
    storefront: "ca",
    canonicalUrl: "https://music.apple.com/ca/album/example-album/1234567890?i=22",
    isLibrary: false,
  });
  assert.equal(parseAppleMusicCollectionUrl("https://music.apple.com/us/playlist/my-playlist/pl.u-abc123").catalogId, "pl.u-abc123");
});

test("Apple Music library playlist links are marked for a personal library lookup", () => {
  assert.deepEqual(parseAppleMusicCollectionUrl("https://music.apple.com/library/playlist/p.abc123"), {
    kind: "playlist",
    catalogId: "p.abc123",
    storefront: "us",
    canonicalUrl: "https://music.apple.com/library/playlist/p.abc123",
    isLibrary: true,
  });
});

test("Apple Music links reject lookalike hosts", () => {
  assert.match(parseAppleMusicSongUrl("https://music.apple.com.attacker.example/us/song/name/123").error, /music.apple.com/i);
});

test("Spotify canonical song links keep their track ID", () => {
  assert.deepEqual(parseSpotifyTrackUrl("https://open.spotify.com/intl-ca/track/0123456789ABCDEFGHIJKL?si=abc"), {
    trackId: "0123456789ABCDEFGHIJKL",
    canonicalUrl: "https://open.spotify.com/track/0123456789ABCDEFGHIJKL",
  });
});

test("Spotify short links remain external references without resolving Spotify metadata", () => {
  assert.deepEqual(parseSpotifyTrackUrl("https://spotify.link/Ab_c-123"), {
    trackId: "short:Ab_c-123",
    canonicalUrl: "https://spotify.link/Ab_c-123",
  });
});

test("Spotify album and playlist links are rejected", () => {
  assert.match(parseSpotifyTrackUrl("https://open.spotify.com/playlist/0123456789ABCDEFGHIJKL").error, /song link/i);
});
