/**
 * Spotlight tour steps (V5.8 §1.8) — replayable walkthrough over the six
 * landmark features. Each step targets a `[data-tour=…]` element; when the
 * step lives on another route the overlay navigates there first.
 */

export type TourStep = {
  id: string;
  /** route the highlight lives on; overlay navigates when off-route */
  route?: string;
  /** data-tour target id (falls back to a centered card if missing) */
  target?: string;
  title: string;
  zh: string;
  body: string;
};

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'pinned',
    route: '/',
    target: 'pinned-bar',
    title: 'Pinned Shortcuts',
    zh: '常用快捷',
    body: 'Your most-used pages live here — curate them with the Pin/Pinned buttons inside any Atlas wing card. They persist on this device.',
  },
  {
    id: 'cmdk',
    route: '/',
    target: 'cmdk-launcher',
    title: 'Ctrl+K Command Palette',
    zh: '命令面板',
    body: 'Pages & Navigation always rank first while you type; vocabulary, grammar and notes group underneath. Try typing "rev" or "dic".',
  },
  {
    id: 'wings',
    route: '/atlas',
    target: 'wings-grid',
    title: '2.5D Regional Wings',
    zh: '书院行图',
    body: 'Four living dioramas — spring parallax, opening doors, a counter-parallax moon gate, scholar lamp and the counter-rotating armillary. Click Gust 阵风 to send wind through every courtyard.',
  },
  {
    id: 'review',
    route: '/review',
    target: 'review-stage',
    title: 'Spoiler-Free Review Shrine',
    zh: '温故盲卡',
    body: 'The card front shows only the hanzi (optional Front Pinyin). Notes, definitions and FSRS metadata stay hidden until you press Reveal — then the cinnabar seal stamps in.',
  },
  {
    id: 'pinyin',
    route: '/learn',
    target: 'lesson-pinyin',
    title: 'Pinyin Toggles & Highlight-to-Dictionary',
    zh: '拼音与划词',
    body: 'All Pinyin flips the whole lesson; every section keeps its own independent Pinyin toggle. Highlight any hanzi with your mouse to open the Hanzi Visualizer and the Side Dictionary drawer.',
  },
  {
    id: 'aispec',
    route: '/',
    target: 'ai-spec-btn',
    title: 'Copy AI Spec & Relay',
    zh: '灵枢协议',
    body: 'One click copies the full app map plus valid hanzi.plan.v1 JSON payloads (create_passage, create_lesson, link_lessons, ask_human) so any external AI chat can drive HANZI LAB cleanly.',
  },
];
