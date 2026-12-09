import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'apollo-cache-'));
const cachePath = path.join(tmpDir, 'apollo-cache.json');
process.env.APOLLO_CACHE_PATH = cachePath;

const { selectUpcomingCachedEntries } = await import('../src/apollo-cache.js');
const { scrapeApollo } = await import('../src/adapters/apollo.js');

const entry = (date, time) => ({
  cinema: 'Apollo Kinas Akropolis',
  title: 'Film',
  date,
  time,
  starts_at: `${date}T${time}:00+02:00`,
});

test('selectUpcomingCachedEntries drops past days and already started showtimes', () => {
  const now = new Date('2026-12-09T12:00:00+02:00');
  const kept = selectUpcomingCachedEntries(
    [entry('2026-12-08', '20:00'), entry('2026-12-09', '10:00'), entry('2026-12-09', '18:00'), entry('2026-12-10', '09:00')],
    { dateFrom: '2026-12-09', now },
  );
  assert.deepEqual(
    kept.map((e) => `${e.date} ${e.time}`),
    ['2026-12-09 18:00', '2026-12-10 09:00'],
  );
});

test('scrapeApollo falls back to the cache when every live source answers 403', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = async () => new Response('Just a moment...', { status: 403, statusText: 'Forbidden' });

  // No cache yet → a clear error instead of silent emptiness
  await assert.rejects(scrapeApollo({ dateFrom: '2026-12-09' }), /403[\s\S]*кэш/);

  await writeFile(
    cachePath,
    JSON.stringify({
      updated_at: '2026-12-09T14:00:00+02:00',
      source: 'apollokinas.lt',
      entries: [entry('2099-01-01', '18:00')],
    }),
  );
  const res = await scrapeApollo({ dateFrom: '2026-12-09' });
  assert.equal(res.entries.length, 1);
  assert.equal(res.cachedAt, '2026-12-09T14:00:00+02:00');
  assert.equal(res.partialErrors[0].level, 'warning');
});
