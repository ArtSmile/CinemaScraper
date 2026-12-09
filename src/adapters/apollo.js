import {
  decodeHtmlEntities,
  fetchWithTimeout,
  mapConcurrent,
  normalizeFormat,
  normalizeLanguage,
  normalizeSubtitles,
  toVilniusDateTime,
} from '../normalize.js';
import {
  readApolloCache,
  selectUpcomingCachedEntries,
  writeApolloCache,
} from '../apollo-cache.js';

const SCHEDULE_ENDPOINT = 'https://www.apollokinas.lt/xml/Schedule/';

// Резервный источник cinema.lt. ВАЖНО: и apollokinas.lt, и cinema.lt закрыты Cloudflare-челленджем
// для IP GitHub Actions (HTTP 403, cf-mitigated: challenge), поэтому в CI третьим уровнем служит
// кэш data/apollo-cache.json, который обновляется с обычной сети (scripts/refresh-apollo-cache.mjs).
const CINEMA_LT_VILNIUS_URL = 'https://cinema.lt/kino-teatru-repertuaras-vilniuje';
const CINEMA_LT_APOLLO_REPERTOIRE_URLS = [
  'https://cinema.lt/kino-teatro-apollo-kinas-akropolyje-repertuaras',
  'https://cinema.lt/kino-teatro-apollo-kinas-vilnius-outlet-repertuaras',
];

// Only Vilnius venues (excluding Panevėžys area=1018)
const VILNIUS_AREAS = [
  { id: 1019, cinema: 'Apollo Kinas Akropolis' },
  { id: 1024, cinema: 'Apollo Kinas Vilnius Outlet' },
];

function formatApolloDateParam(yyyyMmDd) {
  const [y, m, d] = yyyyMmDd.split('-');
  return `${d}.${m}.${y}`;
}

async function fetchAreaSchedule({ id, cinema }, dateFrom, horizonDays) {
  const url = new URL(SCHEDULE_ENDPOINT);
  url.searchParams.set('area', String(id));
  url.searchParams.set('dt', formatApolloDateParam(dateFrom));
  url.searchParams.set('nrOfDays', String(Math.max(horizonDays + 1, 15)));

  const res = await fetchWithTimeout(
    url.toString(),
    {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'lt-LT,lt;q=0.9,en-US;q=0.8,en;q=0.7',
        Referer: 'https://www.apollokinas.lt/schedule',
      },
    },
    25_000,
  );
  const data = await res.json();
  const shows = data?.Shows;
  if (!Array.isArray(shows)) {
    throw new Error(`${cinema}: некорректный ответ API (отсутствует массив Shows)`);
  }

  const entries = [];
  for (const show of shows) {
    const rawStart = show.dttmShowStartUTC || show.dttmShowStart;
    if (!rawStart) continue;

    const { date, time, startsAt } = show.dttmShowStartUTC
      ? toVilniusDateTime(show.dttmShowStartUTC)
      : {
          date: String(show.dttmShowStart).slice(0, 10),
          time: String(show.dttmShowStart).slice(11, 16),
          startsAt: null,
        };

    const spokenCode = normalizeLanguage(
      show.SpokenLanguage?.ISOTwoLetterCode || show.SpokenLanguage?.Name,
    );
    const subtitles = [
      normalizeLanguage(
        show.SubtitleLanguage1?.ISOTwoLetterCode || show.SubtitleLanguage1?.Name,
      ),
      normalizeLanguage(
        show.SubtitleLanguage2?.ISOTwoLetterCode || show.SubtitleLanguage2?.Name,
      ),
    ].filter(Boolean);

    const genres = show.Genres
      ? String(show.Genres)
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean)
      : [];

    const rating = show.RatingLabel
      ? String(show.RatingLabel).replace(/^N(\d+)$/i, 'N-$1').toUpperCase()
      : null;

    entries.push({
      cinema,
      cinema_group: 'apollo',
      title: decodeHtmlEntities(show.Title || ''),
      original_title: decodeHtmlEntities(show.OriginalTitle || '') || null,
      year: show.ProductionYear ? Number(show.ProductionYear) || null : null,
      duration_minutes: show.LengthInMinutes ? Number(show.LengthInMinutes) || null : null,
      age_rating: rating,
      genres,
      poster_url:
        show.Images?.EventMediumImagePortrait ||
        show.Images?.EventLargeImagePortrait ||
        show.Images?.EventSmallImagePortrait ||
        null,
      auditorium: decodeHtmlEntities(show.TheatreAuditorium || '') || null,
      date,
      time,
      starts_at: startsAt,
      format: show.PresentationMethod || '2D',
      language: spokenCode,
      subtitles,
      is_dubbed_lt: spokenCode === 'LT',
      booking_url: show.ShowURL || null,
      movie_url: show.EventURL || null,
    });
  }

  return entries;
}

function mapCinemaLtApolloVenue(locationName, locality) {
  const name = String(locationName || '');
  const city = String(locality || '');
  if (city && !/vilnius/i.test(city)) return null;
  if (/apollo/i.test(name) && /akropol/i.test(name)) return 'Apollo Kinas Akropolis';
  if (/apollo/i.test(name) && /outlet/i.test(name)) return 'Apollo Kinas Vilnius Outlet';
  return null;
}

function parseCinemaLtIsoDuration(durObj) {
  const raw = typeof durObj === 'string' ? durObj : durObj?.name || '';
  const m = String(raw).match(/PT(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return null;
  const mins = Number(m[1] || 0) * 60 + Number(m[2] || 0);
  return mins > 0 ? mins : null;
}

function parseCinemaLtLanguageField(raw) {
  if (!raw) return null;
  const parenMatch = String(raw).match(/\(([A-Z]{2})\)/i);
  if (parenMatch) return normalizeLanguage(parenMatch[1]);
  const firstPart = String(raw).split('/')[0];
  return normalizeLanguage(firstPart);
}

/**
 * Fallback scraper via https://cinema.lt/kino-teatru-repertuaras-vilniuje
 * Used automatically when apollokinas.lt blocks datacenter/GitHub Actions IPs with HTTP 403.
 */
async function scrapeApolloViaCinemaLt() {
  console.log(`  [apollo] пробуем резервный источник ${CINEMA_LT_VILNIUS_URL}`);

  let lastIndexError = null;
  const indexPages = await Promise.all([
    fetchWithTimeout(CINEMA_LT_VILNIUS_URL, { headers: { Accept: 'text/html' } }, 25_000)
      .then((r) => r.text())
      .catch((err) => {
        lastIndexError = err;
        return '';
      }),
    ...CINEMA_LT_APOLLO_REPERTOIRE_URLS.map((u) =>
      fetchWithTimeout(u, { headers: { Accept: 'text/html' } }, 25_000)
        .then((r) => r.text())
        .catch((err) => {
          lastIndexError = err;
          return '';
        }),
    ),
  ]);

  // Discover all Apollo movie URLs from the two Vilnius Apollo repertoire pages (or fallback main Vilnius repertoire)
  const apolloPagesHtml = indexPages.slice(1).filter(Boolean);
  const discoverySources = apolloPagesHtml.length > 0 ? apolloPagesHtml : [indexPages[0]].filter(Boolean);
  if (discoverySources.length === 0) {
    throw lastIndexError || new Error('cinema.lt не вернул страниц репертуара');
  }
  const movieUrls = new Set();
  for (const html of discoverySources) {
    for (const m of html.matchAll(/href="(https:\/\/cinema\.lt\/filmai\/[^"?#]+)(?:\?[^"#]*)?(?:#[^"]*)?"/gi)) {
      movieUrls.add(m[1]);
    }
  }

  if (movieUrls.size === 0) {
    throw new Error('Резервный источник cinema.lt не вернул ссылок на фильмы Apollo Kinas');
  }

  const perMovieEntries = await mapConcurrent([...movieUrls], 6, async (movieUrl) => {
    try {
      const res = await fetchWithTimeout(movieUrl, { headers: { Accept: 'text/html' } }, 20_000);
      const html = await res.text();

      const ldBlocks = [];
      for (const m of html.matchAll(
        /<script\s+type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/gi,
      )) {
        try {
          ldBlocks.push(JSON.parse(m[1]));
        } catch {
          // Ignore malformed JSON-LD block
        }
      }

      const movieLd = ldBlocks.find((b) => b?.['@type'] === 'Movie') || {};
      const graphBlock = ldBlocks.find((b) => Array.isArray(b?.['@graph']));
      const screeningEvents = (graphBlock?.['@graph'] || []).filter(
        (ev) => ev?.['@type'] === 'ScreeningEvent',
      );
      if (screeningEvents.length === 0) return [];

      const title = decodeHtmlEntities(movieLd.name || '');
      // Movie description pattern on cinema.lt:
      // "Raskite kur žiūrėti Katinas Su Skrybėle / The Cat in the Hat (2026) kine ir internetu."
      let originalTitle = null;
      let year = movieLd.datePublished ? Number(String(movieLd.datePublished).slice(0, 4)) || null : null;
      const descMatch = decodeHtmlEntities(movieLd.description || '').match(
        /žiūrėti\s+.+?\s+\/\s+(.+?)\s+\((\d{4})\)/i,
      );
      if (descMatch) {
        originalTitle = descMatch[1].trim();
        year = year || Number(descMatch[2]) || null;
      }

      const movieOrigLang = parseCinemaLtLanguageField(movieLd.inLanguage);
      const durationMinutes = parseCinemaLtIsoDuration(movieLd.duration);
      const genres = Array.isArray(movieLd.genre) ? movieLd.genre.filter(Boolean) : [];
      const posterUrl =
        (typeof movieLd.image === 'string' ? movieLd.image : movieLd.image?.url) || null;

      // Extract explicit audio language badges rendered on screening cards (e.g. >LT< or >EN<)
      const audioByRedirectUrl = new Map();
      let defaultApolloNonSubLang = null;
      for (const cardMatch of html.matchAll(
        /<a\b[^>]*href="(https:\/\/cinema\.lt\/r\/[a-f0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      )) {
        const rUrl = cardMatch[1];
        const cardInner = cardMatch[2];
        const langSpan = cardInner.match(
          /class="text-sm-regular-lh1 text-gray-400">\s*([A-Z]{2})\s*<\/span>/i,
        );
        if (langSpan) {
          const code = normalizeLanguage(langSpan[1]);
          if (code) {
            audioByRedirectUrl.set(rUrl, code);
            if (/Apollo Kinas/i.test(cardInner) && !/sub\./i.test(cardInner)) {
              defaultApolloNonSubLang = defaultApolloNonSubLang || code;
            }
          }
        }
      }

      const entries = [];
      for (const ev of screeningEvents) {
        const cinema = mapCinemaLtApolloVenue(
          ev.location?.name,
          ev.location?.address?.addressLocality,
        );
        if (!cinema || !ev.startDate) continue;

        const { date, time, startsAt } = toVilniusDateTime(ev.startDate);
        const evTitle = decodeHtmlEntities(ev.workPresented?.name || title);
        if (!evTitle) continue;

        // Extract auditorium from "Movie Title - 7 salė"
        let auditorium = null;
        const nameParts = decodeHtmlEntities(ev.name || '').split(' - ');
        if (nameParts.length > 1) {
          auditorium = nameParts.at(-1).trim() || null;
        }

        const desc = decodeHtmlEntities(ev.description || '');
        const format = normalizeFormat(desc);

        // Parse subtitles from e.g. "2D, sub. (Lietuvių / Lithuanian (LT))"
        let subtitles = [];
        const subMatch = desc.match(/sub\.\s*\(([^)]+)\)/i);
        if (subMatch) {
          const codes = [...subMatch[1].matchAll(/\b([A-Z]{2})\b/g)].map((x) => x[1]);
          subtitles = normalizeSubtitles(codes.length > 0 ? codes : subMatch[1]);
        }

        const cardAudio = audioByRedirectUrl.get(ev.url);
        let language = cardAudio || null;
        if (!language) {
          if (subtitles.length > 0) {
            language = movieOrigLang;
          } else if (/dub\.|[iį]gars/i.test(desc)) {
            language = 'LT';
          } else {
            language = defaultApolloNonSubLang || movieOrigLang;
          }
        }

        const isDubbedLt =
          language === 'LT' && subtitles.length === 0;

        entries.push({
          cinema,
          cinema_group: 'apollo',
          title: evTitle,
          original_title: originalTitle,
          year,
          duration_minutes: durationMinutes,
          age_rating: null,
          genres,
          poster_url: ev.workPresented?.image || posterUrl,
          auditorium,
          date,
          time,
          starts_at: startsAt,
          format,
          language,
          subtitles,
          is_dubbed_lt: isDubbedLt,
          booking_url: ev.url || movieUrl,
          movie_url: movieUrl,
        });
      }

      return entries;
    } catch {
      return [];
    }
  });

  const flat = perMovieEntries.flat();
  if (flat.length === 0) {
    throw new Error('Резервный источник cinema.lt не вернул сеансов для Apollo Kinas (Вильнюс)');
  }
  return flat;
}

/** Direct apollokinas.lt API for both Vilnius venues. */
async function scrapeApolloDirect({ dateFrom, horizonDays }) {
  const settled = await Promise.allSettled(
    VILNIUS_AREAS.map((area) => fetchAreaSchedule(area, dateFrom, horizonDays)),
  );

  const entries = [];
  const partialErrors = [];
  settled.forEach((outcome, idx) => {
    if (outcome.status === 'fulfilled') {
      entries.push(...outcome.value);
    } else {
      partialErrors.push({
        source: 'apollo',
        cinema: VILNIUS_AREAS[idx].cinema,
        message: outcome.reason?.message || String(outcome.reason),
      });
    }
  });

  if (entries.length === 0) {
    const reason = partialErrors.map((e) => `${e.cinema}: ${e.message}`).join('; ');
    throw new Error(reason || 'apollokinas.lt не вернул ни одного сеанса');
  }
  return { entries, partialErrors };
}

/**
 * Live Apollo scrape: apollokinas.lt first, cinema.lt as the second source.
 * Throws when neither source returned showtimes.
 */
export async function scrapeApolloLive({ dateFrom, horizonDays = 21 }) {
  let directError = null;
  if (process.env.FORCE_APOLLO_FALLBACK !== '1') {
    try {
      const res = await scrapeApolloDirect({ dateFrom, horizonDays });
      return { ...res, source: 'apollokinas.lt' };
    } catch (err) {
      directError = err;
      console.log(`  [apollo] apollokinas.lt недоступен: ${err.message}`);
    }
  }

  try {
    const entries = await scrapeApolloViaCinemaLt();
    return { entries, partialErrors: [], source: 'cinema.lt' };
  } catch (err) {
    const parts = [directError && `apollokinas.lt — ${directError.message}`, `cinema.lt — ${err.message}`];
    throw new Error(parts.filter(Boolean).join('; '));
  }
}

/**
 * Apollo adapter with three layers: apollokinas.lt → cinema.lt → last-known-good cache.
 * A successful live scrape refreshes the cache; the cache is never overwritten with nothing.
 */
export async function scrapeApollo({ dateFrom, horizonDays = 21 }) {
  let liveError;
  try {
    const live = await scrapeApolloLive({ dateFrom, horizonDays });
    try {
      await writeApolloCache(live.entries, live.source);
    } catch (err) {
      console.warn(`  [apollo] не удалось обновить кэш: ${err.message}`);
    }
    return { entries: live.entries, partialErrors: live.partialErrors };
  } catch (err) {
    liveError = err;
  }

  const cache = await readApolloCache();
  const cached = cache ? selectUpcomingCachedEntries(cache.entries, { dateFrom }) : [];
  if (cached.length === 0) {
    const cacheNote = cache
      ? `кэш от ${cache.updated_at} уже не содержит будущих сеансов`
      : 'резервный кэш data/apollo-cache.json отсутствует';
    throw new Error(`${liveError.message}; ${cacheNote}`);
  }

  console.log(
    `  [apollo] живые источники недоступны, используем кэш от ${cache.updated_at} (${cached.length} сеансов)`,
  );
  return {
    entries: cached,
    cachedAt: cache.updated_at,
    partialErrors: [
      {
        source: 'apollo',
        cinema: 'Apollo Kinas (Akropolis & Vilnius Outlet)',
        level: 'warning',
        message: `сайты закрыты для GitHub Actions (${liveError.message}). Показано расписание из кэша от ${cache.updated_at} (источник: ${cache.source}).`,
      },
    ],
  };
}
