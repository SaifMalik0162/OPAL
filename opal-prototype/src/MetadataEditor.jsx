import React, {useState} from "react";
import {Check, X} from "@phosphor-icons/react";
import {DialogFrame} from "./DialogFrame.jsx";
import "./metadata-editor.css";

export function MetadataEditor({kind, title, artist = "", description = "", context, onSave, onClose}) {
  const [name,setName]=useState(title), [credit,setCredit]=useState(artist), [body,setBody]=useState(description);
  const [busy,setBusy]=useState(false), [error,setError]=useState("");
  return <DialogFrame titleId="metadata-editor-title" onClose={()=>!busy && onClose()} className="metadata-editor">
    <button className="metadata-close" type="button" disabled={busy} onClick={onClose} aria-label="Close editor"><X size={18}/></button>
    <span className="eyebrow">{context || "Project details"}</span><h2 id="metadata-editor-title">Edit {kind}</h2>
    <form onSubmit={async e=>{e.preventDefault();setBusy(true);setError("");try{await onSave(name.trim(),credit.trim(),body);onClose();}catch(err){setError(String(err));}finally{setBusy(false);}}}>
      <label className="metadata-field">Name<input autoFocus value={name} onChange={e=>setName(e.target.value)} maxLength={300} required/></label>
      <label className="metadata-field">Artist <span>Optional{kind === "project" ? " · shown on the project card" : ""}</span><input value={credit} onChange={e=>setCredit(e.target.value)} maxLength={200} placeholder="Artist name"/></label>
      {kind === "project" && <label className="metadata-field">Description<textarea value={body} onChange={e=>setBody(e.target.value)} rows={2}/></label>}
      {error && <p className="metadata-error" role="alert">{error}</p>}
      <div className="metadata-editor-actions"><button className="button button-ghost" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button button-primary" type="submit" disabled={busy || !name.trim()}><Check size={16}/>{busy ? "Saving…" : "Save changes"}</button></div>
    </form>
  </DialogFrame>;
}
