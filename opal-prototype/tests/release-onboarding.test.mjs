import test from "node:test";
import assert from "node:assert/strict";
import { releaseNotesStorageKey, shouldShowReleaseNotes } from "../src/release-onboarding.js";
import { WHATS_NEW_RELEASE } from "../src/release-info.js";

const ready = { development: false, native: true, appVersion: WHATS_NEW_RELEASE.version,
  releaseVersion: WHATS_NEW_RELEASE.version, loading: false, recoveryMode: false,
  compatibilityMode: false, welcomeVisible: false, readSeen: () => null };

test("upgrading from Alpha 6 shows the new card once, independently of older dismissals", () => {
  const storage = new Map([[releaseNotesStorageKey("0.1.0-alpha.6"), "seen"]]);
  const key = releaseNotesStorageKey(WHATS_NEW_RELEASE.version);
  const state = { ...ready, readSeen: () => storage.get(key) };
  assert.equal(shouldShowReleaseNotes(state), true);
  storage.set(key, "seen");
  assert.equal(shouldShowReleaseNotes(state), false);
});

test("release notes wait for library readiness and the first-run welcome", () => {
  for (const key of ["loading", "recoveryMode", "compatibilityMode", "welcomeVisible"]) {
    assert.equal(shouldShowReleaseNotes({ ...ready, [key]: true }), false, key);
  }
  assert.equal(shouldShowReleaseNotes(ready), true);
});

test("development, browser and mismatched builds do not mark the card as seen", () => {
  let reads = 0;
  for (const change of [{ development: true }, { native: false }, { appVersion: "0.1.0-alpha.6" }]) {
    assert.equal(shouldShowReleaseNotes({ ...ready, ...change, readSeen: () => { reads++; } }), false);
  }
  assert.equal(reads, 0);
});

test("unavailable browser storage still allows the release welcome", () => {
  assert.equal(shouldShowReleaseNotes({ ...ready, readSeen: () => { throw new Error("Storage unavailable"); } }), true);
});
