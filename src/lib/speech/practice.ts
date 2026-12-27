/**
 * HANZI LAB — AI speaking-practice content (refinement §4).
 *
 * A short, structured speaking exercise generated from the learner's level,
 * target vocabulary, grammar and weaknesses (task 'speaking-practice' in the
 * aibridge registry — same provider configuration, guardrails, manual/API/MCP
 * transports and staged two-phase apply as every other AI task).
 *
 * The artifact carries exactly the fields the instruction demands: prompt,
 * model Chinese sentence, pinyin, translation, vocabulary notes, tone focus
 * and optional follow-up prompts. It validates against THIS Zod schema both
 * when generated via API and when pasted/edited manually — the same single
 * contract, never two.
 */
import { z } from 'zod';

export const SPEAKING_PRACTICE_SCHEMA_VERSION = 1;

export const vocabNoteSchema = z.object({
  word: z.string().min(1),
  pinyin: z.string().optional(),
  meaning: z.string().min(1),
  note: z.string().optional(),
});

export const followUpSchema = z.object({
  chinese: z.string().min(1),
  pinyin: z.string().min(1),
  translation: z.string().min(1),
});

export const speakingPracticeSchema = z.object({
  id: z.string().min(1),
  schemaVersion: z.literal(1),
  title: z.string().min(1),
  /** learner level tag, e.g. "HSK2" */
  level: z.string().min(1),
  /** English instruction to the learner — what to say and in which situation */
  prompt: z.string().min(1),
  /** the ONE model spoken sentence to produce */
  chinese: z.string().min(1),
  pinyin: z.string().min(1),
  translation: z.string().min(1),
  vocabularyNotes: z.array(vocabNoteSchema).min(1).max(8),
  /** e.g. "3-3 sandhi", "half-third tone", "neutral tone on 吗" */
  toneFocus: z.array(z.string().min(1)).min(1).max(5),
  grammarFocus: z.array(z.string().min(1)).max(4).optional(),
  followUps: z.array(followUpSchema).max(3).optional(),
  /** which FSRS dimension this drill feeds when self-assessed */
  dimension: z.enum(['pronunciation', 'tones', 'production']),
  source: z.enum(['ai-generated', 'manual']),
  createdAt: z.number(),
});

export type SpeakingPractice = z.infer<typeof speakingPracticeSchema>;

/** A validated example (used by tests AND rendered into the task contract). */
export const SPEAKING_PRACTICE_EXAMPLE: SpeakingPractice = {
  id: 'spk_example_1',
  schemaVersion: 1,
  title: 'Asking a friend for help',
  level: 'HSK2',
  prompt:
    'Your classmate is free this weekend. Ask them for a favor: say you want them to help you practise speaking Chinese, and thank them.',
  chinese: '这个周末你有空吗？我想请你帮我练习说中文。',
  pinyin: 'zhège zhōumò nǐ yǒu kòng ma? wǒ xiǎng qǐng nǐ bāng wǒ liànxí shuō zhōngwén.',
  translation: 'Are you free this weekend? I would like to ask you to help me practise speaking Chinese.',
  vocabularyNotes: [
    { word: '周末', pinyin: 'zhōumò', meaning: 'weekend', note: 'time word — can start the sentence as topic' },
    { word: '有空', pinyin: 'yǒu kòng', meaning: 'to have free time', note: 'verb-object; negate with 没(有)空' },
    { word: '练习', pinyin: 'liànxí', meaning: 'to practise', note: 'takes another verb after it: 练习说中文' },
  ],
  toneFocus: ['half-third tone before 4th: 有空', 'neutral tone on 吗'],
  grammarFocus: ['请 + person + help-verb phrase (embedded requests)', 'question particle 吗'],
  dimension: 'pronunciation',
  source: 'ai-generated',
  createdAt: 1700000000000,
};

/**
 * Validate + normalize a speaking-practice artifact. Returns per-path issues
 * (field-adjacent display) — never throws.
 */
export function validateSpeakingPractice(input: unknown): {
  ok: boolean;
  data?: SpeakingPractice;
  issues: string[];
} {
  const res = speakingPracticeSchema.safeParse(input);
  if (!res.success) {
    return { ok: false, issues: res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  }
  return { ok: true, data: res.data, issues: [] };
}

/**
 * Extract a JSON object from pasted AI text (fences or bare object) — the same
 * tolerant extraction the lesson import path uses.
 */
export function extractJsonFromText(text: string): unknown | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = (fenced ? [fenced[1]] : [text]).concat(
    text.includes('{') ? [text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)] : [],
  );
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* try next candidate */
    }
  }
  return null;
}
