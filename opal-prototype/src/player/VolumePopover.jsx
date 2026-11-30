import { useEffect, useRef } from "react";
import { SpeakerHigh, SpeakerX } from "@phosphor-icons/react";
import { useOverlayLayer } from "../useOverlayLayer.js";

export function VolumePopover({ volume, muted, onChange, onToggleMute, onClose, className = "", initialFocus = true }) {
  const popoverRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useOverlayLayer({ elementRef: popoverRef, trapFocus: true, initialFocus, onEscape: () => onCloseRef.current() });
  useEffect(() => {
    function handlePointerDown(event) {
      if (!popoverRef.current?.contains(event.target) && !event.target.closest?.(".volume-button, [data-volume-trigger]")) onCloseRef.current();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, []);
  const volumeValue = muted ? 0 : Math.max(0, Math.min(100, Number(volume) || 0));
  return (
    <div ref={popoverRef} className={["volume-popover", className].filter(Boolean).join(" ")} role="dialog" aria-label="Volume control">
      <div className="volume-slider" style={{ "--volume-level": `${volumeValue}%` }}>
        <span className="volume-slider-rail" aria-hidden="true" />
        <span className="volume-slider-fill" aria-hidden="true" />
        <span className="volume-slider-thumb" aria-hidden="true" />
        <input className="volume-slider-input" aria-label="Volume" type="range" min="0" max="100" step="any" value={volumeValue} onChange={onChange} />
      </div>
      <button type="button" className="volume-mute" onClick={onToggleMute} aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute" : "Mute"}>
        {muted ? <SpeakerX size={20} /> : <SpeakerHigh size={20} />}
      </button>
    </div>
  );
}
