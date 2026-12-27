/**
 * HANZI LAB — hanzi_lookup WASM recognizer worker.
 *
 * Loads the vendored, unmodified gugray/hanzi_lookup build (LGPL-3.0 code,
 * Arphic-licensed data — see /vendor/hanzi-lookup/README.md) inside a Web
 * Worker so the character lookup never blocks the UI thread. Protocol:
 *
 *   main → { type: 'init' }                          worker starts loading
 *   main → { type: 'lookup', seq, strokes, limit }    recognition request
 *   worker → { type: 'ready' }                        module instantiated
 *   worker → { type: 'result', seq, matches }        ranked [{hanzi, score}]
 *   worker → { type: 'error', seq, message }          lookup failure
 *   worker → { type: 'init-error', message }          wasm/worker failure
 *
 * Strokes arrive already scaled to the 0..255 u8 space by the caller
 * (src/lib/hw/hw-input.ts toRecognitionSpace).
 */

// eslint-disable-next-line no-restricted-globals
const wasmUri = self.location ? new URL('../vendor/hanzi-lookup/hanzi_lookup_bg.wasm', self.location.href).href : '/vendor/hanzi-lookup/hanzi_lookup_bg.wasm';

let ready = false;

self.onmessage = (e) => {
  const data = e.data || {};
  if (data.type === 'init') {
    try {
      importScripts('/vendor/hanzi-lookup/hanzi_lookup.js');
      wasm_bindgen(wasmUri)
        .then(() => {
          ready = true;
          self.postMessage({ type: 'ready' });
        })
        .catch((err) => {
          self.postMessage({ type: 'init-error', message: String(err && err.message ? err.message : err) });
        });
    } catch (err) {
      self.postMessage({ type: 'init-error', message: String(err && err.message ? err.message : err) });
    }
    return;
  }
  if (data.type === 'lookup') {
    if (!ready) {
      self.postMessage({ type: 'error', seq: data.seq, message: 'wasm recognizer not ready yet' });
      return;
    }
    try {
      const json = wasm_bindgen.lookup(data.strokes, data.limit || 8);
      const matches = JSON.parse(json);
      self.postMessage({ type: 'result', seq: data.seq, matches });
    } catch (err) {
      self.postMessage({ type: 'error', seq: data.seq, message: String(err && err.message ? err.message : err) });
    }
  }
};
