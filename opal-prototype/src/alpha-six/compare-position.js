// Only the waveform and time label subscribe. Frame ticks never notify the
// comparison controls or affect the shared AudioContext clock.
export function createComparePosition(initial = 0) {
  let value = initial;
  const listeners = new Set();
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(next) {
      if (Object.is(value, next)) return;
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

export function installCompareKeys(target, getHandlers) {
  function keys(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target?.closest?.("input,textarea,select,[contenteditable]")) return;
    if (event.key === " " && event.target?.closest?.("button")) return;
    const { selectSide, toggle, start, end, setLoop } = getHandlers();
    if (event.key === "ArrowLeft" || event.key.toLowerCase() === "a") { event.preventDefault(); selectSide(0); }
    if (event.key === "ArrowRight" || event.key.toLowerCase() === "b") { event.preventDefault(); selectSide(1); }
    if (event.key === " ") { event.preventDefault(); toggle(); }
    if (event.key.toLowerCase() === "l" && start != null && end > start) {
      event.preventDefault(); setLoop(value => !value);
    }
  }
  target.addEventListener("keydown", keys);
  return () => target.removeEventListener("keydown", keys);
}
