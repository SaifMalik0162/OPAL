export function releaseNotesStorageKey(version) {
  return `opal-whats-new:${version}`;
}

export function shouldShowReleaseNotes({ development, native, appVersion, releaseVersion, loading, recoveryMode, compatibilityMode, welcomeVisible, readSeen }) {
  if (development || !native || appVersion !== releaseVersion || loading || recoveryMode || compatibilityMode || welcomeVisible) return false;
  try {
    return readSeen() !== "seen";
  } catch {
    // Storage failure must not prevent the release screen from appearing.
    return true;
  }
}
