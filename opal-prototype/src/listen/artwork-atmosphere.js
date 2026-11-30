const paletteCache = new Map();
const MAX_PALETTE_CACHE = 80;
const SAMPLE_SIZE = 18;

function bandColor(pixels, width, height, startRatio, endRatio) {
  const startY = Math.floor(height * startRatio);
  const endY = Math.max(startY + 1, Math.ceil(height * endRatio));
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let y = startY; y < Math.min(height, endY); y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const alpha = pixels[index + 3] / 255;
      if (alpha < 0.08) continue;
      const r = pixels[index];
      const g = pixels[index + 1];
      const b = pixels[index + 2];
      // Give strong colors more influence than shadows and neutral backgrounds.
      const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      const weight = alpha * (.25 + 4 * chroma * chroma);
      red += r * weight;
      green += g * weight;
      blue += b * weight;
      count += weight;
    }
  }
  if (!count) return null;
  const channels = [red, green, blue].map((value) => Math.round(value / count));
  return `rgb(${channels.join(" ")})`;
}

export function paletteFromArtworkPixels(pixels, width, height) {
  if (!pixels || !width || !height || pixels.length < width * height * 4) return null;
  const palette = {
    top: bandColor(pixels, width, height, 0, 1 / 3),
    middle: bandColor(pixels, width, height, 1 / 3, 2 / 3),
    bottom: bandColor(pixels, width, height, 2 / 3, 1),
  };
  return Object.values(palette).every(Boolean) ? palette : null;
}

function loadArtworkPalette(source) {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    let sampled = false;
    const sample = () => {
      if (sampled) return;
      sampled = true;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = SAMPLE_SIZE;
        canvas.height = SAMPLE_SIZE;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return resolve(null);
        context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        resolve(paletteFromArtworkPixels(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data, SAMPLE_SIZE, SAMPLE_SIZE));
      } catch {
        // Tainted, unavailable, or unusual image sources use the theme fallback.
        resolve(null);
      }
    };
    image.onload = sample;
    image.onerror = () => resolve(null);
    image.src = source;
    if (image.complete && image.naturalWidth) sample();
  });
}

export function getArtworkAtmosphere(source) {
  if (!source || typeof Image === "undefined" || typeof document === "undefined") return Promise.resolve(null);
  if (paletteCache.has(source)) return paletteCache.get(source);
  const palette = loadArtworkPalette(source);
  paletteCache.set(source, palette);
  if (paletteCache.size > MAX_PALETTE_CACHE) paletteCache.delete(paletteCache.keys().next().value);
  return palette;
}
