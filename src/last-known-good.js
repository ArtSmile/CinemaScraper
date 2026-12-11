import { readFile } from 'node:fs/promises';

import { selectUpcomingCachedEntries } from './apollo-cache.js';

// When a source fails outright, its still-upcoming showtimes are taken from the previous
// public/vilnius-movies.json, so one flaky site does not wipe a cinema off the page.

export async function readPreviousOutput(outputPath) {
  try {
    const parsed = JSON.parse(await readFile(outputPath, 'utf8'));
    return Array.isArray(parsed?.movies) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Rebuilds raw adapter entries of one source (cinema_group) from a previous output payload.
 * cachedAt is when that data was really scraped: a payload that already fell back keeps the
 * older timestamp in stats.cinemas[].cached_at, so it is carried over instead of updated_at.
 */
export function extractPreviousSourceEntries(previous, source, { dateFrom, now = new Date() }) {
  if (!previous) return { entries: [], cachedAt: null };

  const raw = [];
  for (const movie of previous.movies || []) {
    for (const st of movie.showtimes || []) {
      if (st?.cinema_group !== source) continue;
      raw.push({
        ...st,
        title: movie.title,
        original_title: movie.original_title || null,
        year: movie.year ?? null,
        duration_minutes: movie.duration_minutes ?? null,
        age_rating: movie.age_rating ?? null,
        genres: movie.genres || [],
        poster_url: movie.poster_url || null,
      });
    }
  }

  const entries = selectUpcomingCachedEntries(raw, { dateFrom, now });
  const cinemaStats = Object.values(previous.stats?.cinemas || {}).filter(
    (c) => c?.source === source,
  );
  const cachedAt =
    cinemaStats.map((c) => c.cached_at).find(Boolean) || previous.updated_at || null;
  return { entries, cachedAt };
}
