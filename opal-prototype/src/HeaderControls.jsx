import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CaretDown, Check, ClockCounterClockwise, CalendarBlank, SortAscending, SortDescending, ListNumbers, Cards, SquaresFour, UserCircle, CloudCheck, LockKey, SignIn, CaretRight, X } from "@phosphor-icons/react";
import { useOverlayLayer } from "./useOverlayLayer.js";

export function HeaderLayoutSwitch({ layout, onChange, returnLayout = "carousel" }) {
  const groupRef = useRef(null);
  const capsuleRef = useRef(null);
  const animationRef = useRef(null);
  const previousRef = useRef(null);
  const isProject = layout === "project";
  const [revealed, setRevealed] = useState(false);
  const showChoices = !isProject || revealed;
  const capsuleLayout = isProject && revealed ? returnLayout : layout;
  useEffect(() => { if (!isProject) setRevealed(false); }, [isProject]);

  useLayoutEffect(() => {
    const updateCapsule = (animate = false) => {
      const capsule = capsuleRef.current;
      const target = groupRef.current?.querySelector(`[data-mode="${capsuleLayout}"]`);
      if (!capsule || !target) {
        animationRef.current?.cancel();
        previousRef.current = null;
        return;
      }
      const next = { left: target.offsetLeft, width: target.offsetWidth };
      if (!animate && previousRef.current?.left === next.left && previousRef.current?.width === next.width) return;
      // Sample the in-flight capsule before cancelling, so quick reversals stay continuous.
      const current = previousRef.current ? {
        left: Number.parseFloat(getComputedStyle(capsule).transform.split(",")[4]) || previousRef.current.left,
        width: Number.parseFloat(getComputedStyle(capsule).width),
      } : next;
      animationRef.current?.cancel();
      capsule.style.transform = `translateX(${next.left}px)`;
      capsule.style.width = `${next.width}px`;
      if (animate && previousRef.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const maxWidth = groupRef.current.clientWidth - 6;
        const middleWidth = Math.min(Math.max(current.width, next.width) + 10, maxWidth);
        const middleCenter = (current.left + current.width / 2 + next.left + next.width / 2) / 2;
        const middleLeft = Math.max(3, Math.min(middleCenter - middleWidth / 2, groupRef.current.clientWidth - 3 - middleWidth));
        animationRef.current = capsule.animate([
          { transform: `translateX(${current.left}px) scaleY(1)`, width: `${current.width}px` },
          { transform: `translateX(${middleLeft}px) scaleY(.96)`, width: `${middleWidth}px`, offset: .45 },
          { transform: `translateX(${next.left}px) scaleY(1)`, width: `${next.width}px` },
        ], { duration: 390, easing: "cubic-bezier(.22,.8,.26,1)" });
      }
      previousRef.current = next;
    };
    updateCapsule(true);
    const observer = new ResizeObserver(() => updateCapsule());
    if (groupRef.current) observer.observe(groupRef.current);
    return () => observer.disconnect();
  }, [capsuleLayout]);

  useLayoutEffect(() => () => animationRef.current?.cancel(), []);

  return <div ref={groupRef} className="top-navigation" data-layout={layout} data-revealed={isProject && revealed ? "true" : undefined} role="group" aria-label={isProject ? "Project view. Choose a library view" : "Library layout"}
    tabIndex={isProject ? 0 : undefined}
    onPointerEnter={() => { if (isProject) setRevealed(true); }}
    onPointerLeave={() => { if (!groupRef.current?.contains(document.activeElement) || !document.activeElement?.matches(":focus-visible")) setRevealed(false); }}
    onFocusCapture={() => { if (isProject) setRevealed(true); }}
    onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) setRevealed(false); }}
    onKeyDown={(event) => {
      if (!isProject || event.target !== event.currentTarget) return;
      const mode = event.key === "ArrowLeft" ? "carousel" : event.key === "ArrowRight" ? "grid" : ["Enter", " "].includes(event.key) ? returnLayout : null;
      if (mode) { event.preventDefault(); groupRef.current?.querySelector(`[data-mode="${mode}"]`)?.focus(); }
    }}>
    <span ref={capsuleRef} className="header-layout-capsule" aria-hidden="true" />
    {[{ mode: "carousel", label: "Carousel", Icon: Cards }, { mode: "grid", label: "Grid", Icon: SquaresFour }].map(({ mode, label, Icon }) =>
      <button key={mode} data-mode={mode} type="button" className={`header-layout-option${capsuleLayout === mode ? " is-active" : ""}`} aria-pressed={isProject ? undefined : layout === mode} aria-label={isProject ? `Return to ${label}` : label} aria-hidden={!showChoices || undefined} tabIndex={showChoices ? 0 : -1} onClick={() => onChange(mode)}><Icon size={18} aria-hidden="true" /><span>{label}</span></button>
    )}
    <span data-mode="project" className="header-project-state" aria-hidden={!isProject || revealed}>Project</span>
  </div>;
}


const SORT_OPTIONS = [
  { value: "updated", label: "Recently updated", Icon: ClockCounterClockwise },
  { value: "newest", label: "Newest", Icon: CalendarBlank },
  { value: "alphabetical", label: "A–Z", Icon: SortAscending },
];

const TRACK_SORT_OPTIONS = [
  { value: "manual", label: "Manual", Icon: ListNumbers },
  { value: "alphabetical", label: "Alphabetical", Icon: SortAscending },
  { value: "fileCreated", label: "Date created", Icon: CalendarBlank },
  { value: "fileModified", label: "Date modified", Icon: ClockCounterClockwise },
];

export function HeaderSort({ mode, onChange, hidden, scope = "projects", direction = "asc", onDirectionChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const trackScope = scope === "tracks";
  const options = trackScope ? TRACK_SORT_OPTIONS : SORT_OPTIONS;
  const selected = options.find((option) => option.value === mode) ?? options[0];
  const directions = mode === "alphabetical"
    ? [{ value: "asc", label: "A–Z", Icon: SortAscending }, { value: "desc", label: "Z–A", Icon: SortDescending }]
    : [{ value: "asc", label: "Oldest first", Icon: SortAscending }, { value: "desc", label: "Newest first", Icon: SortDescending }];
  const directionOptions = trackScope && mode !== "manual" && onDirectionChange ? directions : [];
  const label = `Sort ${scope}: ${selected.label}${directionOptions.length ? ` · ${directions.find((option) => option.value === direction)?.label}` : ""}`;
  const visible = open && !hidden;
  useOverlayLayer({ active: visible, elementRef: menuRef, onEscape: () => setOpen(false), getInitialFocus: () => menuRef.current?.querySelector('[aria-checked="true"]') });

  useEffect(() => {
    setOpen(false);
  }, [hidden, scope]);
  useEffect(() => {
    if (!visible) return;
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [visible]);

  return <div ref={rootRef} className={`header-sort${hidden ? " is-placeholder" : ""}`} aria-hidden={hidden || undefined} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" className="header-sort-trigger" aria-label={label} aria-haspopup="menu" aria-expanded={visible} aria-controls={visible ? menuId : undefined} disabled={hidden} onPointerDown={(event) => {
      // Keep the menu focused until click toggles it, including WebKit's unfocusable button clicks.
      if (visible && event.button === 0) event.preventDefault();
    }} onClick={() => setOpen((current) => !current)} onKeyDown={(event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); }
    }} title={label}><SortAscending className="header-sort-icon" size={19} aria-hidden="true" /><span>{selected.label}</span><CaretDown size={12} aria-hidden="true" /></button>
    {visible && <div ref={menuRef} id={menuId} className="header-sort-menu" role="menu" aria-label={trackScope ? "Sort project tracks" : "Sort projects"} data-popover onKeyDown={(event) => {
      const items = [...menuRef.current.querySelectorAll('[role="menuitemradio"]')];
      const index = items.indexOf(document.activeElement);
      let next;
      if (event.key === "ArrowDown") next = (index + 1) % items.length;
      if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = items.length - 1;
      if (next !== undefined) { event.preventDefault(); event.stopPropagation(); items[next].focus(); }
    }}>
      <div role="group" aria-label={trackScope ? "Track order" : "Project order"}>
      {options.map(({ value, label, Icon }) => <button key={value} type="button" role="menuitemradio" aria-checked={mode === value} tabIndex={mode === value ? 0 : -1} onClick={() => { onChange(value); setOpen(false); }}><Icon size={15} aria-hidden="true" /><span>{label}</span><Check className="header-sort-check" size={13} aria-hidden="true" /></button>)}
      </div>
      {directionOptions.length > 0 && <div role="group" aria-label="Sort direction" className="header-sort-directions">
        {directionOptions.map(({ value, label, Icon }) => <button key={value} type="button" role="menuitemradio" aria-checked={direction === value} tabIndex={direction === value ? 0 : -1} onClick={() => { onDirectionChange(value); setOpen(false); }}><Icon size={15} aria-hidden="true" /><span>{label}</span><Check className="header-sort-check" size={13} aria-hidden="true" /></button>)}
      </div>}
    </div>}
  </div>;
}


export function AccountPopover({ onClose }) {
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useOverlayLayer({ elementRef: panelRef, trapFocus: true, onEscape: () => onCloseRef.current() });
  useEffect(() => {
    const closeOutside = (event) => {
      if (!panelRef.current?.contains(event.target) && !event.target.closest?.(".header-account")) onCloseRef.current();
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  return <div ref={panelRef} className="account-popover" data-popover role="dialog" aria-label="Account preview" aria-describedby="account-preview-notice">
    <div className="profile-heading"><h2>Account</h2><span className="account-wip-pill">WIP</span><button type="button" className="popover-close" onClick={onClose} aria-label="Close account"><X size={14} /></button></div>
    <div className="account-identity"><span className="account-avatar"><UserCircle size={34} weight="light" aria-hidden="true" /></span><div><strong>Your space in OPAL</strong><span>Not signed in</span></div></div>
    <p id="account-preview-notice" className="account-preview-notice">Work in progress. Accounts aren’t available yet.</p>
    <div className="account-preview-actions" aria-label="Upcoming account features">
      {[{ label: "Profile", detail: "Name, photo & username", Icon: UserCircle }, { label: "Account & security", detail: "Email & sign-in methods", Icon: LockKey }, { label: "Sync & storage", detail: "Your library across devices", Icon: CloudCheck }].map(({ label, detail, Icon }) => <button type="button" key={label} disabled><Icon size={16} aria-hidden="true" /><span><strong>{label}</strong><small>{detail}</small></span><CaretRight size={12} aria-hidden="true" /></button>)}
    </div>
    <div className="account-preview-footer"><button type="button" disabled><SignIn size={15} aria-hidden="true" /><span>Sign in or create account</span></button><span>Your library stays on this device.</span></div>
  </div>;
}
