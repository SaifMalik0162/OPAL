import { useEffect, useRef } from "react";

export function WaveformLayer({ bars, active = false }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const draw = () => {
      const bounds = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(bounds.width * ratio));
      canvas.height = Math.max(1, Math.round(bounds.height * ratio));
      const context = canvas.getContext("2d");
      if (!context || !bars.length || !bounds.width) return;
      const colors = getComputedStyle(canvas);
      const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
      gradient.addColorStop(0, colors.color);
      gradient.addColorStop(1, colors.borderTopColor);
      context.fillStyle = gradient;
      // Draw every mark at a whole physical pixel, with the same physical width.
      // Fractional CSS zoom otherwise gives neighboring bars different opacity.
      const zoom = bounds.width / (canvas.clientWidth || bounds.width);
      const barWidth = Math.max(1, Math.min(Math.round(ratio * zoom), Math.floor(canvas.width / bars.length / 2)));
      bars.forEach((height, index) => {
        const x = Math.round((index + 0.5) * canvas.width / bars.length - barWidth / 2);
        const barHeight = Math.max(1, Math.round(height / 100 * canvas.height));
        context.fillRect(x, Math.round((canvas.height - barHeight) / 2), barWidth, barHeight);
      });
    };
    draw();
    const resize = new ResizeObserver(draw);
    resize.observe(canvas);
    // Zoom can change without changing the canvas's unscaled layout size.
    window.addEventListener("resize", draw);
    const appearance = new MutationObserver(draw);
    appearance.observe(document.documentElement, { attributes: true });
    return () => {
      resize.disconnect();
      appearance.disconnect();
      window.removeEventListener("resize", draw);
    };
  }, [bars]);

  return <div className={`waveform-layer waveform-layer-${active ? "active" : "muted"}`} aria-hidden="true"><canvas ref={canvasRef} /></div>;
}
