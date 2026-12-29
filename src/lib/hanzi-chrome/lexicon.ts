/**
 * hanzi-chrome lexicon — the data layer behind <HanziChrome /> (v5.5).
 *
 * Resolution order for any term (word, page title, monument plaque …):
 *   1. UI_LEXICON — curated static entries for every navigation title and
 *      study term used by the app chrome (ported verbatim from the v5.5
 *      North Star `hanzi_lab_sanctuary.html`). Instant, offline, ingest-free.
 *   2. Local dictionary store — `lookupWord` (CC-CEDICT readings) over the
 *      ingested offline pack; `lookupCharMeta` for radicals/stroke counts.
 *   3. pinyin-pro fallback — tone-marked best-effort reading for any other
 *      Hanzi string.
 *
 * The popover (字词浮窗) additionally surfaces per-character chips: each
 * constituent Hanzi of the term with its own reading and literal meaning.
 */

import { lookupWord, lookupCharMeta } from '@/lib/dictionary/dictionary';
import { pinyinForText, numberedToMarked } from '@/lib/pinyin/pinyin';
import type { LearnerState } from '@/lib/domain/types';

export type ChromeMastery = 'mastered' | 'learning' | 'unseen';

export type ChromeEntry = {
  /** tone-marked pinyin, e.g. "shū yuàn zǒng lǎn" */
  py: string;
  /** concise English meaning */
  en: string;
  /** mastery hint for the dot colors (mastered=jade, learning=ochre, unseen=indigo) */
  state: ChromeMastery;
  /** curated related compounds (Constellation preview) */
  compounds?: string[];
};

export type ChromeCharEntry = ChromeEntry & {
  strokes?: number;
  radical?: string;
  decomp?: string;
};

/** Extract unique CJK characters from a string, in order of first appearance. */
export function extractHanzi(term: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ch of term.match(/[\u4e00-\u9fff]/g) ?? []) {
    if (!seen.has(ch)) {
      seen.add(ch);
      out.push(ch);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Curated UI lexicon — every navigation title & study term in the chrome.
// (py/en/compounds ported from the v5.5 North Star; state = learner-state
// color hint for the mastery dot.)
// ---------------------------------------------------------------------------

type LexTerm = { py: string; en: string; state: ChromeMastery; compounds?: string[] };

export const UI_LEXICON: Record<string, LexTerm> = {
  // Navigation & view titles
  '行图': { py: 'xíng tú', en: 'Atlas / Architectural Route Map', state: 'learning', compounds: ['旅行', '地图', '实行'] },
  '书院总览': { py: 'shū yuàn zǒng lǎn', en: 'Academy Overview / Dashboard', state: 'mastered', compounds: ['书院', '总览', '书房'] },
  '经络课图': { py: 'jīng luò kè tú', en: 'Meridian Lesson Network', state: 'learning', compounds: ['经络', '课程', '地图'] },
  '字海': { py: 'zì hǎi', en: 'Sea of Characters / Dictionary', state: 'mastered', compounds: ['汉字', '字典', '大海'] },
  '侧栏': { py: 'cè lán', en: 'Sidebar / Side Rail', state: 'learning', compounds: ['侧面', '栏目'] },
  '温故': { py: 'wēn gù', en: 'Review the Old (Spaced Repetition)', state: 'mastered', compounds: ['温习', '故事', '温故知新'] },
  '问师': { py: 'wèn shī', en: 'Consult the Teacher / AI Tutor', state: 'learning', compounds: ['问题', '老师', '师父'] },
  '阅卷': { py: 'yuè juàn', en: 'Read Scrolls / Passage Reader', state: 'learning', compounds: ['阅读', '试卷'] },
  '藏书阁': { py: 'cáng shū gé', en: 'Book-Storing Pavilion / Notes Archive', state: 'unseen', compounds: ['收藏', '书阁', '图书馆'] },
  '书法台': { py: 'shū fǎ tái', en: 'Calligraphy Desk / Handwriting', state: 'learning', compounds: ['书法', '写字', '平台'] },
  '音律': { py: 'yīn lǜ', en: 'Acoustics & Tones / Speaking', state: 'learning', compounds: ['音乐', '规律', '拼音'] },
  '演练': { py: 'yǎn liàn', en: 'Targeted Practice / Drills', state: 'mastered', compounds: ['练习', '演讲', '训练'] },
  '考场': { py: 'kǎo chǎng', en: 'Examination Hall / Exams', state: 'learning', compounds: ['考试', '广场', '现场'] },
  '颁证': { py: 'bān zhèng', en: 'Issue Certificates', state: 'unseen', compounds: ['颁发', '证明'] },
  '考工记': { py: 'kǎo gōng jì', en: 'Record of Craft / Progress Ledger', state: 'unseen', compounds: ['考察', '工作', '记录'] },
  '灵枢': { py: 'líng shū', en: 'Numinous Pivot / AI Bridge', state: 'unseen', compounds: ['灵活', '枢纽'] },
  '工坊': { py: 'gōng fāng', en: 'Artisan Workshop / Settings', state: 'learning', compounds: ['工作', '作坊'] },
  '课室': { py: 'kè shì', en: 'Lesson Classroom / Runner', state: 'learning', compounds: ['上课', '教室'] },
  '拓印': { py: 'tà yìn', en: 'Rubbing Transfer / Photo OCR', state: 'unseen', compounds: ['拓本', '打印'] },
  '深究': { py: 'shēn jiū', en: 'Investigate Deeply / Deep Dive', state: 'learning', compounds: ['深入', '研究'] },
  // Study terms surfaced on cards
  '对……来说': { py: 'duì ... lái shuō', en: 'As for... / From the perspective of...', state: 'learning', compounds: ['对我来说', '说话', '未来'] },
  '当……的时候': { py: 'dāng ... de shí hou', en: 'When / At the time when...', state: 'learning', compounds: ['当时', '时候', '当前'] },
  '我想学习中文': { py: 'wǒ xiǎng xué xí zhōng wén', en: 'I want to study Chinese.', state: 'mastered', compounds: ['学习', '中文', '想法'] },
  '学习': { py: 'xué xí', en: 'To study; to learn', state: 'mastered', compounds: ['学生', '练习', '复习'] },
  '中文': { py: 'zhōng wén', en: 'Chinese language', state: 'mastered', compounds: ['中国', '文化', '文字'] },
  '现实': { py: 'xiàn shí', en: 'Reality; practical', state: 'learning', compounds: ['实现', '现在', '实际'] },
  '实现': { py: 'shí xiàn', en: 'To realize; to achieve', state: 'learning', compounds: ['现实', '实施', '实际'] },
  '汉字': { py: 'hàn zì', en: 'Chinese characters', state: 'mastered' },
  // Monument plaques (regional halls)
  '太和书院': { py: 'tài hé shū yuàn', en: 'Hall of Supreme Harmony Academy', state: 'unseen' },
  '园林水榭': { py: 'yuán lín shuǐ xiè', en: 'Garden Waterside Pavilion', state: 'unseen' },
  '闽南古厝': { py: 'mǐn nán gǔ cuò', en: 'Minnan Heritage Residence', state: 'unseen' },
  '马头墙斋': { py: 'mǎ tóu qiáng zhāi', en: 'Horse-Head Wall Studio', state: 'unseen' },
  '雁塔演武': { py: 'yàn tǎ yǎn wǔ', en: 'Wild Goose Pagoda Drill Court', state: 'unseen' },
  '吊脚吟阁': { py: 'diào jiǎo yín gé', en: 'Cliffside Chanting Pavilion', state: 'unseen' },
};

/** Curated per-character data for popover chips (constituents of chrome terms). */
export const UI_LEXICON_CHARS: Record<string, ChromeCharEntry> = {
  '行': { py: 'xíng', en: 'walk; travel; conduct', state: 'mastered', strokes: 6, radical: '行' },
  '图': { py: 'tú', en: 'map; diagram; chart', state: 'mastered', strokes: 8, radical: '囗' },
  '书': { py: 'shū', en: 'book; calligraphy; write', state: 'mastered', strokes: 4, radical: '乙' },
  '院': { py: 'yuàn', en: 'courtyard; academy; hall', state: 'mastered', strokes: 9, radical: '阝' },
  '总': { py: 'zǒng', en: 'overall; chief; always', state: 'mastered', strokes: 9, radical: '心' },
  '览': { py: 'lǎn', en: 'view; inspect; overview', state: 'learning', strokes: 9, radical: '见' },
  '经': { py: 'jīng', en: 'meridian; classic; pass through', state: 'learning', strokes: 8, radical: '纟' },
  '络': { py: 'luò', en: 'network; web; connect', state: 'learning', strokes: 9, radical: '纟' },
  '课': { py: 'kè', en: 'lesson; course; class', state: 'mastered', strokes: 10, radical: '讠' },
  '字': { py: 'zì', en: 'character; word; script', state: 'mastered', strokes: 6, radical: '子' },
  '海': { py: 'hǎi', en: 'sea; ocean; vast collection', state: 'mastered', strokes: 10, radical: '氵' },
  '侧': { py: 'cè', en: 'side; lateral', state: 'learning', strokes: 8, radical: '亻' },
  '栏': { py: 'lán', en: 'rail; column; balustrade', state: 'learning', strokes: 9, radical: '木' },
  '温': { py: 'wēn', en: 'warm; review gently', state: 'mastered', strokes: 12, radical: '氵' },
  '故': { py: 'gù', en: 'old; former; reason', state: 'mastered', strokes: 9, radical: '攵' },
  '问': { py: 'wèn', en: 'ask; inquire', state: 'mastered', strokes: 6, radical: '门' },
  '师': { py: 'shī', en: 'teacher; master', state: 'mastered', strokes: 6, radical: '巾' },
  '阅': { py: 'yuè', en: 'read; inspect', state: 'learning', strokes: 10, radical: '门' },
  '卷': { py: 'juàn', en: 'scroll; volume; exam paper', state: 'learning', strokes: 8, radical: '卩' },
  '藏': { py: 'cáng', en: 'store; treasure; hide', state: 'unseen', strokes: 17, radical: '艹' },
  '阁': { py: 'gé', en: 'pavilion; chamber', state: 'unseen', strokes: 9, radical: '门' },
  '法': { py: 'fǎ', en: 'method; law; standard', state: 'mastered', strokes: 8, radical: '氵' },
  '台': { py: 'tái', en: 'terrace; desk; platform', state: 'mastered', strokes: 5, radical: '口' },
  '音': { py: 'yīn', en: 'sound; tone; music', state: 'mastered', strokes: 9, radical: '音' },
  '律': { py: 'lǜ', en: 'rhythm; pitch; law', state: 'learning', strokes: 9, radical: '彳' },
  '演': { py: 'yǎn', en: 'practice; perform; evolve', state: 'learning', strokes: 14, radical: '氵' },
  '练': { py: 'liàn', en: 'practice; drill; train', state: 'mastered', strokes: 8, radical: '纟' },
  '考': { py: 'kǎo', en: 'examine; test; verify', state: 'mastered', strokes: 6, radical: '耂' },
  '场': { py: 'chǎng', en: 'courtyard; arena; venue', state: 'mastered', strokes: 6, radical: '土' },
  '工': { py: 'gōng', en: 'craft; work; labor', state: 'mastered', strokes: 3, radical: '工' },
  '记': { py: 'jì', en: 'record; note; remember', state: 'mastered', strokes: 5, radical: '讠' },
  '灵': { py: 'líng', en: 'spirit; agile; numinous', state: 'learning', strokes: 7, radical: '火' },
  '枢': { py: 'shū', en: 'pivot; hinge; hub', state: 'unseen', strokes: 8, radical: '木' },
  '坊': { py: 'fāng', en: 'workshop; lane; studio', state: 'learning', strokes: 7, radical: '土' },
  '我': { py: 'wǒ', en: 'I; me; self', state: 'mastered', strokes: 7, radical: '戈' },
  '想': { py: 'xiǎng', en: 'want; think; miss', state: 'mastered', strokes: 13, radical: '心' },
  '学': { py: 'xué', en: 'learn; study; academy', state: 'mastered', strokes: 8, radical: '子' },
  '习': { py: 'xí', en: 'practice; habit; review', state: 'mastered', strokes: 3, radical: '乙' },
  '中': { py: 'zhōng', en: 'middle; center; China', state: 'mastered', strokes: 4, radical: '丨' },
  '文': { py: 'wén', en: 'script; language; culture', state: 'mastered', strokes: 4, radical: '文' },
  '对': { py: 'duì', en: 'toward; right; pair', state: 'mastered', strokes: 5, radical: '寸' },
  '来': { py: 'lái', en: 'come; arrive', state: 'mastered', strokes: 7, radical: '木' },
  '说': { py: 'shuō', en: 'speak; explain; say', state: 'mastered', strokes: 9, radical: '讠' },
  '当': { py: 'dāng', en: 'when; serve as; match', state: 'learning', strokes: 6, radical: '彐' },
  '时': { py: 'shí', en: 'time; season; hour', state: 'mastered', strokes: 7, radical: '日' },
  '候': { py: 'hòu', en: 'wait; season; time', state: 'learning', strokes: 10, radical: '亻' },
  '着': { py: 'zhe', en: 'continuous state particle', state: 'mastered', strokes: 11, radical: '目' },
  '更': { py: 'gèng', en: 'even more; further', state: 'mastered', strokes: 7, radical: '曰' },
  '颁': { py: 'bān', en: 'confer; bestow', state: 'unseen', strokes: 10, radical: '页' },
  '证': { py: 'zhèng', en: 'proof; certificate', state: 'unseen', strokes: 7, radical: '讠' },
  '室': { py: 'shì', en: 'room; chamber', state: 'learning', strokes: 9, radical: '宀' },
  '拓': { py: 'tà', en: 'make a rubbing; expand', state: 'unseen', strokes: 8, radical: '扌' },
  '印': { py: 'yìn', en: 'print; seal; imprint', state: 'unseen', strokes: 5, radical: '卩' },
  '究': { py: 'jiū', en: 'investigate; after all', state: 'learning', strokes: 7, radical: '穴' },
  '深': { py: 'shēn', en: 'deep; profound', state: 'learning', strokes: 11, radical: '氵' },
};

/** Map a full LearnerState onto the 3-step chrome mastery scale. */
export function learnerStateToMastery(s: LearnerState | undefined): ChromeMastery {
  if (s === 'mastered' || s === 'familiar' || s === 'dormant') return 'mastered';
  if (s === 'learning' || s === 'encountered') return 'learning';
  return 'unseen';
}

/** Tone-marked pinyin for arbitrary Hanzi text (pinyin-pro fallback). */
export function pinyinFallback(text: string): string {
  return pinyinForText(text, 'tone').join(' ');
}

/**
 * Resolve a term for the chrome popover: curated lexicon first, then the
 * local dictionary store, then pinyin fallback. Never throws — fully local.
 */
export async function resolveChromeEntry(term: string): Promise<ChromeEntry> {
  const curated = UI_LEXICON[term];
  if (curated) {
    return { py: curated.py, en: curated.en, state: curated.state, compounds: curated.compounds };
  }
  try {
    const word = await lookupWord(term);
    if (word && word.r.length > 0) {
      return {
        py: numberedToMarked(word.r[0].p || pinyinFallback(term)),
        en: word.r[0].d[0]?.split(/[;/]/)[0]?.trim() || 'Chinese term',
        state: 'learning',
      };
    }
  } catch {
    /* dictionary not ingested — fall through */
  }
  return { py: pinyinFallback(term), en: 'Chinese term', state: 'unseen' };
}

/**
 * Resolve a single character chip: curated char data first, then charMeta
 * from the store (radical/strokes/decomposition), then per-char pinyin
 * fallback. CharacterMeta carries no pinyin — readings come from the
 * curated lexicon or pinyin-pro.
 */
export async function resolveCharChip(char: string): Promise<ChromeCharEntry> {
  const curated = UI_LEXICON_CHARS[char];
  if (curated) return curated;
  const base: ChromeCharEntry = { py: pinyinFallback(char), en: 'character', state: 'unseen' };
  try {
    const meta = await lookupCharMeta(char);
    if (meta) {
      return {
        ...base,
        en: 'character',
        strokes: meta.strokeCount ?? undefined,
        radical: meta.radical ?? undefined,
        decomp: meta.decomposition ?? undefined,
      };
    }
  } catch {
    /* fall through */
  }
  return base;
}
