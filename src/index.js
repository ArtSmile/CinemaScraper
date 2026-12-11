import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scrapeApollo } from './adapters/apollo.js';
import { scrapeForum } from './adapters/forum.js';
import { scrapePasaka } from './adapters/pasaka.js';
import { scrapeSkalvija } from './adapters/skalvija.js';
import { scrapeVue } from './adapters/vue.js';
import { extractPreviousSourceEntries, readPreviousOutput } from './last-known-good.js';
import {
  VILNIUS_TZ,
  addDays,
  normalizeAndMergeShowtimes,
  toVilniusDateTime,
} from './normalize.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = path.resolve(__dirname, '../public/vilnius-movies.json');

// Collect at least 14 days ahead (default 21 days = 3 weeks)
const HORIZON_DAYS = Math.max(14, Number(process.env.HORIZON_DAYS) || 21);

const EXPECTED_CINEMAS = [
  { name: 'Forum Cinemas Vingis', source: 'forum' },
  { name: 'Apollo Kinas Akropolis', source: 'apollo' },
  { name: 'Apollo Kinas Vilnius Outlet', source: 'apollo' },
  { name: 'Vue Vilnius Ozas', source: 'vue' },
  { name: 'Skalvija', source: 'skalvija' },
  { name: 'Pasaka Senamiestis', source: 'pasaka' },
  { name: 'Pasaka Paupys', source: 'pasaka' },
];

async function main() {
  const nowVilnius = toVilniusDateTime(new Date());
  const dateFrom = nowVilnius.date;
  const dateTo = addDays(dateFrom, HORIZON_DAYS);

  console.log(
    `[vilnius-cinema-scraper] Старт сбора (${VILNIUS_TZ}): ${dateFrom} -> ${dateTo} (${HORIZON_DAYS} дн.)`,
  );

  const adapterDefs = [
    {
      source: 'forum',
      label: 'Forum Cinemas Vingis',
      run: () => scrapeForum({ dateFrom, dateTo, horizonDays: HORIZON_DAYS }),
    },
    {
      source: 'apollo',
      label: 'Apollo Kinas (Akropolis & Vilnius Outlet)',
      run: () => scrapeApollo({ dateFrom, dateTo, horizonDays: HORIZON_DAYS }),
    },
    {
      source: 'vue',
      label: 'Vue Vilnius Ozas',
      run: () => scrapeVue({ dateFrom, dateTo, horizonDays: HORIZON_DAYS }),
    },
    {
      source: 'skalvija',
      label: 'Skalvija',
      run: () => scrapeSkalvija({ dateFrom, dateTo, horizonDays: HORIZON_DAYS }),
    },
    {
      source: 'pasaka',
      label: 'Pasaka (Senamiestis & Paupys)',
      run: () => scrapePasaka({ dateFrom, dateTo, horizonDays: HORIZON_DAYS }),
    },
  ];

  // Read before this run overwrites it: the fallback for any source that fails outright.
  const previousOutput = await readPreviousOutput(OUTPUT_PATH);

  const settled = await Promise.allSettled(
    adapterDefs.map(async (adapter) => {
      const t0 = performance.now();
      const res = await adapter.run();
      const ms = Math.round(performance.now() - t0);
      return { adapter, res, ms };
    }),
  );

  const rawEntries = [];
  const errors = [];
  const failedSources = new Set();
  const cachedSources = new Map();

  settled.forEach((outcome, idx) => {
    const def = adapterDefs[idx];
    if (outcome.status === 'fulfilled') {
      const { res, ms } = outcome.value;
      const entries = Array.isArray(res) ? res : res.entries || [];
      const partialErrors = Array.isArray(res?.partialErrors) ? res.partialErrors : [];

      rawEntries.push(...entries);
      if (res?.cachedAt) cachedSources.set(def.source, res.cachedAt);
      for (const pe of partialErrors) {
        const isWarning = pe.level === 'warning';
        errors.push({
          source: pe.source || def.source,
          cinema: pe.cinema || def.label,
          level: isWarning ? 'warning' : 'error',
          message: isWarning
            ? pe.message
            : `Не удалось получить расписание ${pe.cinema || def.label}: ${pe.message}`,
          timestamp: toVilniusDateTime(new Date()).iso,
        });
      }
      const cacheNote = res?.cachedAt ? `, из кэша от ${res.cachedAt}` : '';
      console.log(`  ✓ ${def.label}: получено ${entries.length} сеансов (${ms} мс${cacheNote})`);
    } else {
      const reason = outcome.reason?.message || String(outcome.reason);
      const fallback = extractPreviousSourceEntries(previousOutput, def.source, { dateFrom });
      if (fallback.entries.length > 0) {
        rawEntries.push(...fallback.entries);
        cachedSources.set(def.source, fallback.cachedAt);
        console.warn(
          `  ! ${def.label}: ОШИБКА — ${reason}; используем прошлую выгрузку от ${fallback.cachedAt} (${fallback.entries.length} сеансов)`,
        );
        errors.push({
          source: def.source,
          cinema: def.label,
          level: 'warning',
          message: `сайт недоступен (${reason}). Показано расписание из прошлой выгрузки от ${fallback.cachedAt}.`,
          timestamp: toVilniusDateTime(new Date()).iso,
        });
        return;
      }

      failedSources.add(def.source);
      console.error(`  ✗ ${def.label}: ОШИБКА — ${reason}`);
      errors.push({
        source: def.source,
        cinema: def.label,
        level: 'error',
        message: `Ошибка при сборе данных с ${def.label}: ${reason}`,
        timestamp: toVilniusDateTime(new Date()).iso,
      });
    }
  });

  const movies = normalizeAndMergeShowtimes(rawEntries, { dateFrom, dateTo });
  const totalShowtimes = movies.reduce((sum, m) => sum + m.showtimes.length, 0);

  // Build per-cinema statistics
  const cinemaStats = {};
  for (const { name, source } of EXPECTED_CINEMAS) {
    const moviesForCinema = movies.filter((m) => m.cinemas.includes(name));
    const showtimesForCinema = movies.reduce(
      (sum, m) => sum + m.showtimes.filter((s) => s.cinema === name).length,
      0,
    );
    const hasError =
      failedSources.has(source) || errors.some((e) => e.cinema === name);

    cinemaStats[name] = {
      source,
      movies: moviesForCinema.length,
      showtimes: showtimesForCinema,
      status: showtimesForCinema > 0 ? 'ok' : hasError ? 'error' : 'empty',
      ...(cachedSources.has(source) ? { cached_at: cachedSources.get(source) } : {}),
    };
  }

  const updatedAt = toVilniusDateTime(new Date()).iso;
  const payload = {
    updated_at: updatedAt,
    timezone: VILNIUS_TZ,
    date_from: dateFrom,
    date_to: dateTo,
    horizon_days: HORIZON_DAYS,
    stats: {
      total_movies: movies.length,
      total_showtimes: totalShowtimes,
      cinemas: cinemaStats,
    },
    errors,
    movies,
  };

  if (totalShowtimes === 0) {
    console.error(
      '[vilnius-cinema-scraper] КРИТИЧЕСКАЯ ОШИБКА: ни один кинотеатр не вернул ни одного сеанса.',
    );
    process.exitCode = 1;
    return;
  }

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log(
    `[vilnius-cinema-scraper] Готово! Фильмов: ${movies.length}, сеансов: ${totalShowtimes}, ошибок: ${errors.length}. Сохранено в ${OUTPUT_PATH}`,
  );
}

main().catch((err) => {
  console.error('[vilnius-cinema-scraper] Необработанная ошибка:', err);
  process.exitCode = 1;
});
