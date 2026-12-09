// Refreshes data/apollo-cache.json from a non-datacenter network.
//
// apollokinas.lt and cinema.lt answer GitHub Actions IPs with a Cloudflare challenge (HTTP 403),
// so the CI run can only use this cache. Run it from a home/office machine:
//
//   node scripts/refresh-apollo-cache.mjs          # refresh the file only
//   node scripts/refresh-apollo-cache.mjs --push   # refresh, commit and push (triggers a redeploy)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { APOLLO_CACHE_PATH, writeApolloCache } from '../src/apollo-cache.js';
import { scrapeApolloLive } from '../src/adapters/apollo.js';
import { toVilniusDateTime } from '../src/normalize.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) =>
  execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const dateFrom = toVilniusDateTime(new Date()).date;
const live = await scrapeApolloLive({ dateFrom, horizonDays: 21 });
const cache = await writeApolloCache(live.entries, live.source);
console.log(
  `[apollo-cache] ${cache.entries.length} сеансов из ${cache.source} → ${path.relative(repoRoot, APOLLO_CACHE_PATH)}`,
);
for (const pe of live.partialErrors) console.warn(`  ! ${pe.cinema}: ${pe.message}`);

if (process.argv.includes('--push')) {
  const rel = path.relative(repoRoot, APOLLO_CACHE_PATH);
  git('add', rel);
  if (git('diff', '--cached', '--name-only').trim() === '') {
    console.log('[apollo-cache] изменений нет, коммит не нужен');
  } else {
    git('commit', '-m', 'chore: refresh Apollo Kinas cache', '--', rel);
    git('-c', 'rebase.autoStash=true', 'pull', '--rebase', 'origin', 'main');
    git('push', 'origin', 'HEAD:main');
    console.log('[apollo-cache] отправлено в main — GitHub Actions пересоберёт расписание');
  }
}
