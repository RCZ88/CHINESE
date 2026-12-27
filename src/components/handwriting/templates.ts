/**
 * Handwriting studio — legacy module kept as a thin re-export of the new
 * provider seam (src/lib/hw/recognizer.ts) so existing imports stay stable.
 *
 * `rankDrawnStrokes()` now runs the provider chain: hanzi_lookup WASM
 * (primary) → geometric template matcher v2 (fallback). See the seam module
 * for the full contract.
 */
export {
  ensureHwTemplates,
  hwTemplatesReady,
  scoreToConfidence,
  rankDrawnStrokes,
  prewarmRecognizer,
  recognizerStatus,
  onRecognizerChange,
  type RecognizerStatus,
} from '@/lib/hw/recognizer';
