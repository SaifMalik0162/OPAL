// Correct only the muted deck. Never interrupt the audio being auditioned.
export function syncAdjustment(driftSeconds) {
  if (Math.abs(driftSeconds) > .18) return {seek: true, rate: 1};
  if (Math.abs(driftSeconds) < .008) return {seek: false, rate: 1};
  return {seek: false, rate: Math.max(.97, Math.min(1.03, 1 - driftSeconds * .5))};
}
export function waitForSeek(el) {
  if (!el.seeking) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => { clearTimeout(timeout); el.removeEventListener('seeked', done); el.removeEventListener('error', failed); resolve(); };
    const failed = () => { clearTimeout(timeout); el.removeEventListener('seeked', done); el.removeEventListener('error', failed); reject(new Error('Audio could not seek. Try playing again.')); };
    const timeout = setTimeout(failed, 5000);
    el.addEventListener('seeked', done, {once: true}); el.addEventListener('error', failed, {once: true});
  });
}
