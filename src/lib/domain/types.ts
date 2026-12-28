/**
 * HANZI LAB — Domain contracts.
 *
 * Language facts (dictionary) are strictly separated from learner progress.
 * A character and a word are distinct entities: knowing 学 does not imply
 * knowing 学习, 学校 or 学生. Only performance (attempts) is evidence of
 * learning — imports/ sightings/ lesson completion only ever mark "encountered".
 */

// ---------------------------------------------------------------------------
// Learner model
// ---------------------------------------------------------------------------

/** Skill dimensions tracked independently (Master Directive §3). */
export const DIMENSIONS = [
  'overall',
  'recognition',
  'meaning',
  'pinyin',
  'tones',
  'listening',
  'pronunciation',
  'handwriting',
  'reading',
  'grammar',
  'production',
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const DIMENSION_LABELS: Record<Dimension, string> = {
  overall: 'Overall',
  recognition: 'Recognition',
  meaning: 'Meaning recall',
  pinyin: 'Pinyin',
  tones: 'Tones',
  listening: 'Listening',
  pronunciation: 'Pronunciation',
  handwriting: 'Handwriting',
  reading: 'Reading',
  grammar: 'Grammar',
  production: 'Production',
};

/**
 * Learner states ordered by evidence strength.
 * unseen -> encountered -> learning -> familiar -> mastered (-> dormant after decay)
 * Only graded attempts (review sessions, lesson exercises) advance past "encountered".
 */
export const LEARNER_STATES = [
  'unseen',
  'encountered',
  'learning',
  'familiar',
  'mastered',
  'dormant',
] as const;
export type LearnerState = (typeof LEARNER_STATES)[number];

// ---------------------------------------------------------------------------
// FSRS schedulable tracks (anti-burnout: 11 dimensions -> 4 card tracks)
// ---------------------------------------------------------------------------

/**
 * Schedulable FSRS card tracks. The 11 learner dimensions stay independent in
 * the learner model, but only 3-4 card tracks exist per item so a 300-word
 * baseline import creates ~300-900 cards, not 1,800-3,000 (patch §2.4).
 * Sibling burying: at most ONE track of an item is served per day.
 */
export const TRACKS = ['recognition-listening', 'recall-pinyin-tones', 'production-cloze', 'handwriting'] as const;
export type Track = (typeof TRACKS)[number];

export const TRACK_LABELS: Record<Track, string> = {
  'recognition-listening': 'Recognition / Listening',
  'recall-pinyin-tones': 'Recall / Pinyin + Tones',
  'production-cloze': 'Production / Cloze',
  handwriting: 'Handwriting',
};

/** Which learner dimension a track feeds evidence into (primary dimension). */
export const TRACK_DIMENSION: Record<Track, Dimension> = {
  'recognition-listening': 'recognition',
  'recall-pinyin-tones': 'pinyin',
  'production-cloze': 'production',
  handwriting: 'handwriting',
};

/** Softer dimensions that receive conservative soft credit when a harder track passes. */
export const EVIDENCE_PROPAGATION: Partial<Record<Track, Dimension[]>> = {
  'recall-pinyin-tones': ['recognition'],
  'production-cloze': ['recognition', 'pinyin'],
  handwriting: ['recognition'],
};

export const LEARNER_STATE_LABELS: Record<LearnerState, string> = {
  unseen: 'New',
  encountered: 'Encountered',
  learning: 'Learning',
  familiar: 'Familiar',
  mastered: 'Mastered',
  dormant: 'Dormant',
};

export type LearnerEntityType = 'word' | 'character' | 'grammar';

/** Where knowledge of an item came from (provenance). */
export type ItemSource = {
  kind:
    | 'baseline'
    | 'reader'
    | 'note'
    | 'lesson'
    | 'dictionary'
    | 'ocr'
    | 'manual'
    | 'review';
  /** e.g. passage id, note id, lesson id */
  ref?: string;
  at: number; // epoch ms
};

export type DimensionRecord = {
  state: LearnerState;
  updatedAt: number;
  updatedBy: 'attempt' | 'import' | 'sighting' | 'manual-override' | 'fsrs';
  sourceRef?: string;
};

/** One tracked knowledge entity (word / character / grammar pattern). */
export type LearnerItem = {
  id: string; // ulid
  type: LearnerEntityType;
  key: string; // simplified headword, single character, or grammar pattern id
  traditional?: string;
  hsk?: number;
  createdAt: number;
  updatedAt: number;
  sources: ItemSource[];
  /** Sparse map: only dimensions with actual evidence/history. */
  dimensions: Partial<Record<Dimension, DimensionRecord>>;
  note?: string;
};

// ---------------------------------------------------------------------------
// FSRS review
// ---------------------------------------------------------------------------

import type { Card, ReviewLog } from 'ts-fsrs';

/** A review card tests ONE (item, track) pair. */
export type ReviewCardRow = {
  id: string; // `${itemId}:${track}`
  itemId: string;
  track: Track;
  /** primary learner dimension this track feeds (mirrors TRACK_DIMENSION at creation) */
  dimension: Dimension;
  /** FSRS serializable card state (ts-fsrs Card) */
  card: Card;
  suspended: boolean;
  createdAt: number;
  lastResult?: 'again' | 'hard' | 'good' | 'easy';
  /** Human-readable reason for the current due scheduling (explainability). */
  dueReason?: string;
  exerciseKind?: ReviewExerciseKind;
  /** Sibling burying: other tracks of this item reviewed today — retry tomorrow. */
  buriedUntil?: number;
};

export type ReviewLogRow = {
  id: string;
  cardId: string;
  itemId: string;
  track: Track;
  dimension: Dimension;
  log: ReviewLog; // ts-fsrs review log
  ts: number;
  /** What kind of test produced this rating. */
  exerciseKind: ReviewExerciseKind;
};

export type ReviewExerciseKind =
  | 'recognition-mc'
  | 'meaning-recall'
  | 'pinyin-recall'
  | 'audio-id'
  | 'contextual-cloze'
  | 'sentence-order'
  | 'grammar-correction'
  | 'writing'
  | 'production';

// ---------------------------------------------------------------------------
// Event sourcing (append-only learning event log; deterministic projection)
// ---------------------------------------------------------------------------

export type LearningEvent =
  | { type: 'ReviewAttemptLogged'; id: string; ts: number; itemId: string; track: Track; dimension: Dimension; rating: 'again' | 'hard' | 'good' | 'easy'; correct: boolean; exerciseKind: ReviewExerciseKind }
  | { type: 'ManualStateOverridden'; id: string; ts: number; itemKey: string; dimension: Dimension; from: LearnerState; to: LearnerState }
  | { type: 'WordBoundaryEdited'; id: string; ts: number; passageId: string; op: 'merge' | 'split' | 're-segment'; at?: number }
  | { type: 'NoteEntityConfirmed'; id: string; ts: number; extractionId: string; value: string; provenance: string }
  | { type: 'BaselineImported'; id: string; ts: number; label: string; count: number }
  | { type: 'SightingRecorded'; id: string; ts: number; itemKey: string; source: string }
  | { type: 'LessonCompleted'; id: string; ts: number; lessonId: string; score: number; of: number }
  | { type: 'ToneDrillObserved'; id: string; ts: number; pair: string; heardTone: number; actualTone: number }
  | { type: 'HandoffExported'; id: string; ts: number; sessionKind: string; tokens?: number }
  | { type: 'ContextImported'; id: string; ts: number; label: string; source: string; added: number; updated: number; unchanged: number; unresolved: number; conflicts: number }
  | { type: 'ContextExported'; id: string; ts: number; scope: string; items: number }
  | { type: 'LessonGenerated'; id: string; ts: number; lessonId: string; chapterId?: string; targets: string[]; grammarRefs: string[]; promptVersion: number; seed?: string };

export type EventRow = LearningEvent & { id: string; ts: number };


type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
/** Learning event without its generated keys — the argument shape for logEvents(). */
export type NewLearningEvent = DistributiveOmit<LearningEvent, 'id' | 'ts'>;

// ---------------------------------------------------------------------------
// Tone-pair trainer (20 pairs + sandhi) & confusion matrix
// ---------------------------------------------------------------------------

export type TonePair = `${1|2|3|4}-${1|2|3|4}`;

export type ToneDrillKind = 'pair' | 'neutral' | 'sandhi-yi' | 'sandhi-bu' | 'sandhi-33';

export type ToneDrill = {
  kind: ToneDrillKind;
  /** pair id like "2-3", or sandhi label */
  label: string;
  words: { word: string; pinyin: string; en: string }[];
};

/** confusion[heardTone][actualTone] counts, 1..5 (5 = neutral). */
export type ToneConfusionMatrix = Record<number, Record<number, number>>;

// ---------------------------------------------------------------------------
// Translation adapter (offline gloss / online tiers)
// ---------------------------------------------------------------------------

export type GlossSegment = {
  text: string;
  pinyin: string;
  gloss: string;
  isPunct: boolean;
};

export type TranslationResult = {
  /** 'user-edited' (refinement §3): the learner edited the AI line — the edit stays in the per-sentence cache */
  tier: 'offline-gloss' | 'online-ai' | 'user-edited';
  /** natural translation when tier === 'online-ai' or 'user-edited' */
  translation?: string;
  /** deterministic word-by-word gloss (always present) */
  gloss: GlossSegment[];
  note: string;
  /**
   * Refinement §3 — why the online tier is absent, when tier === 'offline-gloss'.
   * Distinct, actionable failure classes: 'network' (unreachable — retry),
   * 'provider' (no key / provider failure — configure in Settings), 'malformed'
   * (provider returned an unusable response — retry re-requests it).
   */
  onlineError?: 'network' | 'provider' | 'malformed';
  /** Refinement §3 — the concrete upstream message for the onlineError class */
  onlineErrorMessage?: string;
  /**
   * Refinement §3 — raw-vs-edited separation: when tier === 'user-edited', this holds
   * the untouched AI output the learner edited over; 'Revert' restores it.
   */
  aiOriginal?: string;
};

export type AttemptRow = {
  id: string;
  ts: number;
  itemId?: string;
  lessonId?: string;
  exerciseId?: string;
  dimension: Dimension;
  kind: 'review' | 'lesson-exercise' | 'reader-quiz' | 'handwriting-quiz' | 'tone-drill' | 'speaking-practice';
  correct: boolean;
  /** Raw learner response (for audit). */
  response: string;
  expected: string;
};

// ---------------------------------------------------------------------------
// OCR sidecar (Phase 6 adapter contract)
// ---------------------------------------------------------------------------

export type OcrWord = {
  text: string;
  confidence: number; // 0..1
  /** bounding box in image pixels, for the double-click highlight */
  box?: { x: number; y: number; w: number; h: number };
  /** low-confidence items need confirmation before entering the learner model */
  lowConfidence: boolean;
};

export type OcrResult = {
  engine: string;
  words: OcrWord[];
  fullText: string;
  ts: number;
};

// ---------------------------------------------------------------------------
// AI bridge persistence (db v4)
// ---------------------------------------------------------------------------

import type { StagedChangeset, AiActionBatch, AiTaskType, AiTransport } from '../aibridge/types';

export type { StagedChangeset, AiActionBatch, AiTaskType, AiTransport };

// ---------------------------------------------------------------------------
// Dynamic exams (expansion §3) — run records
// ---------------------------------------------------------------------------

export type ExamRunStatus = 'in-progress' | 'completed' | 'aborted';

export type ExamRunRow = {
  id: string;
  title: string;
  blueprint: 'hsk-mock' | 'weakness-checkpoint' | 'module-checkpoint';
  hskTrack: '2' | '3' | '26';
  level: number;
  pinyinRule: 'full' | 'reading-only' | 'writing-blanks-only' | 'none';
  timeLimitMinutes: number;
  items: {
    id: string;
    kind: 'mcq' | 'cloze' | 'sentence-order' | 'listening' | 'translation' | 'grammar-correction';
    section: 'listening' | 'reading' | 'writing' | 'tones';
    prompt: string;
    promptHanzi?: string;
    options?: string[];
    answer: string;
    accepted?: string[];
    explanation: string;
    dimension: Dimension;
    /** shuffled option order used at runtime (client-side randomization) */
    runtimeOrder?: number[];
    response?: string;
    correct?: boolean;
  }[];
  status: ExamRunStatus;
  createdAt: number;
  completedAt?: number;
  /** integrity metadata — transparent self-proctoring */
  integrity: {
    timed: boolean;
    tabSwitches: number;
    pasteEvents: number;
    dictionaryDisabled: boolean;
    novelItemsRatio?: number;
  };
  /** per-section timing (seconds actually spent) */
  sectionTimes?: Record<string, number>;
  score?: number;
  of?: number;
  /** SHA-256 verification hash of the completed attempt JSON */
  verificationHash?: string;
};

export type AuditEventRow = {
  id: string;
  ts: number;
  actor: 'user' | 'system' | 'import';
  category: 'learner-state' | 'item-create' | 'review' | 'lesson' | 'note' | 'import' | 'settings' | 'sync';
  action: string; // e.g. "state-override", "baseline-import", "lesson-completed"
  subject: string; // e.g. "word:注意力", "lesson:lt_..."
  detail: string; // human-readable summary, shown in JetBrains Mono audit log
  payload?: unknown;
};

// ---------------------------------------------------------------------------
// Reader passages
// ---------------------------------------------------------------------------

export type PassageSegment = {
  /** index in sentence segments */
  i: number;
  text: string; // the word (or punctuation run)
  isPunct: boolean;
  /** manually corrected boundary flag */
  locked?: boolean;
};

export type PassageSentence = {
  i: number;
  text: string;
  segments: PassageSegment[];
};

export type PassageRow = {
  id: string;
  title: string;
  text: string;
  createdAt: number;
  updatedAt: number;
  sentences: PassageSentence[];
  /** segmentation edited by user */
  boundariesEdited?: boolean;
  source?: 'paste' | 'note' | 'ocr' | 'file';
};

// ---------------------------------------------------------------------------
// Notes / knowledge ingestion
// ---------------------------------------------------------------------------

export type DocumentRow = {
  id: string;
  title: string;
  kind: 'md' | 'txt' | 'pdf' | 'docx' | 'paste';
  createdAt: number;
  /** preserved original content (md/txt/paste keep raw text; pdf/docx keep extracted text) */
  content: string;
  sizeBytes: number;
  originName?: string;
};

export type NoteRow = {
  id: string;
  title: string;
  body: string; // markdown
  documentId?: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  /** source position highlight for preserved-annotation linkage */
  highlights?: { start: number; end: number; kind: 'word' | 'sentence'; text: string }[];
};

export type ExtractionRow = {
  id: string;
  documentId: string;
  type: 'word' | 'character';
  value: string;
  pinyin?: string;
  meaning?: string;
  /** deterministic dictionary hit / ai suggestion / manual */
  provenance: 'deterministic' | 'ai-suggested' | 'manual';
  confidence: number; // 0..1
  /** Was this confirmed by the user? */
  confirmed: boolean;
  state: 'extracted' | 'confirmed' | 'dismissed' | 'linked';
  linkedItemId?: string;
  linkedNoteId?: string;
  /** position in source document */
  position?: { start: number; end: number };
  createdAt: number;
};

// ---------------------------------------------------------------------------
// Lessons
// ---------------------------------------------------------------------------

export type LessonBlock =
  | { type: 'core-intuition'; id: string; title: string; body: string }
  | { type: 'word-order-formula'; id: string; title: string; formula: string; explanation: string }
  | { type: 'contrast-table'; id: string; title: string; columns: [string, string]; rows: [string, string][]; note?: string }
  | { type: 'vocab-cards'; id: string; title: string; items: { word: string; pinyin: string; meaning: string }[] }
  | { type: 'examples'; id: string; title: string; items: { hanzi: string; pinyin: string; translation: string; note?: string }[] }
  | { type: 'character-demo'; id: string; title?: string; char: string; note?: string }
  | {
      type: 'word-order-transformer';
      id: string;
      title: string;
      steps: { en: string; zh: string; note?: string }[];
      explanation: string;
    }
  | {
      type: 'character-anatomy';
      id: string;
      char: string;
      components?: { char: string; role: 'semantic' | 'phonetic' | 'component'; note?: string }[];
      note?: string;
    }
  | { type: 'dialogue'; id: string; title: string; lines: { speaker: string; hanzi: string; pinyin: string; translation: string }[] }
  | { type: 'exercise'; id: string; exercise: Exercise }
  | { type: 'recap'; id: string; title: string; body: string };

export type Exercise =
  | {
      kind: 'mcq';
      id: string;
      prompt: string;
      promptHanzi?: string;
      options: string[];
      answerIndex: number;
      explanation: string;
      dimension: Dimension;
    }
  | {
      kind: 'cloze';
      id: string;
      sentence: string; // uses _ for the blank
      accepted: string[];
      translation?: string;
      explanation: string;
      dimension: Dimension;
    }
  | {
      kind: 'sentence-order';
      id: string;
      english: string;
      tokens: string[];
      answer: string[];
      explanation: string;
      dimension: Dimension;
    }
  | {
      kind: 'translation';
      id: string;
      direction: 'zh-en' | 'en-zh';
      prompt: string;
      accepted: string[];
      exampleAnswer: string;
      explanation: string;
      dimension: Dimension;
    }
  | {
      kind: 'grammar-correction';
      id: string;
      wrong: string;
      correct: string;
      explanation: string;
      dimension: Dimension;
    }
  | {
      kind: 'free-writing';
      id: string;
      prompt: string;
      minChars: number;
      sampleAnswer: string;
      explanation: string;
      dimension: Dimension;
    }
  | {
      kind: 'listening';
      id: string;
      audioText: string; // TTS spoken text
      question: string;
      options: string[];
      answerIndex: number;
      explanation: string;
      dimension: Dimension;
    }
  | {
      kind: 'speaking';
      id: string;
      phrase: string;
      pinyin: string;
      translation: string;
      coaching?: string;
      dimension: Dimension;
    };

export type LessonSourceKind = 'offline-curriculum' | 'ai-generated' | 'manual-import';

/** What kind of entity a lesson record is (repair §3). */
export type LessonKind = 'curriculum' | 'practice' | 'standalone';

/** V4: a titled group of blocks inside a lesson (schemaVersion 2 rows).
 *  Sections nest up to depth 3; every block object also appears flattened in
 *  LessonRow.blocks so V1 consumers keep working unchanged. */
export type LessonSectionNode = {
  id: string;
  title?: string;
  summary?: string;
  blocks: LessonBlock[];
  /** nested subsections (max depth 3, enforced by the V2 schema) */
  sections?: LessonSectionNode[];
};

export type LessonRow = {
  id: string;
  schemaVersion: number;
  title: string;
  level: string; // e.g. "HSK 2" or "intermediate"
  subtitle?: string;
  source: LessonSourceKind;
  /** curriculum membership — the chapter this lesson belongs to (catalogue id) */
  chapterId?: string;
  /** 'curriculum' = stable catalogue lesson · 'practice' = adaptive/randomized session
   *  · 'standalone' = one-off (AI/manual import without a chapter anchor) */
  kind?: LessonKind;
  /** 1-based version of this lesson record (edit → bump; regenerate → new record) */
  version?: number;
  /** id of the lesson this record is an explicit variation/duplicate of */
  variationOf?: string;
  /** generation prompt contract version used to produce this lesson */
  promptVersion?: number;
  objectives: string[];
  prerequisites: string[];
  targetVocab: { word: string; pinyin: string; meaning: string }[];
  grammarRefs: string[];
  blocks: LessonBlock[];
  /** V4 (schemaVersion 2): structured sections — when present, the renderer
   *  presents blocks grouped by section; `blocks` always holds the same block
   *  objects flattened in order so every V1 consumer keeps working. */
  sections?: LessonSectionNode[];
  /** V4: the curriculum-section node this lesson is anchored to (db v8). */
  sectionId?: string;
  createdAt: number;
  updatedAt: number;
  provenance?: {
    provider?: string;
    model?: string;
    contextPacketVersion?: number;
    promptSummary?: string;
    rawJsonSize?: number;
    importedBy?: 'manual-paste' | 'api';
  };
};

export type LessonProgressRow = {
  lessonId: string;
  startedAt: number;
  updatedAt: number;
  completedBlockIds: string[];
  exerciseResults: Record<string, { correct: boolean; response: string; at: number }>;
  completed: boolean;
  /** last seen block anchor */
  lastBlockId?: string;
};

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export type SessionRow = {
  id: string;
  kind: 'review' | 'lesson';
  startedAt: number;
  endedAt?: number;
  itemCount: number;
  correctCount?: number;
};

// ---------------------------------------------------------------------------
// Settings & meta
// ---------------------------------------------------------------------------

export type AppSettings = {
  theme: 'light' | 'dark' | 'system';
  sessionLength: number;
  aiSpendCapUsd: number;
  aiProviderBaseUrl?: string;
  aiModel?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  fspDesiredRetention: number;
  dataPacksVersion?: string;
  onboardingDismissed?: boolean;
  onboardingBaselineImported?: boolean;
  /** V4: learner preferences steering AI teaching behaviour (optional). */
  tutor?: TutorPreferences;
};

export type MetaRow = {
  key: string;
  value: unknown;
};

// ---------------------------------------------------------------------------
// Curriculum catalogue (repair §3) — db v5
// ---------------------------------------------------------------------------

/** A catalogue chapter: a stable unit of a track (HSK band or grammar strand). */
export type CurriculumChapterRow = {
  id: string; // e.g. "hsk3-ch01", "grammar-sepverbs-01"
  /** 'hsk1'..'hsk6' | 'grammar-structures' | 'curated' */
  track: string;
  number: number; // order within the track
  title: string;
  objectives: string[];
  grammarFocus: string[]; // grammar pattern ids or descriptions
  /** number of lessons planned in this chapter (catalogue metadata) */
  plannedLessons: number;
  /** words covered by the chapter (HSK band slice or curated list) */
  words: string[];
  createdAt: number;
  /** curated/hand-authored vs derived from data packs */
  curated: boolean;
};

/** Generation history — prevents repetitive lessons (repair §3). */
export type LessonGenHistoryRow = {
  id: string; // ulid
  lessonId: string;
  chapterId?: string;
  at: number;
  /** targets actually selected for the generated lesson */
  targets: string[];
  grammarRefs: string[];
  promptVersion: number;
  /** variation seed / randomization params (for reproducibility) */
  seed?: string;
  /** fingerprints of the generated content blocks (novelty check) */
  contentFingerprint?: string;
};

/** User handwriting recognition ledger — local-only feedback (repair §6 +
 * refinement §1: measures REAL recognition performance).
 *
 * Semantics v2 (refinement): a row is written for EVERY user selection —
 * accepted top-1 picks included — so top-1 / top-5 accuracy of real usage
 * can be computed from the ledger. Pre-refinement rows (legacy) only
 * recorded non-top-1 corrections, so they are counted as corrections only.
 */
export type HwCorrectionRow = {
  id: string;
  ts: number;
  /** what the user drew (recognizer's first guess) */
  drawnAs: string;
  /** the char the user confirmed it actually was */
  correctedTo: string;
  /** recognizer rank of the chosen char (0 = not in top-8 → total miss; 1 = accepted top-1) */
  correctedRank: number;
  strokeCount: number;
  /** provenance: free-draw lookup vs guided quiz */
  surface: 'free-draw' | 'guided';
  /** never uploaded; kept locally until the user clears it */
  note?: string;
  // --- refinement §1 additive fields (optional; legacy rows lack them) ---
  /** which recognizer answered: wasm primary vs geometric fallback */
  provider?: 'wasm-hanzi-lookup' | 'geometric-v2';
  /** the top-8 candidate chars in ranked order, e.g. "入人卜刂又乂卄丿" */
  candidateChars?: string;
  /** number of candidates the recognizer returned (≤8) */
  candidateCount?: number;
  /** drawing wall-clock time across strokes, ms (when timing captured) */
  durationMs?: number;
  /** mean pen pressure, when the device reported a meaningful value */
  meanPressure?: number;
  /** true when the row is a full-protocol capture (post-refinement) */
  full?: boolean;
};

// ---------------------------------------------------------------------------
// AI speaking practice (refinement §4) — persisted drills
// ---------------------------------------------------------------------------

/**
 * A saved speaking-practice drill (AI-generated or manually created/edited).
 * Content fields mirror `speakingPracticeSchema` (src/lib/speech/practice.ts);
 * `originalJson` preserves the pristine AI output separately from user edits
 * (never silently discarded), and `editedAt` marks human modification.
 */
export type SpeakingExerciseRow = {
  id: string;
  createdAt: number;
  title: string;
  level: string;
  prompt: string;
  chinese: string;
  pinyin: string;
  translation: string;
  vocabularyNotes: { word: string; pinyin?: string; meaning: string; note?: string }[];
  toneFocus: string[];
  grammarFocus?: string[];
  followUps?: { chinese: string; pinyin: string; translation: string }[];
  dimension: 'pronunciation' | 'tones' | 'production';
  source: 'ai-generated' | 'manual';
  /** optional lesson linkage — the drill was generated from this lesson's targets */
  lessonId?: string;
  /** pristine AI output before user edits (preserved for reference/undo) */
  originalJson?: unknown;
  editedAt?: number;
};

// ---------------------------------------------------------------------------
// Pedagogy ontology (repair §5) — data module contract
// ---------------------------------------------------------------------------

/** A separable verb (离合词) — verb+object internal structure. */
export type SeparableVerbInfo = {
  word: string; // simplified headword, e.g. 帮忙
  pinyin: string; // marked pinyin
  verb: string; // 帮
  object: string; // 忙
  meaning: string;
  /** verified transformation examples (linguistically validated, not invented) */
  transforms: {
    zh: string;
    pinyin: string;
    en: string;
    note?: string;
  }[];
  /** what cannot be inserted / unnatural patterns, with reasons */
  constraints: string[];
  /** near compounds for contrast (e.g. 帮忙 vs 帮助) */
  contrasts: { word: string; gloss: string; note: string }[];
};

/** A comparison/perspective grammar pattern (对/更 family, repair §5). */
export type GrammarPatternInfo = {
  id: string; // stable id like G-dui-laishuo
  pattern: string; // 对……来说
  category: 'comparison' | 'perspective' | 'structure' | 'aspect' | 'complement' | 'connector' | 'measure' | 'separable';
  structure: string; // formula: 对 + [noun] + 来说
  meaning: string;
  pinyin?: string;
  examples: { zh: string; pinyin: string; en: string }[];
  nearMisses: { wrong: string; why: string }[];
  related?: string[];
};

// ---------------------------------------------------------------------------
// Shared value types
// ---------------------------------------------------------------------------

export type DictionaryReading = {
  p: string; // numbered pinyin "zhu4 yi4 li4"
  d: string[]; // definitions
  h?: number; // HSK band when pinyin-matched
};

export type DictionaryWord = {
  s: string; // simplified headword
  t?: string; // traditional
  h?: number; // HSK band (group-level)
  r: DictionaryReading[];
  /** SUBTLEX-CH word frequency per million (search ranking). */
  f?: number;
};

export type CharacterMeta = {
  radical: string | null;
  decomposition: string | null;
  strokeCount: number | null;
  /** Jun Da modern character frequency rank (1 = most common). */
  fr?: number;
};

export type CharGraphic = {
  c: string;
  st: string[]; // stroke SVG path data
  md: number[][][]; // stroke medians
};

export type HskWord = { word: string; band: number; pinyin: string };

/** HSK 2.0 / 3.0 / 2026-syllabus track membership per word. */
export type HskTrackRow = {
  word: string;
  pinyin: string;
  band: number;
  /** '2' = HSK 2.0, '3' = HSK 3.0, '26' = December-2026 exam syllabus */
  track: HskTrack;
};

export type HskTrack = '2' | '3' | '26';

/** One Tatoeba example: [zh, en]. */
export type ExamplePair = [string, string];

// ---------------------------------------------------------------------------
// Textbook ingestion (expansion §2)
// ---------------------------------------------------------------------------

export type DocumentKind = 'textbook' | 'md' | 'txt' | 'pdf' | 'docx' | 'paste';

export type TextbookMeta = {
  bookTitle: string;
  edition?: string;
  hskTrack?: HskTrack;
  hskLevel?: number;
};

/** A detected structural unit inside a textbook (lesson / vocab table / grammar note / text). */
export type TextbookChapter = {
  chapterNumber: number;
  chapterTitle: string;
  sectionType: 'lesson' | 'vocab' | 'grammar' | 'text' | 'exercise';
  /** 1-based page in the ORIGINAL document (PDF page when available) */
  pageNumber: number;
  /** extracted text of the section */
  snippet: string;
  /** detected vocabulary/grammar entries in this section */
  items: { value: string; kind: 'word' | 'char' | 'grammar' }[];
};

/** Cross-app reference: entity -> where it appears in the learner's textbooks. */
export type TextbookReferenceRow = {
  id: string;
  documentId: string;
  bookTitle: string;
  chapterNumber: number;
  chapterTitle: string;
  sectionType: TextbookChapter['sectionType'];
  pageNumber: number;
  /** referenced entity (word/character/grammar key) */
  value: string;
  /** short snippet containing the entity */
  snippet: string;
  createdAt: number;
};

// ---------------------------------------------------------------------------
// Knowledge layer (db v7) — note sections, curated vocab groups, cached AI
// enrichments + passage analyses
// ---------------------------------------------------------------------------

/** A user-defined section that organizes vocab groups (db v7). */
export type NoteSectionRow = {
  id: string; // uuid
  name: string;
  description?: string;
  colorAccent?: string;
  createdAt: number;
  updatedAt: number;
};

/** One entry inside a vocab group (db v7). */
export type VocabGroupItem = {
  /** what kind of entity this entry points at */
  entityType: 'character' | 'word' | 'structure';
  /** the entity's key: single character, word headword, or structure id */
  key: string;
  personalNote?: string;
  sourceLessonId?: string;
  addedAt: number;
};

/** A user-curated vocabulary group, optionally nested in a section (db v7). */
export type VocabGroupRow = {
  id: string; // uuid
  name: string;
  sectionId?: string | null;
  description?: string;
  colorAccent?: string;
  items: VocabGroupItem[];
  createdAt: number;
  updatedAt: number;
};

/** AI-generated enrichment payload cached for a word/character (db v7). */
export type AiEnrichmentPayload = {
  usageGuide?: string;
  synonymComparison?: { focus: string; pairs: { a: string; b: string; whenToUse: string }[] };
  collocations?: string[];
  commonMistakes?: { wrong: string; right: string; why: string }[];
  personalizedExamples?: { zh: string; pinyin?: string; en?: string }[];
  generatedAt: number;
  /** true once the learner edited the generated content */
  edited?: boolean;
};

/** Cached AI enrichment for a single dictionary entity (db v7). */
export type AiEnrichmentRow = {
  id: string; // uuid
  targetType: 'word' | 'character';
  targetKey: string;
  payload: AiEnrichmentPayload;
  createdAt: number;
  updatedAt: number;
};

/** AI-generated analysis payload for a reader passage (db v7). */
export type PassageAnalysisPayload = {
  sentenceTranslations: { zh: string; en: string }[];
  /** spans are char index ranges into the passage text */
  grammarStructures: { pattern: string; spans: { start: number; end: number }[]; explanation: string }[];
  vocabNotes: { word: string; note: string }[];
  generatedAt: number;
  /** true once the learner edited the generated content */
  edited?: boolean;
};

/** Cached AI analysis of a reader passage (db v7). */
export type PassageAnalysisRow = {
  id: string; // uuid
  passageId: string;
  payload: PassageAnalysisPayload;
  createdAt: number;
  updatedAt: number;
};

// ---------------------------------------------------------------------------
// V4 — Intelligent learning environment (db v8): curriculum hierarchy,
// knowledge graph, tutor plans, completion summaries, practice sessions.
// All tables are ADDITIVE: every existing row keeps validating.
// ---------------------------------------------------------------------------

/** The kind of entity a knowledge-graph edge endpoint refers to. */
export type KnowledgeEntityType = 'character' | 'word' | 'grammar' | 'lesson' | 'chapter' | 'section';

/** A stable reference to a knowledge-base entity. */
export type KnowledgeEntityRef = {
  type: KnowledgeEntityType;
  key: string;
};

/** Persistent lesson-to-lesson relationships (db v8). */
export type LessonRelationType =
  | 'prerequisite'
  | 'builds-on'
  | 'continues'
  | 'contrasts-with'
  | 'explains'
  | 'uses-vocabulary'
  | 'teaches-grammar'
  | 'example-of'
  | 'related-to'
  | 'review-of';

export type LessonRelationRow = {
  id: string; // uuid
  fromLessonId: string;
  toLessonId: string;
  relation: LessonRelationType;
  note?: string;
  /** how the edge was created */
  origin: 'ai' | 'manual' | 'system';
  createdAt: number;
};

/**
 * Knowledge-graph edge between any two entities (db v8). Flat from/to fields
 * so Dexie can index both directions. `relation` is an open string from the
 * KNOWN_EDGE_RELATIONS registry (see lib/knowledge/relations.ts).
 */
export type KnowledgeEdgeRow = {
  id: string; // uuid
  fromType: KnowledgeEntityType;
  fromKey: string;
  toType: KnowledgeEntityType;
  toKey: string;
  relation: string;
  note?: string;
  origin: 'ai' | 'manual' | 'system';
  createdAt: number;
};

/** One node of the persistent curriculum hierarchy (db v8):
 *  Learning Path → Track → Chapter → Section. Lessons attach via
 *  `chapterId` (existing) or `sectionId` (V4 additive field on LessonRow). */
export type CurriculumNodeType = 'path' | 'track' | 'chapter' | 'section';

export type CurriculumNodeRow = {
  id: string;
  nodeType: CurriculumNodeType;
  /** null only for path nodes */
  parentId: string | null;
  /** legacy track key mirrored for chapters (hsk3, grammar-structures…) */
  track?: string;
  /** order within the parent */
  number: number;
  title: string;
  summary?: string;
  objectives?: string[];
  wordCount?: number;
  /** static curriculum / user-created / AI-generated — distinguishable origins */
  origin: 'catalogue' | 'user' | 'ai';
  createdAt: number;
  updatedAt: number;
};

/** Structured lesson-completion summary — the compact continuity record
 *  future AI packets consume (detailed attempts stay in db.attempts). */
export type LessonCompletionSummaryRow = {
  /** == lessonId (one summary per lesson, upserted) */
  lessonId: string;
  lessonTitle: string;
  generatedAt: number;
  conceptsIntroduced: string[];
  wordsEncountered: string[];
  wordsDemonstrated: string[];
  structuresPractised: string[];
  exerciseStats: {
    total: number;
    correct: number;
    byDimension: Record<string, { total: number; correct: number }>;
  };
  errors: {
    exerciseId: string;
    prompt: string;
    response: string;
    expected: string;
    kind: string;
  }[];
  unresolved?: string[];
  recommendedNextSteps: string[];
  /** one-paragraph narrative for compact packets */
  narrative: string;
};

/** Status lifecycle of an interpreted tutor request (db v8). */
export type TutorPlanStatus =
  | 'interpreted'
  | 'answered'
  | 'saved-lesson'
  | 'saved-note'
  | 'saved-practice'
  | 'discarded'
  | 'error';

/** A persisted AI/learner request interpretation + learning plan (db v8). */
export type TutorPlanRow = {
  id: string; // uuid
  requestText: string;
  intent: string;
  teachingMode?: string;
  /** validated TutorPlan JSON (lib/planner/types.ts) */
  plan: unknown;
  status: TutorPlanStatus;
  /** what the plan produced, once materialized */
  responseRef?: { kind: 'lesson' | 'note' | 'practice' | 'knowledge'; id: string };
  createdAt: number;
  updatedAt: number;
};

/** Targeted-practice session kinds launchable independently of the path. */
export type PracticeKind =
  | 'weak-vocab'
  | 'mistakes'
  | 'tones'
  | 'grammar'
  | 'mixed-review'
  | 'production'
  | 'listening'
  | 'reading'
  | 'handwriting';

/** A user-started targeted practice session (db v8) — results stay linked to
 *  the concepts they exercised, wherever it was launched from. */
export type PracticeSessionRow = {
  id: string; // uuid
  kind: PracticeKind;
  title: string;
  config: {
    length: number;
    /** learner-item / structure keys this session focuses on */
    focusKeys?: string[];
    dimension?: string;
    track?: string;
    lessonId?: string;
  };
  results: {
    itemId?: string;
    key?: string;
    exerciseId?: string;
    correct: boolean;
    at: number;
    dimension?: string;
  }[];
  startedAt: number;
  endedAt?: number;
  completed: boolean;
  /** where this practice was launched from */
  origin?: { kind: 'inspector' | 'tutor' | 'review' | 'curriculum'; key?: string };
};

/** Learner preferences that steer AI teaching behaviour (stored on the
 *  settings row under `tutor`, db v8 — fully optional/backwards compatible). */
export type TutorPreferences = {
  explanationLanguage: 'en' | 'zh' | 'mixed';
  /** 0 = English explanations dominate, 1 = Chinese explanations dominate */
  chineseToEnglishRatio: number;
  pinyinVisibility: 'always' | 'new-only' | 'hover' | 'never';
  /** show character-component breakdowns by default */
  charBreakdown: boolean;
  newVocabDensity: 'low' | 'medium' | 'high';
  exerciseDifficulty: 'gentle' | 'balanced' | 'challenging';
  exampleDomain: 'everyday' | 'technical' | 'mixed';
  explanationDepth: 'concise' | 'standard' | 'deep';
  pronunciationEmphasis: boolean;
  responseLength: 'short' | 'medium' | 'long';
  preferredModalities: string[];
};
