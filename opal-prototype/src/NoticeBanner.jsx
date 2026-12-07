import { useEffect, useState } from "react";
import { X } from "@phosphor-icons/react";

export function NoticeBanner({ message, onDismiss }) {
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setClosing(true), 6000);
    return () => window.clearTimeout(timeout);
  }, []);

  useEffect(() => {
    if (!closing) return undefined;
    // Fallback also dismisses the notice when animations are disabled.
    const timeout = window.setTimeout(onDismiss, 260);
    return () => window.clearTimeout(timeout);
  }, [closing, onDismiss]);

  return <div
    className={`notice-banner${closing ? " is-closing" : ""}`}
    role="status"
    onAnimationEnd={(event) => {
      if (event.target === event.currentTarget && event.animationName === "notice-banner-exit") onDismiss();
    }}
  >
    <span>{message}</span>
    <button type="button" onClick={() => setClosing(true)} disabled={closing} aria-label="Dismiss message"><X size={14} /></button>
  </div>;
}
