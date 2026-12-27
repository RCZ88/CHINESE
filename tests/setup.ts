// HANZI LAB test setup: fake IndexedDB for Dexie + a `window` global so the
// client-only db singleton instantiates in Node.
import 'fake-indexeddb/auto';

(globalThis as { window?: unknown }).window ??= globalThis;
