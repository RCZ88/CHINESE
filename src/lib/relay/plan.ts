/**
 * hanzi.plan.v1 — the Relay plan contract (V5.8 §1.9).
 *
 * An external AI drives HANZI LAB round-by-round:
 *   READ rounds (query ops) return data in the HTTP response;
 *   WRITE rounds (create/link ops) are STAGED into the pending-review
 *   queue (the same two-phase Inspect → Approve & Apply flow as every
 *   other AI changeset — nothing is applied on arrival);
 *   ask_human stops the loop until the human answers in the app.
 *
 * Pure zod schemas — shared by the /api/relay route (validation) and the
 * Copy AI Spec manifest (examples). No DOM, no db: unit-testable anywhere.
 */
import { z } from 'zod';

export const RELAY_SCHEMA_ID = 'hanzi.plan.v1';
export const RELAY_SCHEMA_VERSION = 1;

export const relayOps = {
  query_lessons: z.object({
    op: z.literal('query_lessons'),
    filter: z
      .object({
        level: z.string().max(40).optional(),
        sectionId: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .optional(),
  }),
  create_passage: z.object({
    op: z.literal('create_passage'),
    title: z.string().trim().max(160).optional(),
    /** simplified-Chinese reading text, 1..4000 chars */
    text: z.string().trim().min(1).max(4000),
  }),
  create_lesson: z.object({
    op: z.literal('create_lesson'),
    /**
     * A full lesson object — validated against the real lesson schema at
     * stage time by the bridge; here we only require the load-bearing keys
     * so the 400 is early and explanatory.
     */
    lesson: z
      .object({
        title: z.string().trim().min(1).max(200),
        blocks: z.array(z.unknown()).max(60),
        sections: z.array(z.unknown()).max(60).optional(),
      })
      .passthrough(),
  }),
  link_lessons: z.object({
    op: z.literal('link_lessons'),
    fromLessonId: z.string().min(1).max(80),
    toLessonId: z.string().min(1).max(80),
    relation: z.enum([
      'prerequisite',
      'builds-on',
      'continues',
      'contrasts-with',
      'explains',
      'uses-vocabulary',
      'teaches-grammar',
      'example-of',
      'related-to',
      'review-of',
    ]),
    note: z.string().max(400).optional(),
  }),
  ask_human: z.object({
    op: z.literal('ask_human'),
    question: z.string().trim().min(1).max(1000),
    context: z.string().max(2000).optional(),
  }),
} as const;

export const relayOpSchema = z.discriminatedUnion('op', [
  relayOps.query_lessons,
  relayOps.create_passage,
  relayOps.create_lesson,
  relayOps.link_lessons,
  relayOps.ask_human,
]);

export const relayRoundSchema = z.object({
  round: z.number().int().min(1).max(40),
  /** READ returns data, WRITE stages changesets, STOP hands control back */
  mode: z.enum(['READ', 'WRITE', 'STOP']),
  ops: z.array(relayOpSchema).min(1).max(12),
});

export const relayPlanSchema = z.object({
  schema: z.literal(RELAY_SCHEMA_ID),
  version: z.literal(RELAY_SCHEMA_VERSION),
  /** one line the human reads before approving anything */
  goal: z.string().trim().min(1).max(300),
  rounds: z.array(relayRoundSchema).min(1).max(20),
});

export type RelayOp = z.infer<typeof relayOpSchema>;
export type RelayPlan = z.infer<typeof relayPlanSchema>;

/** READ ops answer in-band; WRITE ops stage; ask_human is always a STOP. */
export const READ_OPS = ['query_lessons'] as const;

export function isReadOp(op: RelayOp): boolean {
  return (READ_OPS as readonly string[]).includes(op.op);
}
