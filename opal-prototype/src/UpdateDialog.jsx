import React, { useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, Check, CircleNotch, CloudCheck, X } from "@phosphor-icons/react";
import { useOverlayLayer } from "./useOverlayLayer.js";
import "./update-dialog.css";

function versionLabel(version) {
  const alpha = /^\d+\.\d+\.\d+-alpha\.(.+)$/.exec(version ?? "");
  return alpha ? `Alpha ${alpha[1]}` : `Version ${version}`;
}

export function UpdateDialog({ update, appVersion, status, progress, error, busy, onCheck, onInstall, onClose, preview = false }) {
  const layerRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const installing = status === "downloading" || status === "installing";
  const checking = status === "checking";
  const noUpdate = status === "current";
  const installed = status === "installed";
  const message = update?.body?.trim() || "A new OPAL build is ready with refinements and fixes.";
  useOverlayLayer({ elementRef: layerRef, modal: true, trapFocus: true, onEscape: () => { if (!installing) onCloseRef.current(); } });

  if (typeof document === "undefined") return null;
  return createPortal((
    <div ref={layerRef} data-overlay-layer className="modal-backdrop update-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !installing) onClose(); }}>
      <section className="update-dialog glass" role="dialog" aria-modal="true" aria-labelledby="update-title">
        {!installing && <button className="modal-close" type="button" onClick={onClose} aria-label="Close update window"><X size={18} /></button>}
        <header className="update-card-header">
          <div className="update-dialog-mark" aria-hidden="true">{installed ? <Check size={19} /> : <CloudCheck size={19} />}</div>
          <div><span className="eyebrow">{preview ? "OPAL · UPDATE PREVIEW" : installed ? "OPAL · UPDATE INSTALLED" : update ? "OPAL · UPDATE AVAILABLE" : "OPAL · SOFTWARE UPDATE"}</span>
          <h2 id="update-title">{update ? versionLabel(update.version) : "Software update"}</h2></div>
        </header>
        {update ? <>
          <div className="update-version-line"><span>{installed ? "Ready to restart" : installing ? "Updating OPAL" : "Ready to install"}</span><span title={appVersion}>Current · {versionLabel(appVersion)}</span></div>
          <p className="update-release-notes">{message}</p>
        </> : <p className="update-release-notes">{noUpdate ? "You’re already on the latest OPAL alpha." : checking ? "Checking the alpha channel…" : "Check the OPAL alpha channel for the latest release."}</p>}
        {busy && update && !installing && <p className="update-prerequisite" role="status">Finish the active import, backup, or restore first. The update will stay ready.</p>}
        {error && <p className="update-error" role="alert">{error}</p>}
        {installing && <div className="update-progress" role="status"><CircleNotch className="spin" size={17} /><span>{status === "installing" ? "Preparing your update…" : progress.total > 0 ? `Downloading the signed update · ${Math.min(100, Math.round((progress.received / progress.total) * 100))}%` : "Downloading the signed update…"}</span></div>}
        <div className="update-dialog-actions">
          {update ? <button className="button button-primary" type="button" onClick={onInstall} disabled={preview || installing || busy || installed}><ArrowDown size={16} />{installed ? "Installed" : busy ? "Finish library activity first" : status === "error" ? "Try again" : "Install update"}</button> : <button className="button button-primary" type="button" onClick={onCheck} disabled={checking}><CloudCheck size={16} />{checking ? "Checking…" : status === "error" ? "Try checking again" : "Check for updates"}</button>}
          {!installing && !installed && <button className="button button-ghost" type="button" onClick={onClose}>Later</button>}
          {installed && <button className="button button-ghost" type="button" onClick={onClose}>Done</button>}
        </div>
        <p className="update-footnote">{preview ? "Development preview · installation is disabled." : "OPAL restarts to update. Your library stays on this device."}</p>
      </section>
    </div>
  ), document.body);
}
