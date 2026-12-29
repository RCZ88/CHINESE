/**
 * HANZI LAB v5 — canonical JSON + SHA-256 step hashing (Relay Loop, core).
 *
 * Layer: **L6 (idempotence)**. The executor hashes
 * `taskGroupId + '\n' + canonicalJson(steps)` BEFORE the step walk; a hash
 * already present in `RelaySessionRow.stepHashes` short-circuits the round and
 * returns the recorded report VERBATIM (see executor.ts).
 *
 * Canonicalization: a stable stringify with RECURSIVELY SORTED object keys, so
 * two plans whose step objects differ only in key order hash identically.
 * `undefined` values are dropped (mirroring `JSON.stringify` object-member
 * semantics) and array order is preserved (order is semantic in steps).
 *
 * Node-safe: `globalThis.crypto.subtle` (Node ≥ 20 and every secure browser
 * context expose it). No Node builtins, no Dexie, no side effects at module
 * scope.
 */

/** Stable stringify with recursively sorted object keys (canonical JSON). */
export function canonicalJson(value: unknown): string {
  return stringifyStable(value);
}

function stringifyStable(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
      // JSON.stringify maps non-finite numbers to null — mirrored here so the
      // canonical form equals the wire form.
      return JSON.stringify(value) ?? 'null';
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((el) => stringifyStable(el)).join(',')}]`;
      }
      const rec = value as Record<string, unknown>;
      const keys = Object.keys(rec)
        .filter((k) => rec[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${stringifyStable(rec[k])}`).join(',')}}`;
    }
    default:
      // functions / symbols / bigints never occur in parsed plan JSON; 'null'
      // is the honest deterministic rendering if one ever does.
      return 'null';
  }
}

/** SHA-256 hex digest of a UTF-8 string (WebCrypto — Node ≥ 20 / secure browsers). */
export async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'sha256Hex requires globalThis.crypto.subtle (Node ≥ 20 or a secure browser context) — cannot compute the L6 step hash.',
    );
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Layer L6: the idempotence step hash — sha-256 hex of
 * `taskGroupId + '\n' + canonicalJson(steps)`. Two plans with the same
 * taskGroupId and the same step content hash identically regardless of key
 * order; anything else (different taskGroup, different steps) does not.
 */
export async function relayStepHash(taskGroupId: string, steps: unknown): Promise<string> {
  return sha256Hex(`${taskGroupId}\n${canonicalJson(steps)}`);
}
