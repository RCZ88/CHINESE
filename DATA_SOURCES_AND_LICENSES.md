# HANZI LAB — Data Sources & Licenses

HANZI LAB is offline-first: all linguistic data ships as local JSON packs under
`public/data/`, built once by `scripts/prepare-data.mjs` from the raw sources in
`../data-raw/`. Each pack's provenance (source, license, sha256 of the raw file)
is also embedded in `public/data/manifest.json` and shown in Settings → Data.

| Dataset | Role in the app | Source file | License | Notes |
| --- | --- | --- | --- | --- |
| **CC-CEDICT** | Core bilingual lexicon (121,863 headwords / 125,640 readings): hanzi, pinyin, definitions | `cedict_ts.u8` (from MDBG) | **CC BY-SA 4.0** | ShareAlike obligation applies to redistributed derivatives; we redistribute the derived pack under the same terms. |
| **Make Me a Hanzi — graphics** | Stroke SVG paths + medians for 9,574 characters (Tian-Zi-Ge rendering, guided quiz, free-draw recognizer templates) | `graphics.txt` | **Arphic Public License** | Font-derived glyph data; requires preserving the Arphic notice. Full license text: `data-raw/mmah-license.txt` and the upstream repo. |
| **Make Me a Hanzi — dictionary** | Radical, decomposition, stroke counts for 11,730 characters | `mmah-dictionary.txt` | **LGPL 3.0** | Dictionary of character metadata. |
| **HSK 3.0 word list** | Curriculum bands (11,092 words), difficulty tagging, baseline import | `hsk30.jsonl` (ayman-ezz/hsk-3.0-word-list) | **CC BY 4.0** | Official HSK 3.0 vocabulary. |
| **Jun Da Modern Chinese Character Frequency List** | Character frequency rank (9,900 chars) for search ranking and utility tags | `hanziDB-junda.csv` (ruddfawcett/hanziDB.csv packaging) | Free for educational/research use; © Jun Da, MTSU | Cite Jun Da's list when redistributing derived rankings. |
| **SUBTLEX-CH** | Word frequency per million (45,803 CC-CEDICT headwords matched) for search ranking | `subtlex-ch-wf.tsv` (Cai & Brysbaert 2010) | Free for research use — **cite Cai, Q., & Brysbaert, M. (2010). SUBTLEX-CH: Chinese Word and Character Frequencies Based on Film Subtitles. PLoS ONE, 5(6), e10729.** | Frequency values attached per word in `dictionary.json`. |
| **Tatoeba sentences (cmn + eng) + links** | Example sentences (65,472 pairs) indexed by 22,584 words/characters | `tatoeba-cmn-sentences.tsv.bz2`, `tatoeba-eng-sentences.tsv.bz2`, `tatoeba-cmn-eng-links.tsv.bz2` | **CC BY 2.0 FR / CC0 mix — attribute Tatoeba.org contributors** | Sentences converted traditional→simplified at build time via opencc-js. |
| **hanzi_lookup — vendored WASM recognizer (code + embedded data)** | Primary handwriting recognizer: the official prebuilt browser build of [gugray/hanzi_lookup](https://github.com/gugray/hanzi_lookup) (Rust/WASM), loaded at runtime via Web Worker | `public/vendor/hanzi-lookup/hanzi_lookup.js` + `hanzi_lookup_bg.wasm` (upstream commit `01f90c3ab99a8fadf0696c28e5eb097223c500db`, cloned 2026-12-25) | **Code: GNU LGPL-3.0 · embedded stroke data: Arphic Public License** | Both files byte-identical to upstream — no modification of any kind. sha256: `7cf48e16a374aa4cb88af7e6c0e78ee8a8778acce5b0f49a5ef9e4c2b64a251c` (`hanzi_lookup.js`), `8d2affdbfffe651d62534fb6a4ad192d57cf3559631860a7aadb7cd48ffa7463` (`hanzi_lookup_bg.wasm`). Loaded as **unmodified, separately served assets** — never bundled into, linked into, or compiled with HANZI LAB code; the app calls the one exported function `lookup` through a Web Worker boundary (standard LGPL "separate library" usage: license text shipped alongside, modifications none, a user can replace the two files to swap the library). Embedded data derived from Make Me a Hanzi `graphics.txt` (9,507 characters; upstream file `hanzi_lookup/src/mmah.json`) — the same data source and license as the `charGraphics` pack above. Full license texts: `public/vendor/hanzi-lookup/LICENSE` and `LICENSE-APL`. |

## In-app recognition

- Dictionary, Reader, Inspector and examples views credit their source
  ("CC-CEDICT", "Tatoeba") inline in the provenance tags.
- Handwriting recognition is a two-provider chain behind the
  `rankDrawnStrokes` seam (`src/lib/hw/recognizer.ts`): the **primary** is
  the vendored hanzi_lookup WASM build above, driven from a Web Worker
  (`public/workers/hanzi-recognizer.worker.js`) so the UI thread stays free;
  the **fallback** is the built-in geometric matcher v2 over Make-Me-A-Hanzi
  medians, which answers while the WASM module is still loading, unavailable
  or failed, or when it returns zero candidates. Whichever provider answered
  is reported per candidate (`provider` field) and in the studio status line.
- The build manifest (`public/data/manifest.json`) records per-pack counts,
  source names, license strings and sha256 prefixes — Settings → Data displays
  this ledger.

## Reproduction

```
# place the raw files listed above under data-raw/, then:
node scripts/prepare-data.mjs
```

The script is deterministic apart from `builtAt`; the Tatoeba index is capped at
6 examples per word (shortest sentences first) and 4 per single character.
