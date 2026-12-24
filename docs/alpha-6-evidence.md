# Alpha 6 implementation evidence

## Console and credit polish

Removed the Compare shortcut footer, added a pill waveform and stronger selected states, and replaced raw millisecond passage fields with validated timecodes. Start and End each use a compact capsule with a playhead action. Timing uses one stepper. Native screenshots confirmed both adjustment rows fit compactly. The JavaScript suite passed 68 tests, including timecode parsing and invalid input. The QA app rebuilt and launched.

Track actions group Track workspace with Edit track and Open notes with Add version. Track and carousel preview subtitles show artist plus version, using the project artist when a track artist is empty. The project header shows the optional artist beneath the count and duration and omits the year. Native inspection confirmed the saved project credit on the carousel, in the project header, and beneath track titles.

## Metadata and editor updates

Added optional project and song artist fields in schema 13. The migration test covers an existing schema 12 library and repeat initialization. The backup/restore test now includes both artist fields. Full verification passed 67 JavaScript and 57 Rust tests. Native QA launched with the migrated library, and the project editor was visually inspected. Track actions now use Edit track and omit move-to-top/bottom commands. Project cards fall back to track counts when artist is empty. Compare confirmations have inset padding to prevent clipping. The project description can resize between 72 px and the smaller of 160 px or 25 percent of the viewport, with internal scrolling. The final QA bundle built and reopened.

## Revised scope after native feedback

The current build keeps Compare and brings Review into Notes & Moments. Bounce Inbox and Bounce recovery have been removed from the UI and native command surface. Ordinary file imports use the existing import path and the selected project. Existing database tables remain readable for compatibility.

Compare now plays both streams together and switches their gain with a short ramp, keeping A as the shared clock. Silent B is corrected when drift exceeds 60 ms. Loudness starts in the background, uses the existing cache, and reports a bounded unavailable state after 45 seconds. DSP dependencies are optimized in debug builds.

Track details sizes to content with a scrolling version list and a single Compare / Add new version / Done footer. Compare uses a smaller console, centered controls, and compact version selectors.

The revised suite passed 67 JavaScript tests and 56 Rust tests. The final macOS QA bundle built and launched. Native screenshots confirmed the content-sized rounded track dialog, equal Compare and Done buttons with icons, a centered Add new version button, and the compact centered Compare console. Native inspection confirmed A/B selection changed while the timeline continued and matching produced measured gain values. Audio capture remains unavailable, so audible smoothness has not been independently confirmed. The earlier pass table below records the original implementation and its outstanding gates.


## Scope

The `alpha-6` branch starts at `e602c7be86fd21a6f6e466825bb34329b30744a0` (Alpha 5.9.1). Alpha 6 adds local Compare, Bounce Inbox, and Review. Accounts, hosted services, payments, and mobile remain outside this work. No release has been published.

## Passes

| Pass | Implementation and evidence | Remaining acceptance work |
| --- | --- | --- |
| 0 · Baseline | Isolated branch and QA app identifier. Synthetic local audio fixtures used for native testing. | Capture a complete 5.9.1 visual and performance baseline and the full fixture corpus. |
| 1 · Transport | Compare owns its media elements and gain graph, with switching, seeking, ramps, and disposal. Native QA showed the playhead advancing and switching sides. | Audible output, click detection, timing accuracy, repeated-switch latency, and memory budgets need measurement on each native platform. |
| 2 · Persistence | Schema migrations, pair settings, cached analysis, version notes, journal, passage lineage, and Review state have automated coverage. A verified backup/restore test preserves Alpha 6 database state and managed assets. | Exercise backup/restore in the native UI and inject failures at each import interruption point. |
| 3 · Compare | Native QA exercised two versions, switching, loop controls, measured attenuation, a passage Moment, and explicit promotion. | Cross-platform listening and theme/keyboard matrix remain open. |
| 4 · Inbox | Native QA imported local versions without automatic promotion. Journal preparation, retry logic, and migration have automated tests. | Exercise mixed batches, disk-full and source changes, and real process interruption/recovery. |
| 5 · Review | Native QA started a pass, added a follow-up, resolved and kept items open, quit and resumed, finished, and exported Markdown. | Exercise failed saves and revision conflicts through the native UI, plus full backup/restore. |
| 6 · Visual finish | Compared native Compare, Inbox, and Review screens with OPAL styling. Corrected a Review grid style collision found in the running app. | Complete the full desktop size, scale, theme, reduced-motion, focus, and error-state matrix. |
| 7 · Metadata and build | Package, Cargo, Tauri, and What's New identify Alpha 6. A separate macOS QA debug app was built and launched. | Installed signed release candidates, Windows and Intel runtime, notarization, updater, and download verification remain pending. No publication was performed. |

## Local verification

From `opal-prototype`, run `npm run verify` for metadata, frontend build, JavaScript tests, and Rust tests. Run `npm run tauri -- build --debug --bundles app --config src-tauri/tauri.qa.conf.json` for the isolated macOS QA app. The QA configuration uses a separate application identifier and library.

The final automated run passed 68 JavaScript tests and 58 Rust tests. The macOS Apple silicon QA debug bundle built successfully and the Alpha 6 What's New preview was visually inspected in the native app.

The PCM loudness test also checks integrated loudness and true peak against FFmpeg's EBU R128 measurements, using a 0.2 dB tolerance. The reference fixture measured -11.7 LUFS and -8.4 dBTP.

Native QA used synthetic local WAV files on Apple silicon. The exported Markdown summary reflected two visited items, one resolved and one left open. The rebuilt app reopened the saved Review summary. System audio capture was unavailable in the test environment, so playhead and control behavior do not establish audible quality. No physical Windows or Intel runtime testing was performed.

For a full release gate, record the OS, hardware, audio format, measured timing and memory, screenshots, and installed-app results for each platform. A debug app build and automated tests do not establish signed distribution readiness.

## Creation and import consistency pass

All library create controls use the same project editor, with Name, optional Artist, and optional Description. Create and Edit project share the rounded metadata surface, inline optional captions, bounded description, busy state and inline save errors. The artist is saved at creation and falls back through existing track presentation without copying project credits into individual version records. Track overrides remain in Edit track. The Spotify link form now labels the track Name correctly and accepts an optional artist override; Apple Music retains its catalog artist.

Add tracks, audio import/version progress and provider dialogs share rounded surfaces, circular close controls, pill actions and consistent field treatment. The Add tracks source picker has no artist caption or project selector. The project header reads artist first, followed by count and duration, with compact separators and no year.

Validation for this pass: metadata check, frontend build, 68 JavaScript tests and 57 Rust tests passed. The final macOS QA debug bundle built successfully. Native visual inspection confirmed inline optional labels, the artist-first project summary with corrected spacing, and the simplified source picker. Provider network imports, Windows runtime, and a complete theme/size matrix were not exercised in this pass. Nothing was published.

## Console and appearance refinement

The promotion confirmation now expires after 3.2 seconds. Menus and the new metadata/import/track/Compare dialogs share an accent-derived gradient declared after appearance overrides, replacing the hard-coded blue track menu and flat light-theme overrides. The project view retains its artwork/title/tabs/list layout with a subtle pill Add tracks control, circular project action trigger, refined play button, artwork shadow and restrained row treatment.

Compare now derives its timeline from the audible deck. Only the muted deck receives drift correction, using bounded playback-rate changes for small drift and seeks for large drift. Initial playback waits for pending seeks, switching waits for the destination seek to finish, and request tokens reject stale switches. This removes repeated corrective seeks in audible B. Loop correction avoids issuing seeks while either deck is already seeking. Automated tests check convergence in both drift directions and seek completion.

The Compare Moment editor uses readable timestamps, optional passage end, familiar Keep/Change/Question/Idea buttons, autofocus note entry, compact pill controls and client-side time validation instead of raw millisecond number fields and a decision select.

Validation: full verification passed 70 JavaScript tests and 57 Rust tests; the macOS QA debug bundle built and reopened. Native inspection confirmed the updated project route and an accent gradient in the Deep Plum track workspace. Further native actions repeatedly failed with UI state-change errors and an automation timeout. The complete appearance and Moment interaction matrix is therefore unverified, as is audible sync quality and Windows runtime. No release was published.

### Follow-up: gradient precedence and instant A/B switching

The non-OPAL theme selector had greater specificity than the shared menu rule, leaving track/project menus flat. The shared rule now includes the appearance attribute, and both flat theme overrides use the shared gradient. Frontend and native debug builds passed; full cross-theme visual verification remains pending.

The seek-waiting switch path introduced a user-reported regression. It has been removed: playing A/B selection synchronously changes gains and restores the selected deck's normal rate, with no seek, play call or await. Muted-deck drift adjustment uses only bounded rate correction during playback; the earlier large-drift corrective seeks are also removed. The earlier console note about waiting on destination seeks and seeking large drift is superseded. Explicit transport seeks and initial readiness handling remain. All 70 JavaScript tests pass, including drift convergence and seek readiness. The rebuilt QA app reopened and native state showed active Compare playback. Audible smoothness was not independently measured.

### Shared-clock Compare transport

The dual HTML media players and their rate-correction logic have been replaced by a buffered Web Audio pair. Both decoded versions start at exactly the same scheduled AudioContext time and run continuously at normal speed. Version B's file offset and each deck's loop boundaries are applied when scheduling. A/B selection only changes gains through the existing short ramp. No drift correction, seek-wait or playback restart occurs on a side switch. Both files are decoded before Play enables, so preparation occurs once per opened pair; this uses more memory than streaming long files.

The earlier independent-clock/rate-correction notes are superseded. Automated verification now passes 71 JavaScript tests, including shared scheduling, positive/negative file offsets, matched loops and shared pause/seek positions. The native debug build passed. Native QA loaded the WAV/MP3 pair and exercised Play, A to B and B to A; Pause remained available and the common playhead advanced throughout. The refreshed Moment composer was visually inspected in Deep Plum. This establishes control-flow behavior, not an independent audible quality or latency measurement. No publication occurred.

### Carousel Notes appearance

The sleeve Notes surface, wash, editor, scope selector, focus outline, headings, moment text, status and footer now use appearance tokens instead of fixed purple colors. Frontend and macOS QA debug builds passed. The rebuilt app reopened and the Notes panel opened with its project context and autosave controls. A full cross-theme visual check was not completed; the attempted theme preview was interrupted by a live UI state change. No notes were edited and nothing was published.

### Opaque panel base

The shared gradient's translucent layers omitted the solid base previously supplied by header panels. Added the theme's opaque canvas beneath the gradient for menus, new dialogs and carousel Notes. The macOS debug build passed and native Settings was visually verified over bright artwork: the artwork no longer shows through while the gradient remains visible.

## Cinematic welcome refresh

Added a silent holographic intro with floating OPAL carousel sleeves, foil sheen, moving aurora backdrop and glass controls. Sleeves use local library project covers, titles and track counts when available, with bundled artwork for an empty library. The supplied holographic JPEG is used as a subtle texture. Existing welcome pages and What's New share the refreshed cinematic glass shell.

The welcome/release seen keys remain the persistence mechanism. First-time users receive the intro and welcome pages. Returning users eligible for the release card receive the intro followed by What's New. A ref prevents a second intro when initial welcome leads to the release card. Existing replay actions reset the intro. Motion reduces to a still scene and explicit Continue under reduced-motion preferences. Normal motion advances after 3.6 seconds; Continue can advance earlier. Keyboard focus moves to the destination heading.

Frontend and macOS QA debug builds passed; 71 JavaScript tests passed. Native inspection confirmed the initial glass-sleeve intro, automatic handoff to the refreshed welcome card, and the release card. The initial abstract sleeves were then replaced with actual OPAL-style artwork sleeves in response to user feedback; that final change built successfully but was not independently captured in the native UI. Restarting the QA app returned to the library without replay. Complete fresh-install/update persistence and reduced-motion runtime matrices remain pending. No release was published.

### Emblem-led welcome and Compare demo

Removed automatic intro advancement. Continue triggers a short emblem expansion into the backdrop, then the content card; reduced motion advances directly. The OPAL mark uses layered image planes and perspective rotation for dimensional motion, an orbital ring and holographic halo, with real carousel sleeves as secondary elements. This is a CSS dimensional treatment, not a reconstructed 3D logo mesh.

The old two-version onboarding mockup is now a silent interactive Compare console with version cards, A/B selection, shared animated playhead, transport, looping, loudness-mode illustration and moment marking. It never plays or generates audio or edits the library.

All 71 JavaScript tests and the native debug build passed. Native QA verified the intro remains until Continue, the transition arrives at the welcome card, and the updated A/B preview renders in the second card. Complete reduced-motion and desktop size/performance matrices remain pending. Nothing was published.

### Reference-led carousel arrival

Replaced the permanent emblem/orbit composition with a five-sleeve OPAL carousel, small brand signature, restrained sans-serif heading and one primary CTA. The emblem is now a 1.9-second opening gesture that rotates and expands away before revealing the welcome. This animation advances only to the arrival screen; welcome/release cards still require user action. Reduced motion omits the opening gesture. Existing first-run/update/replay eligibility remains unchanged.

71 JavaScript tests passed and the native debug bundle built successfully. Native inspection confirmed the emblem had disappeared and the five-sleeve arrival was visible with its CTA. A final CSS correction strengthened the sans-serif heading selector and gave sleeve frames a solid base; that correction built but was not independently recaptured. Full reduced-motion and size/performance matrices remain pending. No publication occurred.

### Simplified demo, universal sleeves and viewport dissolve

Reduced the onboarding A/B console to compact version labels, A/B switching, play/pause, waveform and one centered caption. Removed the duplicate artwork header, file facts, loop/loudness controls and Moment action from this preview. The welcome sleeves now always use the same bundled OPAL default cover and neutral branding for every user, independent of library contents. Solid sleeve bases replace translucent backs.

Centered and bounded the arrival copy/CTA. Added narrow-window carousel scaling, a three-sleeve layout at the smallest breakpoint, stacked tutorial content and short-window spacing, while retaining scrolling for constrained heights. The cinematic intro now occupies the app viewport. Its launch mark renders outside the content dialog in a fixed viewport layer, with a softened image mask and an earlier fade before expansion completes, removing the small-panel edge from the dissolve.

71 JavaScript tests and the native debug build passed. The rebuilt app reopened; further replay inspection was interrupted by a live UI state change. The complete window-size/dissolve visual matrix is not independently verified. No release was published.

### Photographic samples and library carousel alignment

Created and bundled five generated photographic-style sample covers: Corner Store, Side A, Redline, After Practice and Room Tone. The welcome uses this fixed fictional sample set and track counts for everyone; these are presentation assets only and are never added to the library. Each original generated PNG was copied into public/artwork/welcome and visually inspected.

Replaced the arrival fan geometry with the library's exact measured ratios: 37.5cqw sleeve width, near/far offsets 20.5/34cqw, yaw 41/49 degrees, scales .875/.76 and level vertical centers. Also matched its responsive 760px/520px geometry, sleeve padding, artwork radii and footer proportions. Removed the old in-plane card rotations. Strengthened the subtitle selector to override the inherited 340px paragraph width and zero margin, using a full-width centered paragraph inside the centered copy block.

All 71 JavaScript tests and the macOS debug build passed. All five generated covers were inspected. Native replay inspection was interrupted by repeated live state-change errors while the app was being used; final in-app layout and full size matrix remain unverified. Nothing was published.

### Review journey and separate Moments panel

Kept the Notes & Moments project tab name and the existing Notes editor. The count pill above Notes now opens a separate themed Moments dialog. After native feedback, replaced the initial expanded editing cards with compact timestamp/note rows, one Review action and a subtle Add control. Clicking a timestamp plays or pauses that moment; clicking the note opens its editor. Resolution, decision type, Compare and removal live in the row menu; resolved history lives in the panel menu. Menus use the shared overlay coordinator and render outside scrolling lists.

Review opens directly on its saved queue item, includes open moments, provides bounded listening context and looping, advances atomically after a decision and counts decisions instead of visits. Resolve and Keep open are the main actions. Skip, follow-up, timing and export sit in the options menu; removed the redundant Previous/Next footer. A focused completion view returns to the Moments list filtered to open current-version moments. Added final-decision Undo, revision checks against later edits, resume persistence, missing/stale/timing recovery, empty-session normalization, passage-preserving follow-ups and decision-based Markdown summaries.

Validation: release metadata check, frontend build, all 75 JavaScript tests and all 60 Rust tests passed. The final macOS QA debug bundle built successfully and was launched from this checkout. Native checks confirmed direct Review entry, Resolve to completion, Undo reopening the last item, Pause/Continue restoring the same item, preservation of the Notes & Moments name, removal of embedded Moments from Notes, and expansion into its separate themed dialog. The temporary Keep-to-Change QA edit was restored after the Resolve/Undo check. The final simplified Review console and advancing playback position were observed in the relaunched app. Full final row-menu/history/Compare round trips, every appearance/window-size combination and audible playback quality were not independently verified; native automation was intermittently interrupted by live app state changes. No release, tag or publication was created.

### Explicit moment types and continuous Review playback

Removed the quick-capture path's hard-coded Question state. Keyboard/player/Listen capture now uses the shared composer, which requires choosing Keep, Change, Question or Idea; note text is optional. Provider captures preserve the existing native createMoment command. Review now begins at the captured timestamp and plays to the track end. Only explicit Loop constrains a marked passage; point looping returns to the captured timestamp at track end.

Frontend build and all 75 JavaScript tests passed, including track-end continuation, passage-loop and duration-clamping assertions. QA debug bundle rebuilt and launched after quitting the previous process through its native app menu. Final post-launch UI automation timed out; creation round trips and audible playback were not independently verified. No release published.

### Moments consistency pass

Moved each Moments row's Remove control out of its overflow menu into a separate trash button, keeping the existing confirmation flow. Review Loop is disabled unless the moment has a valid explicit end within this version; loop state clears when switching moments or losing a valid passage. Pausing Review resets both the audio position and waveform to the captured timestamp, so the next Play restarts there. Continuous playback remains unchanged when Loop is off.

Placed Moments, Queue and overflow on one aligned rail below the Review heading, while retaining the dialog X in its corner. Wrapped Note/Optional and End/Optional passage in inline label rows. Updated the empty Review copy to match reviewing all open moment types.

Frontend build, all 77 JavaScript tests and git diff whitespace checks passed. Added tests for invalid/missing loop ends and pause resetting audio/playhead to the exact captured millisecond. macOS QA debug bundle rebuilt successfully. Interactive UI inspection was unavailable this turn; no new visual or audible verification is claimed. Nothing published.

### Alpha 6 commit preparation and release-card preview

Updated the compact What's New summary and Moments & Review highlight while retaining the approved welcome copy and five-highlight layout. Added a small static Moments panel beneath the Compare preview: timestamped rows, subtle Change/Keep colors and a quiet Review badge. The preview contains no playback or generated audio. Final release metadata/frontend/77-JavaScript/60-Rust verification passed; the frontend build passed again after adding the preview. Strengthened the follow-up test to exercise the existing parent-copy trigger and made passage copying replace that inherited row, avoiding a unique-key error when saving follow-ups. No release workflow dispatched.

### Project material refresh

Preserved the existing project layout, dimensions, track order, controls and metadata. Added a scoped project stylesheet with accent-derived glass, inner rims and subtle depth for Play/Add tracks/menu controls, softer inset separators, rounded hover surfaces, clearer current/search/selection states, refined text weights, tab highlights and reduced-motion overrides. No fixed blue/purple surface colors or per-row backdrop filters are used. Track-scoped Notes now says “with this track” while project Notes retains its existing placeholder.

Frontend build and 77 JavaScript tests passed. Checked all material tokens across seven built-in themes and a custom accent; base text contrast ranged from 12.10 to 16.67 and primary button accent/foreground contrast from 6.38 to 9.47 (custom: 8.18). These are token checks, not a full rendered contrast audit. An isolated preview of the actual ProjectView was attempted in a temporary headless browser, but the display connection failed and no screenshot was produced; full visual/theme/size verification remains pending. QA bundle rebuilt, previous process restarted and the new process verified running. No release published.
