import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("welcome controls are accessible on first paint, before any launch timer fires", async () => {
  const previousWindow = globalThis.window;
  const cacheDir = mkdtempSync(join(tmpdir(), "opal-welcome-render-"));
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  const server = await createServer({
    configFile: false, cacheDir, root: fileURLToPath(new URL("..", import.meta.url)),
    plugins: [{ name: "inline-test-portal", enforce: "pre", transform(code, id) {
      if (!id.endsWith("/src/DialogFrame.jsx")) return;
      // Render the portal inline so first-paint accessibility can be tested in Node.
      return 'import React from "react"; export function DialogFrame({children, backdrop, titleId}) { return React.createElement("section", {role:"dialog", "aria-labelledby":titleId}, backdrop, children); }';
    } }, react()],
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: { ignored: ["**/*"] } },
  });
  try {
    const { CinematicWelcome } = await server.ssrLoadModule("/src/CinematicWelcome.jsx");
    for (const [mode, label] of [["welcome", "Explore OPAL"], ["update", "Explore Alpha 6.1"]]) {
      const html = renderToStaticMarkup(React.createElement(CinematicWelcome, { mode, onClose() {} }));
      assert.match(html, /class="opal-arrival is-opening"/);
      const content = html.match(/<div[^>]*class="opal-arrival-content"[^>]*>/)?.[0];
      assert.ok(content);
      assert.doesNotMatch(content, /aria-hidden|inert/);
      assert.match(html, /<h2 id="opal-intro-title">/);
      assert.ok(html.includes(label));
      const button = html.match(/<button[^>]*class="opal-arrival-continue"[^>]*>/)?.[0];
      assert.ok(button);
      assert.doesNotMatch(button, /disabled/);
    }
    const html = renderToStaticMarkup(React.createElement(CinematicWelcome, { mode: "update", skipIntro: true, onClose() {} }, React.createElement("h2", { id: "whats-new-title" }, "Release notes")));
    assert.match(html, /Release notes/);
    assert.doesNotMatch(html, /opal-window-launch|opal-arrival-continue/);
  } finally {
    await server.close();
    rmSync(cacheDir, { recursive: true, force: true });
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
