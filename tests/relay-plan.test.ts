/**
 * V5.8 §1.9 — hanzi.plan.v1 relay contract + Copy AI Spec manifest.
 *
 *  - every example payload embedded in the Copy AI Spec manifest must parse
 *    against the real relayPlanSchema (copy-paste-valid, by construction)
 *  - malformed plans are rejected with issue paths (422 semantics)
 *  - the staged task artifacts pass the bridge's own zod TASK_SCHEMAS
 *    (passage / lesson-link / ask-human) and produce honest diff previews
 *  - the manifest covers every route and all five ops
 */
import { describe, it, expect } from 'vitest';
import { relayPlanSchema, isReadOp, type RelayPlan } from '@/lib/relay/plan';
import { buildSpecManifest, buildSpecText } from '@/lib/relay/spec';
import { parseTaskArtifact, diffForTask } from '@/lib/aibridge/tasks';
import { RELAY_TASKS } from '@/lib/aibridge/types';
import { ALL_ROUTES } from '@/lib/nav/wings';
import { relayOps } from '@/lib/relay/plan';
import { z } from 'zod';

const manifest = buildSpecManifest();

/** extract each ```json block from the spec text and parse it as a plan */
function specExamples(): { op: string; plan: unknown }[] {
  const text = buildSpecText();
  const blocks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  const out: { op: string; plan: unknown }[] = [];
  const titles = [...text.matchAll(/### (.+)/g)].map((m) => m[1]);
  blocks.forEach((block, i) => {
    out.push({ op: titles[i] ?? `block-${i}`, plan: JSON.parse(block) });
  });
  return out;
}

describe('relayPlanSchema — every spec example is copy-paste-valid', () => {
  it('the manifest embeds exactly the five ops', () => {
    expect(manifest.relay.ops).toEqual(['query_lessons', 'create_passage', 'create_lesson', 'link_lessons', 'ask_human']);
  });

  it('every JSON block in the spec text parses against the real schema', () => {
    const examples = specExamples();
    expect(examples.length).toBe(5);
    for (const { op, plan } of examples) {
      const res = relayPlanSchema.safeParse(plan);
      expect(res.success, `${op} example must parse`).toBe(true);
    }
  });

  it('parsed plans expose rounds/ops with the right modes', () => {
    for (const { plan } of specExamples()) {
      const parsed = relayPlanSchema.parse(plan) as RelayPlan;
      expect(parsed.schema).toBe('hanzi.plan.v1');
      expect(parsed.version).toBe(1);
      expect(parsed.rounds.length).toBeGreaterThan(0);
      expect(parsed.goal.length).toBeGreaterThan(0);
      for (const round of parsed.rounds) {
        expect(['READ', 'WRITE', 'STOP']).toContain(round.mode);
        expect(round.ops.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('relayPlanSchema — rejections', () => {
  it('rejects the wrong schema id', () => {
    expect(
      relayPlanSchema.safeParse({ schema: 'hanzi.plan.v2', version: 1, goal: 'x', rounds: [{ round: 1, mode: 'READ', ops: [{ op: 'query_lessons' }] }] }).success,
    ).toBe(false);
  });

  it('rejects unknown ops', () => {
    expect(
      relayPlanSchema.safeParse({ schema: 'hanzi.plan.v1', version: 1, goal: 'x', rounds: [{ round: 1, mode: 'WRITE', ops: [{ op: 'drop_database' }] }] }).success,
    ).toBe(false);
  });

  it('rejects empty rounds / blank goals / oversized passage text', () => {
    expect(relayPlanSchema.safeParse({ schema: 'hanzi.plan.v1', version: 1, goal: 'x', rounds: [] }).success).toBe(false);
    expect(relayPlanSchema.safeParse({ schema: 'hanzi.plan.v1', version: 1, goal: '   ', rounds: [{ round: 1, mode: 'READ', ops: [{ op: 'query_lessons' }] }] }).success).toBe(false);
    expect(
      relayPlanSchema.safeParse({
        schema: 'hanzi.plan.v1',
        version: 1,
        goal: 'x',
        rounds: [{ round: 1, mode: 'WRITE', ops: [{ op: 'create_passage', text: 'a'.repeat(4001) }] }],
      }).success,
    ).toBe(false);
  });

  it('rejects a link_lessons with an invalid relation', () => {
    expect(
      relayPlanSchema.safeParse({
        schema: 'hanzi.plan.v1',
        version: 1,
        goal: 'x',
        rounds: [{ round: 1, mode: 'WRITE', ops: [{ op: 'link_lessons', fromLessonId: 'a', toLessonId: 'b', relation: 'next-up' }] }],
      }).success,
    ).toBe(false);
  });

  it('isReadOp classifies query_lessons as the only READ op', () => {
    expect(isReadOp({ op: 'query_lessons' })).toBe(true);
    expect(isReadOp({ op: 'create_passage', text: 't' })).toBe(false);
    expect(isReadOp({ op: 'ask_human', question: 'q' })).toBe(false);
  });
});

describe('relay → bridge staging (task registry)', () => {
  it('the three relay tasks exist in the AiTaskType registry', () => {
    expect([...RELAY_TASKS]).toEqual(['passage', 'lesson-link', 'ask-human']);
  });

  it('create_passage artifact passes the passage schema', () => {
    const res = parseTaskArtifact('passage', { title: 'Relay passage', text: '虽然人工智能发展得很快。', source: 'paste' });
    expect(res.ok).toBe(true);
    // defaults kick in for missing optional fields
    expect((res.data as { source: string }).source).toBe('paste');
  });

  it('an empty passage text is rejected with issue paths', () => {
    const res = parseTaskArtifact('passage', { title: 'x', text: '   ' });
    expect(res.ok).toBe(false);
    expect(res.issues.join('\n')).toContain('text');
  });

  it('link_lessons + ask_human artifacts validate and diff honestly', () => {
    const link = parseTaskArtifact('lesson-link', { fromLessonId: 'l1', toLessonId: 'l2', relation: 'prerequisite' });
    expect(link.ok).toBe(true);
    const linkDiff = diffForTask('lesson-link', link.data);
    expect(linkDiff.summary).toContain('l1');
    expect(linkDiff.summary).toContain('prerequisite');
    expect(linkDiff.deletions).toEqual([]);

    const ask = parseTaskArtifact('ask-human', { question: 'Pinyin on every word?', context: 'reader is on learning-only' });
    expect(ask.ok).toBe(true);
    const askDiff = diffForTask('ask-human', ask.data);
    expect(askDiff.summary).toContain('Pinyin on every word?');
    expect(askDiff.deletions).toEqual([]);

    const passageDiff = diffForTask('passage', { title: 'T', text: '你好世界' });
    expect(passageDiff.additions[0]).toContain('4 chars');
    expect(passageDiff.deletions).toEqual([]);
  });

  it('the zod op schemas are exported for the API route reuse', () => {
    expect(relayOps.create_passage).toBeInstanceOf(z.ZodObject);
    expect(relayOps.ask_human).toBeInstanceOf(z.ZodObject);
  });
});

describe('Copy AI Spec manifest completeness', () => {
  it('documents every navigable route with a description', () => {
    const hrefs = manifest.routes.map((r) => r.href);
    for (const route of ALL_ROUTES) {
      expect(hrefs, `manifest missing ${route.href}`).toContain(route.href);
    }
    for (const r of manifest.routes) {
      expect(r.what.length).toBeGreaterThan(10);
      expect(r.zh.length).toBeGreaterThan(0);
    }
  });

  it('explains the Round-by-Round workflow and auth', () => {
    expect(manifest.relay.workflow).toContain('READ');
    expect(manifest.relay.workflow).toContain('WRITE');
    expect(manifest.relay.workflow).toContain('STOP');
    expect(manifest.relay.endpoint).toContain('/api/relay');
    expect(manifest.relay.auth).toContain('token');
  });

  it('spec text is a self-contained markdown manifest', () => {
    const text = buildSpecText();
    expect(text).toContain('# HANZI LAB 5.8');
    expect(text).toContain('## Routes');
    expect(text).toContain('## Valid hanzi.plan.v1 payloads');
    expect(text).toContain('create_passage');
    expect(text).toContain('create_lesson');
    expect(text).toContain('link_lessons');
    expect(text).toContain('ask_human');
    expect(text).toContain('query_lessons');
  });
});
