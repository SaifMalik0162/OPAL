export const DEFAULT_COVER_ARTWORK = "/artwork/opal-default-cover.png";

const presetFilters = {
  opal: "brightness(1)",
  lavender: "hue-rotate(36deg) saturate(.68) brightness(1.12)",
  "deep-plum": "hue-rotate(59deg) saturate(1.12) brightness(.88)",
  burgundy: "hue-rotate(116deg) saturate(1.18) brightness(.93)",
  jade: "hue-rotate(-76deg) saturate(.88) brightness(.97)",
  cream: "grayscale(1) sepia(.42) saturate(.85) brightness(1.11)",
  obsidian: "grayscale(1) brightness(.91) contrast(1.08)",
};

export function defaultCoverFilter(themeId, accent) {
  if (themeId !== "custom") return presetFilters[themeId] ?? presetFilters.opal;
  if (!/^#[0-9a-f]{6}$/i.test(accent ?? "")) return presetFilters.obsidian;

  const [red, green, blue] = [1, 3, 5].map((offset) => Number.parseInt(accent.slice(offset, offset + 2), 16) / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const chroma = max - min;
  if (chroma < .06) return presetFilters.obsidian;

  let sector;
  if (max === red) sector = (green - blue) / chroma;
  else if (max === green) sector = 2 + (blue - red) / chroma;
  else sector = 4 + (red - green) / chroma;

  // Sepia supplies a warm base. Rotate it to the chosen accent while retaining luminance and detail.
  const hue = Math.round(((sector * 60 + 360) % 360) - 39);
  const saturation = (.58 + Math.min(chroma, .8) * 1.5).toFixed(2);
  return `grayscale(1) sepia(.7) hue-rotate(${hue}deg) saturate(${saturation})`;
}
