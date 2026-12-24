# Welcome artwork color pass

The five existing fictional sample covers were edited with the built-in image_gen tool, visually inspected, and copied into `opal-prototype/public/artwork/welcome/`. These retain the original subjects and compositions, with a cohesive navy, blue, periwinkle and lavender photographic grade. No lettering was added. Existing tracked assets were replaced as requested; the original versions remain in Git history. No music or audio was generated.

## Saved assets and edit instructions

- `corner-store.png`: Keep this exact corner store, framing, trees, power lines, rainy street, window details and analog photographic grain. Regrade the night sky to deep ink blue, the store fluorescence to pearly lavender-blue, and wet pavement reflections to muted periwinkle and lilac. Preserve a small amount of believable warm window light.
- `after-practice.png`: Keep this exact empty basketball gym, hoop, basketball, bleachers, floor markings and framing. Regrade fluorescent lighting and reflected floor highlights toward slate blue, silver lavender and muted periwinkle, with believable natural wood still visible.
- `redline.png`: Keep this exact rainy-window closeup, car rear and framing, water droplets, soft light and analog grain. Shift the dominant red light into cinematic lavender-violet and blue-violet reflected light, retaining dark navy shadows and physically plausible photographic lighting.
- `side-a.png`: Keep this exact cassette, cardboard sleeve, headphones, mixer, jack, framing and analog photographic texture. Regrade the monochrome image into a subtle cool slate-blue photographic duotone, with silver lavender highlights, navy shadows and a muted violet bounce light on the cassette metal.
- `room-tone.png`: Keep this exact translucent curtain, window, folds, city silhouettes and framing. Regrade the daylight into soft natural blue hour with pale lavender and periwinkle reflected light. Preserve believable white fabric, delicate fine texture and realistic photographic contrast.

Each instruction was prefixed with “Edit target: supplied square album-cover photograph.” and followed by “This is an elegant OPAL sample album cover: realistic analog editorial photography, cohesive blue and lavender color language, no lettering, no logo, no frame, no new objects, no illustration, no synthetic holographic shapes. Preserve the original subject and composition. Save a square finished cover.”

## Welcome UI

Stronger upright heading/card typography and a cooler glass frame accompany the artwork. The background uses three large blue/lavender/pearl radial light currents with independent seamless transform cycles, following the player’s movement approach. Content remains still. Reduced motion disables all current animations, and short/narrow window typography remains bounded. Carousel geometry, first-run/update eligibility and replay behavior are unchanged.

All images are 1254 × 1254 RGB PNGs. Frontend build, 77 JavaScript tests and whitespace checks passed. The generated covers were visually inspected; live animation performance and final native layout remain unverified because native UI inspection is unavailable. No release published.

## Visible flow, hierarchy and app arrival follow-up

Reduced the welcome aurora blur from 64px to 24px, restored stronger color opacity, and added distinct blue/lavender/cyan ribbons based on Listen's gradient shapes and transform movement. Their 12/16-second cycles are calmer than Listen's 8/11-second ribbons. A lighter veil preserves the colors while keeping the central copy readable. Increased the spacing between wordmark, carousel, message and CTA; the carousel width now scales with available window height rather than forcing those elements together.

Welcome/What's New now exits through a guarded 340ms dissolve. The main header, stage, sleeves/grid cards and player then settle into place with a short stagger; independent translate preserves existing carousel transforms. A coalesced two-frame handoff prevents a main-app reveal between Welcome and What's New. This entrance runs only after a welcome/release overlay was shown, including replay, not on ordinary launches. Reduced motion bypasses exit delay and shell movement. Closing/unmounting cancels scheduled callbacks.

Frontend build and all 80 JavaScript tests passed, including normal-launch exclusion, dismissal timing, intermediate release-card cancellation, reduced motion and disposal checks. Native debug bundle rebuilt for manual visual review. Final animation feel, frame rate and short-window layout were not independently inspected. No release published.
