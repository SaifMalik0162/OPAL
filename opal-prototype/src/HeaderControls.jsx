import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CaretDown, Check, ClockCounterClockwise, CalendarBlank, SortAscending, Cards, SquaresFour } from "@phosphor-icons/react";
import { useOverlayLayer } from "./useOverlayLayer.js";

export function HeaderLayoutSwitch({ layout, onChange }) {
  const groupRef = useRef(null);
  const capsuleRef = useRef(null);
  const animationRef = useRef(null);
  const previousRef = useRef(null);

  useLayoutEffect(() => {
    const updateCapsule = (animate = false) => {
      const capsule = capsuleRef.current;
      const target = groupRef.current?.querySelector(`[data-mode="${layout}"]`);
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
        animationRef.current = capsule.animate([
          { transform: `translateX(${current.left}px) scaleY(1)`, width: `${current.width}px` },
          { transform: `translateX(${(current.left + next.left) / 2 - 5}px) scaleY(.96)`, width: `${Math.max(current.width, next.width) + 10}px`, offset: .45 },
          { transform: `translateX(${next.left}px) scaleY(1)`, width: `${next.width}px` },
        ], { duration: 390, easing: "cubic-bezier(.22,.8,.26,1)" });
      }
      previousRef.current = next;
    };
    updateCapsule(true);
    const observer = new ResizeObserver(() => updateCapsule());
    if (groupRef.current) observer.observe(groupRef.current);
    return () => { observer.disconnect(); animationRef.current?.cancel(); };
  }, [layout]);

  return <div ref={groupRef} className="top-navigation" data-layout={layout} role="group" aria-label="Library layout">
    <span ref={capsuleRef} className="header-layout-capsule" aria-hidden="true" />
    <button data-mode="carousel" type="button" className={layout === "carousel" ? "is-active" : ""} aria-pressed={layout === "carousel"} aria-label="Carousel" onClick={() => onChange("carousel")}><Cards size={18} aria-hidden="true" /><span>Carousel</span></button>
    <button data-mode="grid" type="button" className={layout === "grid" ? "is-active" : ""} aria-pressed={layout === "grid"} aria-label="Grid" onClick={() => onChange("grid")}><SquaresFour size={18} aria-hidden="true" /><span>Grid</span></button>
  </div>;
}


const SORT_OPTIONS = [
  { value: "updated", label: "Recently updated", Icon: ClockCounterClockwise },
  { value: "newest", label: "Newest", Icon: CalendarBlank },
  { value: "alphabetical", label: "A–Z", Icon: SortAscending },
];

export function HeaderSort({ mode, onChange, hidden }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const selected = SORT_OPTIONS.find((option) => option.value === mode) ?? SORT_OPTIONS[0];
  const visible = open && !hidden;
  useOverlayLayer({ active: visible, elementRef: menuRef, onEscape: () => setOpen(false), getInitialFocus: () => menuRef.current?.querySelector('[aria-checked="true"]') });

  useEffect(() => {
    if (hidden) setOpen(false);
  }, [hidden]);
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
    <button type="button" className="header-sort-trigger" aria-label={`Sort projects: ${selected.label}`} aria-haspopup="menu" aria-expanded={visible} aria-controls={visible ? menuId : undefined} disabled={hidden} onClick={() => setOpen((current) => !current)} onKeyDown={(event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); }
    }} title={`Sort projects: ${selected.label}`}><SortAscending className="header-sort-icon" size={19} aria-hidden="true" /><span>{selected.label}</span><CaretDown size={12} aria-hidden="true" /></button>
    {visible && <div ref={menuRef} id={menuId} className="header-sort-menu" role="menu" aria-label="Sort projects" data-popover onKeyDown={(event) => {
      const items = [...menuRef.current.querySelectorAll('[role="menuitemradio"]')];
      const index = items.indexOf(document.activeElement);
      let next;
      if (event.key === "ArrowDown") next = (index + 1) % items.length;
      if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = items.length - 1;
      if (next !== undefined) { event.preventDefault(); event.stopPropagation(); items[next].focus(); }
    }}>
      {SORT_OPTIONS.map(({ value, label, Icon }) => <button key={value} type="button" role="menuitemradio" aria-checked={mode === value} tabIndex={mode === value ? 0 : -1} onClick={() => { onChange(value); setOpen(false); }}><Icon size={15} aria-hidden="true" /><span>{label}</span><Check className="header-sort-check" size={13} aria-hidden="true" /></button>)}
    </div>}
  </div>;
}
