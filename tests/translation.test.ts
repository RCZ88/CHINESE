/**
 * Refinement §3 — translation online-tier failure taxonomy.
 *
 * translateOnlineOutcome must classify WHY the online tier is absent into
 * distinct, actionable classes (provider / network / malformed) so the reader
 * UI can render five distinct states (empty / loading / provider-unavailable /
 * malformed-result / network-error) instead of one collapsed null.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { translateOnlineOutcome } from '../src/lib/translation/translation';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('translateOnlineOutcome — the §3 failure taxonomy', () => {
  it('passes the translation through when the provider answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ translation: 'Hello world.' })));
    const out = await translateOnlineOutcome('你好', 'zh-en');
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.translation).toBe('Hello world.');
  });

  it('classifies 503 provider_not_configured as provider (actionable: configure in Settings)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ error: 'provider_not_configured', message: 'No AI provider key configured.' }, 503),
      ),
    );
    const out = await translateOnlineOutcome('你好', 'zh-en');
    expect(out).toMatchObject({ ok: false, reason: 'provider' });
    if (!out.ok) expect(out.message).toContain('No AI provider key configured');
  });

  it('classifies 502 provider_error (upstream refused) as provider', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'provider_error', message: 'Provider returned 401.' }, 502)),
    );
    const out = await translateOnlineOutcome('你好', 'zh-en');
    expect(out).toMatchObject({ ok: false, reason: 'provider' });
  });

  it('classifies 502 invalid_json as malformed (unusable provider output)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'invalid_json' }, 502)),
    );
    const out = await translateOnlineOutcome('你好', 'zh-en');
    expect(out).toMatchObject({ ok: false, reason: 'malformed' });
  });

  it('classifies empty_translation as malformed, and a blank 200 body as malformed too', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'empty_translation' }, 502)),
    );
    expect(await translateOnlineOutcome('你好', 'zh-en')).toMatchObject({ ok: false, reason: 'malformed' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ translation: '   ' })),
    );
    const blank = await translateOnlineOutcome('你好', 'zh-en');
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.reason).toBe('malformed');
  });

  it('classifies 502 network_error (upstream fetch failed) as network', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'network_error', message: 'connect ECONNREFUSED' }, 502)),
    );
    const out = await translateOnlineOutcome('你好', 'zh-en');
    expect(out).toMatchObject({ ok: false, reason: 'network' });
  });

  it('classifies a rejected client fetch as network (retry re-requests it)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const out = await translateOnlineOutcome('你好', 'zh-en');
    expect(out).toMatchObject({ ok: false, reason: 'network', message: 'Failed to fetch' });
  });

  it('classifies a non-JSON error body without losing the HTTP status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad Gateway', { status: 502 })),
    );
    const out = await translateOnlineOutcome('你好', 'zh-en');
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.reason).toBe('malformed');
      expect(out.message).toContain('502');
    }
  });
});
