# Alpha 5.8 header design QA

Date: 2026-12-11

## Final brief

Final polish: OPAL wordmark restored, shell relaxed to 60px high with 20px group spacing and 16px horizontal padding. The original deep layout switch remains the focus; search/add and sort/profile/settings use matching shallow surfaces. Sort is icon-only with its current selection in the tooltip and menu.

One compact centered glass bar, retaining OPAL's original inset Carousel / Grid switch and sliding capsule. The switch stays on the window centerline. Controls run OPAL, search, plus; Carousel / Grid; sort, profile, settings. The Development badge defaults off and remains available through Settings → Release previews.

Search uses the leading section in place: OPAL fades while the field opens, and plus remains beside the field on desktop. The bar, layout switch, and right-hand actions stay fixed. Profile opens a clearly labeled accounts-coming preview; authentication is outside this pass.

## Source and evidence

- Original glass reference: `/Users/saifm/Desktop/Screenshot 2026-12-11 at 1.36.26 AM.png` (actual supplied filename uses a narrow no-break space before AM).
- User spacing references: the supplied `Screenshot 2026-12-11 at 1.58.25 AM.png` (1300 × 142 pixels) and `Screenshot 2026-12-11 at 1.58.33 AM.png` (1614 × 146 pixels), with the same filename-space convention.
- Final native full views: `../output/alpha-5.8-header/native-balanced-closed.png` and `native-balanced-open.png`, 2480 × 1640 pixels for the 1240 × 820 point window.
- Final focused header: `../output/alpha-5.8-header/native-final-header.png`.
- Combined visual comparison: `../output/alpha-5.8-header/final-header-comparison.png`. The source and native header crops are shown at half their captured pixel dimensions for equal density. This combined image was opened and reviewed.
- Browser focused views: `balanced-closed.jpg` and `balanced-open.jpg` in the same evidence directory, at 1240 × 820 CSS px.

## Findings and iteration history

1. Separate header pills were unified inside one glass shell.
2. User requested the original small layout switch in the center. Its 164px profile, inset, capsule shading and 390ms sliding/stretch animation were preserved.
3. [P2, fixed] Hidden text created a second implicit grid row in the plus button. Icon-only accessible markup and identical 20px SVGs in centered 36px action buttons fixed its vertical alignment.
4. [P2, fixed] Equal flexible wings created a left gap and mirrored search growth. Content-sized groups removed those gaps but moved the switch left of the centerline; the user requested exact centering.
5. Final arrangement moves plus beside search and places profile beside settings. Fixed, populated 206px wings preserve exact centering. Search expands inside the existing leading slot instead of growing either wing.
6. [P2, fixed] An inherited small-screen grid-column rule pushed trailing actions onto a second row at 760px. Explicit automatic placement restored a single centered row; recaptured post-fix evidence showed bar, switch and actions all centered at y=38.

## Final verification

- At 1240 × 820 CSS px, the shell measures 650 × 60px. Its center and the 164px layout switch center both remain at x=620. All control groups share y=44. Both wings measure 206px.
- Search opens within its existing leading wing, replacing the wordmark and add control while active. The shell width, switch position and right-side position stay fixed. Escape restores normal branding and controls. Long queries scroll naturally in the input.
- Sort is icon-only and remains the same width for Recently updated, Newest and A–Z. Its accessible label/title includes the selected mode; menu options show checked state. Browser selection of Newest preserved all measured geometry.
- Matching side rails use a 3% foreground tint, 7% edge, faint separators and restrained hover states. They have no deep inner shadow. Carousel / Grid retains its original deep inset, capsule shading and sliding/stretch animation.
- Browser checks covered 1240 × 820, 760 × 820 and 320 × 800. The final narrow shell measures 296px and keeps all controls inside its bounds. Search, add dialog, sorting, profile preview and layout switching remain accessible. Checked browser console had no errors or warnings.
- Native debug build passed and was reopened with the real library. Playback position was preserved across refresh and playback resumed, verified advancing in the native UI.
- Final native full view: `../output/alpha-5.8-header/native-relaxed-panel.png`, 2480 × 1640 pixels for the 1240 × 820 point window. Focused final crop: `native-relaxed-header.png` in the same directory.
- Final combined comparison: `../output/alpha-5.8-header/relaxed-panel-comparison.png`, showing the approved compact direction and final roomier wordmark version at equal captured density. This image was opened and reviewed. Earlier native source crops are retained in the same evidence directory.
- Typography, OPAL logo, theme palette and interface copy remain grounded in the existing product. The profile panel clearly states accounts are coming; authentication is outside scope. Development badge defaults hidden and stays available under Settings → Release previews.
- Diff whitespace check passed. Windows, physical devices, release distribution, and native window dragging were not exercised in this pass.

No actionable P0/P1/P2 findings remain in the final requested scope.

## Branding spacing refinement

- Increased the desktop logo from 25px to 30px and OPAL wordmark from 14px to 18px; kept the established typography and lockup gap. The existing 25px icon size is retained below 900px where the wordmark is hidden.
- Browser measurement at 1240 × 820: lockup width 98.99px, gap to search rail 19.01px versus the adjacent 20px group gap. Brand, tool rail, layout switch and trailing controls share y=44; switch remains centered at x=620.
- Native debug build and diff whitespace check passed. Reopened the native app, verified the enlarged branding, preserved paused playback position and restored the prior project view.
- Full native proof: `../output/alpha-5.8-header/native-brand-spacing.png` (2480 × 1640 pixels). Focused proof: `native-brand-spacing-header.png`. The before/after `brand-spacing-comparison.png` uses equally sized native header crops at the same density and was opened and compared.
- The user briefly reported a square around the logo, then said it was gone. No logo-asset or rendering workaround was applied for that withdrawn request.

final result: passed
