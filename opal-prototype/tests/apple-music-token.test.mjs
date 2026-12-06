import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

test("MusicKit developer-token recovery bypasses cached failures once and preserves authorization errors", { skip: process.platform !== "darwin" }, () => {
  const directory = mkdtempSync(join(tmpdir(), "opal-music-token-test-"));
  try {
    const executable = join(directory, "apple-music-token-tests");
    const compiled = spawnSync("xcrun", [
      "swiftc", "-parse-as-library", "-module-cache-path", join(directory, "modules"),
      "-framework", "MusicKit", "-framework", "Foundation",
      fileURLToPath(new URL("../src-tauri/native/opal_music.swift", import.meta.url)),
      fileURLToPath(new URL("./native/apple-music-token.swift", import.meta.url)),
      "-o", executable,
    ], { encoding: "utf8", timeout: 120_000 });
    assert.equal(compiled.status, 0, compiled.stderr || String(compiled.error ?? "Swift compilation failed"));
    const result = spawnSync(executable, [], { encoding: "utf8", timeout: 15_000 });
    assert.equal(result.status, 0, result.stderr || String(result.error ?? "Token recovery test failed"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
