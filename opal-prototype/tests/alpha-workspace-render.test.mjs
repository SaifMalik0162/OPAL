import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("Compare, Review and the moment editor render through the shared workspace", async () => {
  const server = await createServer({
    configFile: false, root: fileURLToPath(new URL("..", import.meta.url)),
    plugins: [react()], optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: { ignored: ["**/*"] } },
  });
  try {
    const { AlphaWorkspace } = await server.ssrLoadModule("/src/alpha-six/AlphaWorkspace.jsx");
    const { CompareTime, CompareWave, Wave } = await server.ssrLoadModule("/src/alpha-six/CompareTimeline.jsx");
    const { createComparePosition } = await server.ssrLoadModule("/src/alpha-six/compare-position.js");
    const track = { id: "a", groupId: "song", title: "Song", durationMs: 10000, format: "WAV", source: { kind: "local" }, managedFilePath: "/fixture/a.wav", isCurrent: true };
    const other = { ...track, id: "b", isCurrent: false };
    const project = { id: "p", title: "Project", tracks: [track, other] };
    for (const [mode, expected] of [["compare", /Compare versions/], ["review", /review/i], ["edit", /Save Moment/]]) {
      const html = renderToStaticMarkup(React.createElement(AlphaWorkspace, {
        inline: true, mode, project, projects: [project], track, other,
        passage: { startMs: 1000, endMs: 3000 },
        onClose() {}, onReload() {}, onPromote() {},
      }));
      assert.match(html, expected);
    }
    const position = createComparePosition(3000);
    assert.match(renderToStaticMarkup(React.createElement(CompareTime, { position, duration: 10000 })), /0:03.*0:10/);
    for (const offset of [-500, 0, 500]) {
      const props = { track, duration: 10000, start: 1000, end: 3000, onSeek() {} };
      const numeric = renderToStaticMarkup(React.createElement(Wave, { ...props, position: 3000 + offset }));
      const isolated = renderToStaticMarkup(React.createElement(CompareWave, { ...props, position, offset }));
      assert.equal(isolated, numeric);
      assert.match(isolated, new RegExp(`value="${3000 + offset}"`));
    }
  } finally { await server.close(); }
});
