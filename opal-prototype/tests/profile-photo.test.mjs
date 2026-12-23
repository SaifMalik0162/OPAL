import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareProfilePhoto } from '../src/profile-photo.js';

test('photo preparation completes or recovers from unreadable, unsupported and stalled files', async () => {
  const originals = Object.fromEntries(['FileReader', 'Image', 'document', 'setTimeout', 'clearTimeout'].map(key => [key, globalThis[key]]));
  let mode = 'success', deadline, reader, image, aborted = 0;
  globalThis.setTimeout = callback => { deadline = callback; return 1; };
  globalThis.clearTimeout = () => { deadline = null; };
  globalThis.FileReader = class {
    constructor() { reader = this; this.readyState = 0; }
    readAsDataURL() {
      this.readyState = 1;
      if (mode === 'read-hang') return;
      queueMicrotask(() => {
        this.readyState = 2;
        if (mode === 'read-error') this.onerror?.();
        else { this.result = 'data:image/png;base64,YQ=='; this.onload?.(); }
      });
    }
    abort() { aborted++; this.readyState = 2; this.onabort?.(); }
  };
  globalThis.Image = class {
    constructor() { image = this; this.naturalWidth = 1200; this.naturalHeight = 800; }
    set src(value) {
      assert.ok(value.startsWith('data:image/'));
      if (mode === 'decode-hang') return;
      queueMicrotask(() => mode === 'unsupported' ? this.onerror?.() : this.onload?.());
    }
    removeAttribute() {}
  };
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,YQ==' }) };
  const file = { type: 'image/png', name: 'photo.png', size: 128 };
  try {
    assert.equal(await prepareProfilePhoto(file), 'data:image/jpeg;base64,YQ==');
    assert.equal(deadline, null);
    assert.equal(image.onload, null);
    for (const failure of ['read-error', 'unsupported']) {
      mode = failure;
      await assert.rejects(prepareProfilePhoto(file), /couldn’t/);
      assert.equal(deadline, null);
    }
    for (const failure of ['read-hang', 'decode-hang']) {
      mode = failure;
      const pending = prepareProfilePhoto(file);
      await Promise.resolve();
      deadline();
      await assert.rejects(pending, /timed out/);
      assert.equal(reader.onload, null);
      assert.equal(image.onload, null);
    }
    mode = 'read-hang';
    const controller = new AbortController();
    const pending = prepareProfilePhoto(file, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.ok(aborted >= 2);
    mode = 'success';
    assert.equal(await prepareProfilePhoto(file), 'data:image/jpeg;base64,YQ==');
    await assert.rejects(prepareProfilePhoto({ ...file, size: 11 * 1024 * 1024 }), /smaller/);
  } finally {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
});
