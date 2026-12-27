# hanzi_lookup — prebuilt WASM recognizer (vendored, unmodified)

This folder vendors the **official prebuilt browser build** of
[gugray/hanzi_lookup](https://github.com/gugray/hanzi_lookup) — a Rust/WASM
Chinese online-handwriting recognizer — exactly as shipped in the upstream
repository's `web_demo` folder:

| File | SHA-256 |
| --- | --- |
| `hanzi_lookup.js` | 7cf48e16a374aa4cb88af7e6c0e78ee8a8778acce5b0f49a5ef9e4c2b64a251c |
| `hanzi_lookup_bg.wasm` | 8d2affdbfffe651d62534fb6a4ad192d57cf3559631860a7aadb7cd48ffa7463 |

Upstream commit: `01f90c3ab99a8fadf0696c28e5eb097223c500db` (cloned 2026-12-25).
**Both files are byte-identical to upstream — no modification of any kind.**

## Licenses

- **Code: GNU LGPL-3.0** (see `LICENSE`, full text). HANZI LAB loads these two
  files at runtime as **unmodified, separately served assets** (they are never
  bundled into, linked into, or compiled with HANZI LAB application code; the
  app calls the one exported function `lookup` through a Web Worker boundary).
  This is the standard LGPL "separate library" usage: the license text is
  shipped alongside it (this folder), modifications are none, and a user can
  replace these two files to swap the library.
- **Embedded stroke data: Arphic Public License** (see `LICENSE-APL`). The
  data is derived from Make Me a Hanzi `graphics.txt` (9,507 characters) — the
  SAME data source and license as the `charGraphics` table HANZI LAB already
  ships (see the project-root `DATA_SOURCES_AND_LICENSES.md`). Upstream file:
  `hanzi_lookup/src/mmah.json`.

The HanziLookupJS (pure-JS, GPL-3.0) sibling project is intentionally NOT used.

## API contract (as used by this app)

Loaded inside `public/workers/hanzi-recognizer.worker.js`:

```js
importScripts('/vendor/hanzi-lookup/hanzi_lookup.js');
await wasm_bindgen('/vendor/hanzi-lookup/hanzi_lookup_bg.wasm');
// strokes: array of strokes; each stroke: array of [x, y] pairs
// Coordinates are quantized to u8 (0..255) by the library — callers must
// scale the drawing into the 0..255 box first (aspect preserved).
const matches = JSON.parse(wasm_bindgen.lookup(strokes, 8));
// matches: [{ hanzi: '字', score: 2.31 }, ...] — sorted by score DESC (higher is better)
```

Source of truth for the license decision: `REFINEMENT_ENGINEERING_REPORT.md`
at the project root (the engineering report of this refinement pass — companion
to `FINAL_ENGINEERING_REPORT.md` and `REPAIRS_ENGINEERING_REPORT.md`).
