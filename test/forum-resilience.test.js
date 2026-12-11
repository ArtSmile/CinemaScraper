import assert from 'node:assert/strict';
import test from 'node:test';

import { scrapeForum } from '../src/adapters/forum.js';
import { extractPreviousSourceEntries } from '../src/last-known-good.js';
import { fetchWithRetry, normalizeAndMergeShowtimes } from '../src/normalize.js';

function mockFetch(t, handler) {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return handler(String(url), calls.length);
  };
  return calls;
}

test('fetchWithRetry retries a 502 and returns the later success', async (t) => {
  const calls = mockFetch(t, (_url, n) =>
    n < 3 ? new Response('', { status: 502, statusText: 'Bad Gateway' }) : Response.json([1]),
  );
  const res = await fetchWithRetry('https://example.test/feed', {}, 1_000, { delaysMs: [0, 0, 0] });
  assert.deepEqual(await res.json(), [1]);
  assert.equal(calls.length, 3);
});

test('fetchWithRetry gives up after the last retry', async (t) => {
  const calls = mockFetch(t, () => new Response('', { status: 502, statusText: 'Bad Gateway' }));
  await assert.rejects(
    fetchWithRetry('https://example.test/feed', {}, 1_000, { delaysMs: [0, 0] }),
    /HTTP 502/,
  );
  assert.equal(calls.length, 3);
});

test('fetchWithRetry does not retry a 403', async (t) => {
  const calls = mockFetch(t, () => new Response('', { status: 403, statusText: 'Forbidden' }));
  await assert.rejects(
    fetchWithRetry('https://example.test/feed', {}, 1_000, { delaysMs: [0, 0] }),
    /HTTP 403/,
  );
  assert.equal(calls.length, 1);
});

test('scrapeForum survives a transient 502 on the feed', async (t) => {
  let feedCalls = 0;
  mockFetch(t, (url) => {
    if (url.endsWith('/feed')) {
      feedCalls++;
      if (feedCalls === 1) return new Response('', { status: 502, statusText: 'Bad Gateway' });
      return Response.json([
        {
          type: 'screening',
          cinema: 'Vingis',
          title: 'Film',
          screeningTime: '2026-12-12T18:00:00+02:00',
          link: 'https://forumcinemas.lt/lt/movie/film/',
        },
      ]);
    }
    return Response.json([]);
  });
  const entries = await scrapeForum({ retryDelaysMs: [0] });
  assert.equal(entries.length, 1);
  assert.equal(feedCalls, 2);
});

test('extractPreviousSourceEntries rebuilds upcoming entries of one source', () => {
  const dateFrom = '2026-12-11';
  const now = new Date('2026-12-11T12:00:00+02:00');
  const previous = normalizeAndMergeShowtimes(
    [
      { cinema: 'Forum Cinemas Vingis', cinema_group: 'forum', title: 'Film', original_title: 'Film', date: '2026-12-11', time: '10:00', year: 2026, poster_url: 'p.jpg' },
      { cinema: 'Forum Cinemas Vingis', cinema_group: 'forum', title: 'Film', original_title: 'Film', date: '2026-12-11', time: '19:00', year: 2026, poster_url: 'p.jpg' },
      { cinema: 'Vue Vilnius Ozas', cinema_group: 'vue', title: 'Film', original_title: 'Film', date: '2026-12-11', time: '20:00' },
    ],
    { dateFrom: '2026-12-10', dateTo: '2026-12-31' },
  );
  const payload = {
    updated_at: '2026-12-11T09:00:00+02:00',
    stats: { cinemas: { 'Forum Cinemas Vingis': { source: 'forum' } } },
    movies: previous,
  };

  const { entries, cachedAt } = extractPreviousSourceEntries(payload, 'forum', { dateFrom, now });
  assert.equal(cachedAt, '2026-12-11T09:00:00+02:00');
  assert.deepEqual(entries.map((e) => `${e.cinema} ${e.time}`), ['Forum Cinemas Vingis 19:00']);
  assert.equal(entries[0].poster_url, 'p.jpg');

  // Re-merging the rebuilt entries yields the same showtime again.
  const merged = normalizeAndMergeShowtimes(entries, { dateFrom, dateTo: '2026-12-31' });
  assert.equal(merged[0].showtimes[0].booking_url, previous[0].showtimes.find((s) => s.time === '19:00').booking_url);
});

test('extractPreviousSourceEntries keeps the original scrape time of an earlier fallback', () => {
  const payload = {
    updated_at: '2026-12-11T15:00:00+02:00',
    stats: { cinemas: { 'Forum Cinemas Vingis': { source: 'forum', cached_at: '2026-12-11T09:00:00+02:00' } } },
    movies: [],
  };
  const { cachedAt } = extractPreviousSourceEntries(payload, 'forum', { dateFrom: '2026-12-11' });
  assert.equal(cachedAt, '2026-12-11T09:00:00+02:00');
});
