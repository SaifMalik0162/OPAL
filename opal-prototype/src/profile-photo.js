const PHOTO_ERROR = "That image couldn’t be opened. Try a JPEG or PNG.";

export function prepareProfilePhoto(file, { signal } = {}) {
  if (file.size > 10 * 1024 * 1024 || !file.size) return Promise.reject(new Error("Choose an image smaller than 10 MB."));
  if (!file.type.startsWith("image/") && !(!file.type && /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp|tiff?)$/i.test(file.name))) return Promise.reject(new Error(PHOTO_ERROR));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const image = new Image();
    let finished = false;
    let timer;
    const finish = (error, photo) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reader.onload = reader.onerror = reader.onabort = null;
      if (reader.readyState === 1) reader.abort();
      image.onload = image.onerror = null;
      image.removeAttribute("src");
      if (error) reject(error);
      else resolve(photo);
    };
    const abort = () => finish(new DOMException("Photo preparation cancelled", "AbortError"));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => finish(new Error("Photo preparation timed out. Try a JPEG or PNG.")), 12000);
    reader.onerror = () => finish(new Error("That file couldn’t be read. Try downloading it to this device first."));
    reader.onabort = abort;
    image.onerror = () => finish(new Error(PHOTO_ERROR));
    image.onload = () => {
      try {
        const size = Math.min(image.naturalWidth, image.naturalHeight);
        if (!size) throw new Error(PHOTO_ERROR);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 256;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Photo preparation is unavailable. Please try again.");
        context.drawImage(image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size, 0, 0, 256, 256);
        const photo = canvas.toDataURL("image/jpeg", .85);
        if (!photo.startsWith("data:image/jpeg;base64,") || photo.length >= 150_000) throw new Error(PHOTO_ERROR);
        finish(null, photo);
      } catch (error) { finish(error); }
    };
    reader.onload = () => {
      // Data URLs avoid local blob loading differences in the signed WebKit app.
      try { image.src = reader.result; }
      catch { finish(new Error(PHOTO_ERROR)); }
    };
    try { reader.readAsDataURL(file); }
    catch { finish(new Error(PHOTO_ERROR)); }
  });
}
