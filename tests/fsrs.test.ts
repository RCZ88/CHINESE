/**
 * FSRS anti-burnout tests (patch §2.4): sibling burying (max ONE track per item
 * per day), evidence propagation soft credit, and the full rateCard evidence
 * ledger (attempt row + append-only event + audit).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import { ensureReviewCard, addWordToReview, rateCard, dueCards, dueCount } from '@/lib/fsrs/fsrs';
import { ensureItem } from '@/lib/learner/model';
import { Rating } from 'ts-fsrs';

beforeEach(async () => {
  await Promise.all([
    db.learnerItems.clear(),
    db.reviewCards.clear(),
    db.reviewLogs.clear(),
    db.attempts.clear(),
    db.auditEvents.clear(),
    db.events.clear(),
  ]);
});

describe('FSRS-6 anti-burnout scheduling', () => {
  it('creates cards per (item, track) — 4 tracks, not 11 dimensions', async () => {
    const card = await addWordToReview('学习', { track: 'recall-pinyin-tones', traditional: '學習', hsk: 1 });
    expect(card.track).toBe('recall-pinyin-tones');
    expect(card.dimension).toBe('pinyin');
    expect(card.id).toContain(':recall-pinyin-tones');
  });

  it('sibling burying: rating one track buries the others until tomorrow', async () => {
    const item = await ensureItem('word', '考试');
    const c1 = await ensureReviewCard(item.id, 'recognition-listening');
    const c2 = await ensureReviewCard(item.id, 'recall-pinyin-tones');
    await ensureReviewCard(item.id, 'production-cloze');

    await rateCard(c1, Rating.Good);

    const after = await db.reviewCards.where('itemId').equals(item.id).toArray();
    const buried = after.filter((r) => (r.buriedUntil ?? 0) > Date.now());
    expect(buried.length).toBe(2); // the two NON-rated siblings
    expect(after.find((r) => r.id === c2.id)?.buriedUntil).toBeGreaterThan(Date.now());

    // due queue serves at most one card for this item while siblings are buried
    const due = await dueCards();
    expect(due.filter((d) => d.itemId === item.id).length).toBeLessThanOrEqual(1);
    expect(await dueCount()).toBeLessThanOrEqual(1);
  });

  it('rateCard writes the full evidence ledger (attempt + event + audit + review log)', async () => {
    const item = await ensureItem('word', '笔记');
    const card = await ensureReviewCard(item.id, 'recognition-listening');
    await rateCard(card, Rating.Hard, { response: 'x' });

    expect(await db.attempts.count()).toBe(1);
    expect(await db.reviewLogs.count()).toBe(1);
    expect(await db.events.count()).toBe(1);
    const evt = (await db.events.toArray())[0];
    expect(evt.type).toBe('ReviewAttemptLogged');
    const audits = await db.auditEvents.toArray();
    expect(audits.some((a) => a.action === 'card-rated')).toBe(true);
  });

  it('evidence propagation: passing recall soft-credits recognition (bounded at learning)', async () => {
    const item = await ensureItem('word', '复习');
    const card = await ensureReviewCard(item.id, 'recall-pinyin-tones');
    await rateCard(card, Rating.Good);

    const after = await db.learnerItems.get(item.id);
    // primary dimension climbs one step (unseen -> encountered); recognition
    // receives conservative soft credit one step further (-> learning)
    expect(after?.dimensions.pinyin?.state).toBe('encountered');
    expect(after?.dimensions.recognition?.state).toBe('learning');
  });

  it('a harder production pass grants NO mastery leap (ladder is one step)', async () => {
    const item = await ensureItem('word', '预习');
    const card = await ensureReviewCard(item.id, 'production-cloze');
    await rateCard(card, Rating.Easy);
    const after = await db.learnerItems.get(item.id);
    expect(after?.dimensions.production?.state).toBe('encountered'); // one step only
  });
});
