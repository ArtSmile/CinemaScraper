import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { toVilniusDateTime } from './normalize.js';

// Last-known-good Apollo Kinas schedule.
// Both apollokinas.lt and cinema.lt sit behind a Cloudflare challenge that blocks
// GitHub Actions IPs, so the cache is refreshed from a non-datacenter network
// (scripts/refresh-apollo-cache.mjs) and the CI run falls back to it.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APOLLO_CACHE_PATH =
  process.env.APOLLO_CACHE_PATH || path.resolve(__dirname, '../data/apollo-cache.json');

export async function readApolloCache(cachePath = APOLLO_CACHE_PATH) {
  try {
    const parsed = JSON.parse(await readFile(cachePath, 'utf8'));
    if (!Array.isArray(parsed?.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writeApolloCache(entries, source, cachePath = APOLLO_CACHE_PATH) {
  const payload = {
    updated_at: toVilniusDateTime(new Date()).iso,
    source,
    entries,
  };
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, `${JSON.stringify(payload, null, 1)}\n`, 'utf8');
  return payload;
}

/** Keeps only cached showtimes that have not started yet. */
export function selectUpcomingCachedEntries(entries, { dateFrom, now = new Date() }) {
  const nowMs = now.getTime();
  return entries.filter((e) => {
    if (!e?.date || e.date < dateFrom) return false;
    if (e.starts_at) {
      const t = Date.parse(e.starts_at);
      if (!Number.isNaN(t) && t < nowMs) return false;
    }
    return true;
  });
}
