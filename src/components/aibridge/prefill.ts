/**
 * WS4 — /learn prefill navigation contract (shared by the Reader "Turn This
 * Passage Into a Structure Lesson" button and the HSK assignment advisor's
 * lessonPlan path).
 *
 * Agent E owns the /learn page and consumes `?prefill=` as:
 *   { task: 'lesson', focus: string, structures: string[], vocabulary: string[] }
 * — this module ONLY builds that JSON payload and the encoded href; it never
 * reads the /learn page, so it stays decoupled from agent E's parallel revamp.
 */

export type LearnPrefillPayload = {
  task: 'lesson';
  focus: string;
  structures: string[];
  vocabulary: string[];
};

/** Build the exact /learn prefill JSON contract from raw ingredients. */
export function buildLearnPrefillPayload(input: {
  focus: string;
  structures: string[];
  vocabulary: string[];
}): LearnPrefillPayload {
  // dedupe + trim defensively — the contract wants flat string arrays
  const structures = [...new Set(input.structures.map((s) => s.trim()).filter(Boolean))];
  const vocabulary = [...new Set(input.vocabulary.map((v) => v.trim()).filter(Boolean))];
  return {
    task: 'lesson',
    focus: input.focus.trim() || 'New structure lesson',
    structures,
    vocabulary,
  };
}

/** Encode the payload for `router.push()` / `<Link href>` navigation. */
export function learnPrefillHref(payload: LearnPrefillPayload): string {
  return `/learn?prefill=${encodeURIComponent(JSON.stringify(payload))}`;
}

/** Convenience: build + encode in one call. */
export function learnPrefillHrefFrom(input: {
  focus: string;
  structures: string[];
  vocabulary: string[];
}): string {
  return learnPrefillHref(buildLearnPrefillPayload(input));
}
