/**
 * practice-links — PURE deep-link route builders shared by the inspectors
 * (GrammarInspector / WordInspector / CharDetailCore) and the V2 multimodal
 * blocks (tone-contour, char-sequence-demo, handwriting-exercise).
 *
 * No React, no db — every function is a string in → string out mapping so it
 * stays trivially testable (tests/inspectors.test.ts). The route CONTRACTS are
 * owned by their destination surfaces; this module only constructs them:
 *
 *   /practice?kind=<PracticeKind>&keys=a,b,c   targeted practice deep link
 *                                               (practice page splits keys on
 *                                                commas/whitespace, caps at 40)
 *   /speaking?chars=回,家,到                    Sentence Studio multi-character
 *                                               tone-sequence session
 *   /handwriting?char=永                       Guided Stroke Practice with the
 *                                               character preloaded
 *   /learn/<lessonId>                          stored lesson page
 */
import type { PracticeKind } from '@/lib/domain/types';

/** Max keys the practice deep link accepts (mirrors the practice page cap). */
export const PRACTICE_KEYS_CAP = 40;

/**
 * Split a keys value (string or array), trim, drop empties, dedupe (keeping
 * first occurrence order) and cap at PRACTICE_KEYS_CAP — the same shape the
 * practice page's practiceFromSearchParams accepts on the other end.
 */
export function normalizePracticeKeys(keys: string | string[]): string[] {
  const list = Array.isArray(keys) ? keys : keys.split(/[,，\s]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const key = raw.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= PRACTICE_KEYS_CAP) break;
  }
  return out;
}

/** /practice?kind=…&keys=a,b — comma-joined, URL-encoded, deduped, capped. */
export function practiceRouteFor(kind: PracticeKind, keys: string | string[]): string {
  const base = `/practice?kind=${encodeURIComponent(kind)}`;
  const normalized = normalizePracticeKeys(keys);
  if (normalized.length === 0) return base;
  return `${base}&keys=${encodeURIComponent(normalized.join(','))}`;
}

/** /speaking?chars=回,家,到 — tone-sequence session in the Sentence Studio. */
export function speakingCharsHref(chars: string[]): string {
  const normalized = normalizePracticeKeys(chars);
  if (normalized.length === 0) return '/speaking';
  return `/speaking?chars=${encodeURIComponent(normalized.join(','))}`;
}

/** /handwriting?char=永 — preload one character in Guided Stroke Practice. */
export function handwritingCharHref(char: string): string {
  const c = char.trim();
  if (!c) return '/handwriting';
  return `/handwriting?char=${encodeURIComponent(c)}`;
}

/** /learn/<id> — the stored lesson page. */
export function learnLessonHref(lessonId: string): string {
  return `/learn/${encodeURIComponent(lessonId)}`;
}
