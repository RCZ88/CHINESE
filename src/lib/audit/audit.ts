/**
 * HANZI LAB — Audit trail. Every learner-state change, import, review and
 * override is recorded so the learner can inspect how their model evolved.
 */
import { ulid } from 'ulid';
import { db } from '../db/db';
import type { AuditEventRow } from '../domain/types';

export async function recordAudit(
  event: Omit<AuditEventRow, 'id' | 'ts'> & { ts?: number },
): Promise<void> {
  await db.auditEvents.put({
    id: ulid(),
    ts: event.ts ?? Date.now(),
    actor: event.actor,
    category: event.category,
    action: event.action,
    subject: event.subject,
    detail: event.detail,
    payload: event.payload,
  });
}

export async function listAuditEvents(limit = 200): Promise<AuditEventRow[]> {
  const rows = await db.auditEvents.toCollection().reverse().limit(limit).toArray();
  return rows;
}

export async function auditCount(): Promise<number> {
  return db.auditEvents.count();
}
