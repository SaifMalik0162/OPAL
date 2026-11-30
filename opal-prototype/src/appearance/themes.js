import { defaultCoverFilter } from "./default-cover.js";

export const THEMES = Object.freeze([
  {
    id: "opal",
    label: "OPAL",
    scheme: "dark",
    colors: {
      canvas: "#192746",
      background: "linear-gradient(112deg, #243353 0%, #3b496f 52%, #596687 100%)",
      glowTop: "rgba(182, 197, 231, .3)",
      glowBottom: "rgba(148, 165, 206, .4)",
      nightSoft: "#25385d",
      plum: "#304974",
      plumLight: "#8498c4",
      text: "#f3f7ff",
      plumCopy: "#dce6ff",
      muted: "rgba(222, 231, 252, .74)",
      accent: "#bdc9ef",
      accentBright: "#e1e9ff",
      accentForeground: "#192746",
      glass: "rgba(216, 228, 255, .13)",
      glassStrong: "rgba(30, 47, 79, .94)",
      playerSurface: "linear-gradient(110deg, rgba(105, 130, 179, .40), rgba(178, 191, 228, .28))",
      line: "rgba(224, 234, 255, .2)",
      shadow: "0 26px 80px rgba(7, 14, 31, .32), 0 4px 18px rgba(7, 14, 31, .16)",
      surfaceDeep: "rgba(18, 31, 57, .94)",
      surfaceRaised: "rgba(39, 57, 91, .7)",
      surfaceGlass: "rgba(212, 226, 255, .13)",
      surfaceLine: "rgba(229, 237, 255, .2)",
      overlayInk: "#e6eeff",
      insetInk: "#0e1a31",
      dangerText: "#f6c8d3",
      successText: "#b9e7c0",
      warningText: "#f1dfad",
      appOverlay: "linear-gradient(120deg, rgba(10, 19, 39, .22), rgba(22, 37, 67, .04) 48%, rgba(26, 31, 58, .18))",
    },
  },
  {
    id: "lavender",
    label: "Lavender",
    scheme: "light",
    colors: {
      canvas: "#e8ddf2",
      background: "linear-gradient(112deg, #f1ebfa 0%, #e4d8f1 52%, #d6c5ea 100%)",
      glowTop: "rgba(255, 255, 255, .5)",
      glowBottom: "rgba(108, 78, 139, .12)",
      nightSoft: "#e4d9ed",
      plum: "#d5c9e2",
      plumLight: "#826aa0",
      text: "#281d3a",
      muted: "#56456a",
      accent: "#67468f",
      accentBright: "#67468f",
      accentForeground: "#ffffff",
      glass: "rgba(255, 255, 255, .58)",
      glassStrong: "rgba(247, 241, 251, .97)",
      playerSurface: "linear-gradient(110deg, rgba(255, 255, 255, .83), rgba(239, 229, 248, .88))",
      line: "rgba(60, 39, 78, .17)",
      shadow: "0 26px 80px rgba(48, 32, 64, .14), 0 4px 18px rgba(48, 32, 64, .08)",
      surfaceDeep: "rgba(248, 243, 252, .98)",
      surfaceRaised: "rgba(255, 255, 255, .72)",
      surfaceGlass: "rgba(255, 255, 255, .48)",
      surfaceLine: "rgba(60, 39, 78, .17)",
      overlayInk: "#281d3a",
      insetInk: "#e4d9ed",
      dangerText: "#8f3d50",
      successText: "#356f4a",
      warningText: "#765517",
      appOverlay: "linear-gradient(120deg, rgba(68, 47, 88, .06), transparent 48%, rgba(68, 47, 88, .04))",
    },
  },
  {
    id: "deep-plum",
    label: "Deep Plum",
    scheme: "dark",
    colors: {
      canvas: "#1f142e",
      background: "linear-gradient(112deg, #1f142e 0%, #382345 52%, #503460 100%)",
      glowTop: "rgba(217, 185, 241, .22)",
      glowBottom: "rgba(40, 19, 53, .42)",
      nightSoft: "#342442",
      plum: "#483157",
      plumLight: "#bd9bd2",
      text: "#f7effa",
      muted: "#cdbdd8",
      accent: "#d9b9f1",
      accentBright: "#ead6f7",
      accentForeground: "#291a38",
      glass: "rgba(219, 190, 238, .13)",
      glassStrong: "rgba(40, 25, 54, .95)",
      playerSurface: "linear-gradient(110deg, rgba(44, 28, 57, .92), rgba(83, 53, 100, .8))",
      line: "rgba(239, 220, 250, .2)",
      shadow: "0 26px 80px rgba(12, 5, 18, .36), 0 4px 18px rgba(12, 5, 18, .2)",
      surfaceDeep: "rgba(27, 17, 39, .95)",
      surfaceRaised: "rgba(69, 45, 84, .72)",
      surfaceGlass: "rgba(219, 190, 238, .13)",
      surfaceLine: "rgba(239, 220, 250, .2)",
      overlayInk: "#f1e6f8",
      insetInk: "#140d1d",
      dangerText: "#f0b6c2",
      successText: "#b9e7c0",
      warningText: "#f1dfad",
      appOverlay: "linear-gradient(120deg, rgba(9, 4, 14, .22), rgba(24, 13, 34, .04) 48%, rgba(12, 7, 19, .18))",
    },
  },
  {
    id: "burgundy",
    label: "Burgundy",
    scheme: "dark",
    colors: {
      canvas: "#281419",
      background: "linear-gradient(112deg, #281419 0%, #48212c 52%, #693545 100%)",
      glowTop: "rgba(231, 178, 185, .2)",
      glowBottom: "rgba(62, 15, 29, .44)",
      nightSoft: "#3b2029",
      plum: "#542d39",
      plumLight: "#c18e9c",
      text: "#fff3ee",
      plumCopy: "#edcfd1",
      muted: "#d5b9bd",
      accent: "#e5b6bd",
      accentBright: "#f7d8d8",
      accentForeground: "#321820",
      glass: "rgba(237, 194, 199, .12)",
      glassStrong: "rgba(52, 25, 34, .96)",
      playerSurface: "linear-gradient(110deg, rgba(61, 29, 40, .94), rgba(103, 51, 66, .84))",
      line: "rgba(249, 219, 218, .19)",
      shadow: "0 26px 80px rgba(20, 5, 10, .38), 0 4px 18px rgba(20, 5, 10, .2)",
      surfaceDeep: "rgba(34, 16, 23, .96)",
      surfaceRaised: "rgba(81, 41, 54, .74)",
      surfaceGlass: "rgba(237, 194, 199, .12)",
      surfaceLine: "rgba(249, 219, 218, .19)",
      overlayInk: "#f8e5e1",
      insetInk: "#190b11",
      dangerText: "#ffb5ac",
      successText: "#b9e7c0",
      warningText: "#f1dfad",
      appOverlay: "linear-gradient(120deg, rgba(23, 6, 13, .22), rgba(48, 19, 29, .04) 48%, rgba(28, 9, 18, .18))",
    },
  },
  {
    id: "jade",
    label: "Jade",
    scheme: "dark",
    colors: {
      canvas: "#142a25",
      background: "linear-gradient(112deg, #142a25 0%, #254237 52%, #365749 100%)",
      glowTop: "rgba(178, 223, 198, .2)",
      glowBottom: "rgba(12, 42, 32, .44)",
      nightSoft: "#203b31",
      plum: "#2d4b3e",
      plumLight: "#87b59e",
      text: "#f0f8f1",
      plumCopy: "#d3e8da",
      muted: "#c3d8ce",
      accent: "#afd9c6",
      accentBright: "#d7f0e2",
      accentForeground: "#152d24",
      glass: "rgba(195, 232, 212, .12)",
      glassStrong: "rgba(25, 49, 40, .96)",
      playerSurface: "linear-gradient(110deg, rgba(30, 57, 46, .94), rgba(53, 86, 69, .84))",
      line: "rgba(218, 244, 227, .19)",
      shadow: "0 26px 80px rgba(4, 19, 13, .38), 0 4px 18px rgba(4, 19, 13, .2)",
      surfaceDeep: "rgba(16, 34, 28, .96)",
      surfaceRaised: "rgba(39, 68, 54, .74)",
      surfaceGlass: "rgba(195, 232, 212, .12)",
      surfaceLine: "rgba(218, 244, 227, .19)",
      overlayInk: "#e2f2e7",
      insetInk: "#0a1c15",
      dangerText: "#f4bfc3",
      successText: "#c6e7a8",
      warningText: "#f1dfad",
      appOverlay: "linear-gradient(120deg, rgba(5, 22, 15, .22), rgba(19, 43, 32, .04) 48%, rgba(8, 25, 18, .18))",
    },
  },
  {
    id: "cream",
    label: "Cream",
    scheme: "light",
    colors: {
      canvas: "#f1e7d6",
      background: "linear-gradient(112deg, #fbf4e7 0%, #f0e2cf 52%, #e8d5bd 100%)",
      glowTop: "rgba(255, 255, 255, .52)",
      glowBottom: "rgba(122, 77, 74, .12)",
      nightSoft: "#efe3d2",
      plum: "#e5d3c7",
      plumLight: "#a3797b",
      text: "#31241f",
      muted: "#655347",
      accent: "#805167",
      accentBright: "#805167",
      accentForeground: "#ffffff",
      glass: "rgba(255, 252, 245, .66)",
      glassStrong: "rgba(255, 248, 237, .97)",
      playerSurface: "linear-gradient(110deg, rgba(255, 252, 245, .86), rgba(242, 229, 210, .9))",
      line: "rgba(66, 45, 38, .16)",
      shadow: "0 26px 80px rgba(54, 37, 29, .14), 0 4px 18px rgba(54, 37, 29, .08)",
      surfaceDeep: "rgba(255, 249, 240, .98)",
      surfaceRaised: "rgba(255, 255, 255, .7)",
      surfaceGlass: "rgba(255, 252, 245, .54)",
      surfaceLine: "rgba(66, 45, 38, .16)",
      overlayInk: "#31241f",
      insetInk: "#ebe2d4",
      dangerText: "#8b3542",
      successText: "#356c46",
      warningText: "#795512",
      appOverlay: "linear-gradient(120deg, rgba(77, 52, 37, .06), transparent 48%, rgba(77, 52, 37, .04))",
    },
  },
  {
    id: "obsidian",
    label: "Obsidian",
    scheme: "dark",
    colors: {
      canvas: "#101117",
      accentSurface: "#292734",
      background: "linear-gradient(112deg, #101117 0%, #1b1b27 52%, #262536 100%)",
      glowTop: "rgba(195, 187, 239, .18)",
      glowBottom: "rgba(17, 16, 24, .52)",
      nightSoft: "#24232f",
      plum: "#302e40",
      plumLight: "#a19bbf",
      text: "#f2f0f7",
      muted: "#c2becd",
      accent: "#c3bbef",
      accentBright: "#ddd7fb",
      accentForeground: "#211931",
      glass: "rgba(199, 194, 229, .12)",
      glassStrong: "rgba(28, 27, 38, .96)",
      playerSurface: "linear-gradient(110deg, rgba(32, 31, 44, .96), rgba(55, 52, 72, .86))",
      line: "rgba(225, 221, 243, .19)",
      shadow: "0 26px 80px rgba(0, 0, 0, .48), 0 4px 18px rgba(0, 0, 0, .24)",
      surfaceDeep: "rgba(19, 19, 27, .97)",
      surfaceRaised: "rgba(44, 42, 58, .76)",
      surfaceGlass: "rgba(199, 194, 229, .12)",
      surfaceLine: "rgba(225, 221, 243, .19)",
      overlayInk: "#edeaf5",
      insetInk: "#0a0a10",
      dangerText: "#f0b6c2",
      successText: "#b9e7c0",
      warningText: "#f1dfad",
      appOverlay: "linear-gradient(120deg, rgba(0, 0, 0, .24), transparent 48%, rgba(0, 0, 0, .18))",
    },
  },
]);

export const THEME_BY_ID = Object.freeze(Object.fromEntries(THEMES.map((theme) => [theme.id, theme])));
const FALLBACK_ACCENT = "#C3BBEF";
const CUSTOM_BASE = THEME_BY_ID.obsidian;

function linearize(channel) {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const color = normalizeHexColor(hex) ?? "#000000";
  const red = Number.parseInt(color.slice(1, 3), 16);
  const green = Number.parseInt(color.slice(3, 5), 16);
  const blue = Number.parseInt(color.slice(5, 7), 16);
  return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue);
}

export function normalizeHexColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : null;
}

export function contrastRatio(first, second) {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixHex(hex, target, amount) {
  const start = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16));
  const end = [1, 3, 5].map((index) => Number.parseInt(target.slice(index, index + 2), 16));
  return `#${start.map((channel, index) => Math.round(channel + (end[index] - channel) * amount).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

function ensureAccentContrast(candidate, surface) {
  if (contrastRatio(candidate, surface) >= 3) return candidate;
  const options = [];
  for (const target of ["#FFFFFF", "#000000"]) {
    for (let step = 1; step <= 100; step += 1) {
      const adjusted = mixHex(candidate, target, step / 100);
      if (contrastRatio(adjusted, surface) >= 3) {
        options.push({ color: adjusted, amount: step });
        break;
      }
    }
  }
  options.sort((first, second) => first.amount - second.amount);
  return options[0]?.color ?? FALLBACK_ACCENT;
}

export function accessibleAccentColor(candidate, surface) {
  const normalizedCandidate = normalizeHexColor(candidate) ?? FALLBACK_ACCENT;
  const normalizedSurface = normalizeHexColor(surface) ?? THEME_BY_ID.obsidian.colors.canvas;
  return ensureAccentContrast(normalizedCandidate, normalizedSurface);
}

export function accentForegroundColor(accent) {
  const normalizedAccent = normalizeHexColor(accent) ?? FALLBACK_ACCENT;
  const lightRatio = contrastRatio("#FFFFFF", normalizedAccent);
  const dark = contrastRatio("#211931", normalizedAccent) >= 4.5 ? "#211931" : "#000000";
  return lightRatio >= contrastRatio(dark, normalizedAccent) ? "#FFFFFF" : dark;
}

export function customImageScrim(dim) {
  const normalizedDim = Number.isFinite(dim) ? Math.max(0.2, Math.min(0.7, dim)) : 0.4;
  const effectiveDim = 0.58 + (normalizedDim - 0.2) * 0.24;
  return Math.max(0, (effectiveDim - normalizedDim) / (1 - normalizedDim));
}

export function customPlayerPalette(candidate) {
  const hue = normalizeHexColor(candidate) ?? FALLBACK_ACCENT;
  const base = "#101117";
  const edge = mixHex(base, hue, 0.22);
  const tint = mixHex(base, hue, 0.38);
  const center = mixHex(base, hue, 0.18);
  const accent = accessibleAccentColor(hue, tint);
  const highlight = mixHex(accent, "#FFFFFF", 0.2);
  return {
    "--custom-player-glass": `linear-gradient(112deg, ${rgbaFromHex(edge, 0.91)}, ${rgbaFromHex(tint, 0.87)})`,
    "--custom-player-solid": `linear-gradient(112deg, ${edge}, ${tint})`,
    "--custom-player-center": center,
    "--custom-player-accent": accent,
    "--custom-player-highlight": highlight,
    "--custom-player-ink": accentForegroundColor(highlight),
  };
}

function rgbaFromHex(hex, alpha) {
  const normalized = normalizeHexColor(hex) ?? FALLBACK_ACCENT;
  const red = Number.parseInt(normalized.slice(1, 3), 16);
  const green = Number.parseInt(normalized.slice(3, 5), 16);
  const blue = Number.parseInt(normalized.slice(5, 7), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function variablesForTheme(theme, custom) {
  const colors = theme.colors;
  const accent = custom
    ? accessibleAccentColor(custom.accentOverride ?? custom.suggestedAccent, colors.accentSurface ?? colors.canvas)
    : colors.accent;
  const accentForeground = custom
    ? accentForegroundColor(accent)
    : colors.accentForeground;
  const accentGloss = mixHex(accent, luminance(accentForeground) > luminance(accent) ? "#000000" : "#FFFFFF", 0.19);
  return {
    "--opal-cover-filter": defaultCoverFilter(custom ? "custom" : theme.id, accent),
    "--opal-cover-accent": accent,
    "--night": colors.canvas,
    "--night-soft": colors.nightSoft,
    "--plum": colors.plum,
    "--plum-light": colors.plumLight,
    "--plum-copy": colors.plumCopy ?? colors.muted,
    "--ivory": colors.text,
    "--lavender": accent,
    "--lavender-bright": custom ? mixHex(accent, colors.text, 0.16) : colors.accentBright,
    "--glass": colors.glass,
    "--glass-strong": colors.glassStrong,
    "--player-surface": colors.playerSurface,
    "--line": colors.line,
    "--muted": colors.muted,
    "--shadow": colors.shadow,
    "--surface-deep": colors.surfaceDeep,
    "--surface-raised": colors.surfaceRaised,
    "--surface-glass": colors.surfaceGlass,
    "--surface-line": colors.surfaceLine,
    "--opal-accent": accent,
    "--accent": accent,
    "--opal-accent-bright": custom ? mixHex(accent, colors.text, 0.16) : colors.accentBright,
    "--accent-foreground": accentForeground,
    "--accent-gloss": accentGloss,
    "--text-overlay-ink": colors.overlayInk,
    "--surface-inset-ink": colors.insetInk,
    "--danger-text": colors.dangerText,
    "--success-text": colors.successText,
    "--warning-text": colors.warningText,
    "--app-overlay": colors.appOverlay,
    "--background-gradient": colors.background,
    "--background-glow-top": colors.glowTop,
    "--background-glow-bottom": colors.glowBottom,
    "--accent-wash": rgbaFromHex(accent, 0.16),
    "--accent-outline": rgbaFromHex(accent, 0.48),
    "--accent-pressed": rgbaFromHex(accent, 0.24),
    ...customPlayerPalette(custom?.accentOverride ?? custom?.suggestedAccent),
  };
}

export function applyAppearanceToDocument(appearance, { backgroundUrl = null, allowIncomplete = false } = {}) {
  const root = document.documentElement;
  const isCustom = appearance?.themeId === "custom";
  const canShowCustom = isCustom && (backgroundUrl || allowIncomplete);
  const theme = canShowCustom ? CUSTOM_BASE : THEME_BY_ID[appearance?.themeId] ?? THEME_BY_ID.opal;
  const custom = canShowCustom ? appearance.custom ?? {} : null;
  const themeId = canShowCustom ? "custom" : theme.id;

  root.dataset.appearanceTheme = themeId;
  root.dataset.appearanceScheme = theme.scheme;
  root.style.colorScheme = theme.scheme;
  for (const [name, value] of Object.entries(variablesForTheme(theme, custom))) root.style.setProperty(name, value);

  root.style.setProperty("--appearance-image-position", `${custom?.x ?? 50}% ${custom?.y ?? 50}%`);
  root.style.setProperty("--appearance-image-dim", String(custom?.dim ?? 0.4));
  root.style.setProperty("--appearance-image-blur", `${custom?.blur ?? 8}px`);
  root.style.setProperty("--appearance-image-scrim", String(customImageScrim(custom?.dim ?? 0.4)));
}

export function initializeAppearance(appearance) {
  applyAppearanceToDocument(appearance, { allowIncomplete: appearance?.themeId === "custom" });
}
