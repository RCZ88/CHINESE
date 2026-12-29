/**
 * v5 prompt-compiler tests — the autonomy prompt tiers (Workstream 3).
 *
 *  - FULL prompt: learner context + network topology + request + the capability
 *    manifest + output contract EXACTLY ONCE (regression: the manifest used to
 *    be embedded twice, doubling ~2K tokens per prompt).
 *  - LEAN prompt: a continuation for an already-initialized chat — delta only,
 *    no full profile, no manifest wall.
 */
import { describe, it, expect } from 'vitest';
import { CAPABILITY_MANIFEST, bundleJsonContract, compileFullAutonomyPrompt, compileLeanAutonomyPrompt } from '@/lib/aibridge/manifest';
import type { LearnerContextPacket } from '@/lib/aibridge/types';

const CTX: LearnerContextPacket = {
  version: 2,
  level: 'HSK 3',
  knownVocab: [{ word: '地铁', state: 'mastered' }],
  weakItems: [{ word: '往往', dimension: 'grammar', state: 'learning' }],
  recentMistakes: [{ prompt: 'cloze · e1', response: '去', expected: '往' }],
  masteredGrammar: ['对…来说'],
  priorLessonSummaries: [{ title: 'Asking Directions', targets: ['北边', '往'] }],
};

describe('compileFullAutonomyPrompt', () => {
  it('embeds the capability manifest EXACTLY once (dedup regression)', () => {
    const { prompt } = compileFullAutonomyPrompt({ context: CTX, networkTopology: 'Lessons (1):\n- l1 "A"', userRequest: '' });
    const occurrences = prompt.split('SYSTEM CAPABILITY MANIFEST').length - 1;
    expect(occurrences).toBe(1);
  });

  it('carries learner context, topology and the request', () => {
    const { prompt, estimatedTokens } = compileFullAutonomyPrompt({
      context: CTX,
      networkTopology: 'Lessons (1):\n- l1 "Asking Directions" 0% complete',
      userRequest: 'focus on transport verbs',
    });
    expect(prompt).toContain('Level: HSK 3');
    expect(prompt).toContain('地铁[mastered]');
    expect(prompt).toContain('Asking Directions');
    expect(prompt).toContain('focus on transport verbs');
    expect(prompt).toContain('CURRENT LESSON NETWORK TOPOLOGY');
    expect(prompt).toContain('OUTPUT CONTRACT');
    expect(prompt).toContain('ai-autonomous-bundle');
    expect(estimatedTokens).toBeGreaterThan(500);
  });

  it('defaults the request to the AI-decides directive when empty', () => {
    const { prompt } = compileFullAutonomyPrompt({ context: CTX });
    expect(prompt).toContain('Choose my next optimal step/lessons');
  });
});

describe('compileLeanAutonomyPrompt', () => {
  it('is a delta continuation — no manifest wall, no full profile', () => {
    const { prompt } = compileLeanAutonomyPrompt({ userRequest: '', deltaLines: ['- Completed lesson: Transport Verbs'] });
    expect(prompt).toContain('Continuing our HANZI LAB session');
    expect(prompt).toContain('- Completed lesson: Transport Verbs');
    expect(prompt).toContain('ai-autonomous-bundle');
    expect(prompt).not.toContain('SYSTEM CAPABILITY MANIFEST');
    expect(prompt).not.toContain('Known vocabulary (state)');
  });

  it('states no-state-changes honestly when the delta is empty', () => {
    const { prompt } = compileLeanAutonomyPrompt({ userRequest: undefined, deltaLines: [] });
    expect(prompt).toContain('No state changes since last sync.');
  });
});

describe('bundleJsonContract', () => {
  it('includes the manifest and every action key', () => {
    const c = bundleJsonContract();
    for (const key of [
      'create_lessons',
      'link_lessons',
      'upsert_curriculum_nodes',
      'update_exclusions',
      'create_practice',
      'create_exam',
      'create_notes_or_groups',
      'set_recommended_next',
      'request_more_context',
    ]) {
      expect(c).toContain(`"${key}"`);
    }
    expect(c).toContain(CAPABILITY_MANIFEST.slice(0, 40));
  });
});
