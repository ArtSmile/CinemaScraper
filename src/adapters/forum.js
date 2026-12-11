import {
  decodeHtmlEntities,
  fetchWithRetry,
  normalizeLanguage,
  toVilniusDateTime,
} from '../normalize.js';

const FEED_URL = 'https://forumcinemas.lt/lt/wp-json/wp/v2/feed';
const MOVIES_URL = 'https://forumcinemas.lt/lt/wp-json/wp/v2/movie';
const CINEMA_NAME = 'Forum Cinemas Vingis';

function normalizeUrlKey(url) {
  return String(url || '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase();
}

function extractAgeRating(raw) {
  if (!raw) return null;
  const m = String(raw).match(/\b(N-?(?:7|13|16|18)|V|S)\b/i);
  if (!m) return null;
  const val = m[1].toUpperCase();
  return /^N\d/.test(val) ? `N-${val.slice(1)}` : val;
}

// The feed is served from a WordPress cache; while that cache is being rebuilt the origin
// answers 502 for a short while, so transient failures are retried before giving up.
const FEED_RETRY_DELAYS_MS = [5_000, 15_000, 30_000];

export async function scrapeForum({ retryDelaysMs = FEED_RETRY_DELAYS_MS } = {}) {
  const [feedRes, moviesOutcome] = await Promise.all([
    fetchWithRetry(FEED_URL, {}, 25_000, { delaysMs: retryDelaysMs, label: 'Forum feed' }),
    // Enrichment only: one retry is enough, the feed alone is a usable schedule.
    fetchWithRetry(MOVIES_URL, {}, 25_000, {
      delaysMs: retryDelaysMs.slice(0, 1),
      label: 'Forum movies',
    }).catch(() => null),
  ]);

  const feed = await feedRes.json();
  if (!Array.isArray(feed)) {
    throw new Error('Forum Cinemas вернул неожиданный формат JSON в /wp/v2/feed');
  }

  const movieMetaByLink = new Map();
  if (moviesOutcome) {
    try {
      const moviesJson = await moviesOutcome.json();
      if (Array.isArray(moviesJson)) {
        for (const m of moviesJson) {
          const cf = m.custom_fields || {};
          const raw = cf.movie_raw_data || {};
          const key = normalizeUrlKey(m.link);
          if (key) {
            movieMetaByLink.set(key, {
              ltTitle: decodeHtmlEntities(m.title?.rendered || cf.title || ''),
              origTitle: decodeHtmlEntities(
                cf.title_original || raw.originalTitle || cf.title || '',
              ),
              origLang: normalizeLanguage(cf.language_original || raw.originalLanguage),
              age: extractAgeRating(cf.age || raw.ratings?.[0]?.value),
            });
          }
        }
      }
    } catch {
      // Enrichment is optional; continue with feed data if parsing fails
    }
  }

  const results = [];
  for (const item of feed) {
    if (item?.type !== 'screening') continue;
    if (!/vingis/i.test(String(item.cinema || ''))) continue;
    if (!item.screeningTime) continue;

    const { date, time, startsAt } = toVilniusDateTime(item.screeningTime);
    const meta = movieMetaByLink.get(normalizeUrlKey(item.link));

    const feedTitle = decodeHtmlEntities(item.title || '');
    const feedOrig = decodeHtmlEntities(item.originalTitle || '');
    const combinedText = `${feedTitle} ${meta?.ltTitle || ''} ${item.movieDescription || ''}`;

    const isDubbed =
      /(?:\(\s*dubbed\s*\)|\(\s*dub\s*\)|dubliuot[a-z]*|lietuvi[sš]kai\s+film[aą]\s+dubliavo|[iį]garsint[a-z]*\s+lietuvi[sš]kai)/i.test(
        combinedText,
      );
    const hasLtSubHint =
      /(?:with\s+lithuanian\s+subtitles|su\s+lietuvi[sš]kais\s+subtitrais)/i.test(combinedText);

    let language = isDubbed ? 'LT' : meta?.origLang || null;
    const subtitles = [];
    if (!isDubbed && (hasLtSubHint || (language && language !== 'LT'))) {
      subtitles.push('LT');
    }

    const genres = item.genres
      ? String(item.genres)
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean)
      : [];

    results.push({
      cinema: CINEMA_NAME,
      cinema_group: 'forum',
      title: meta?.ltTitle || feedTitle,
      original_title: meta?.origTitle || feedOrig || null,
      year: item.productionYear ? Number(item.productionYear) || null : null,
      duration_minutes: item.duration ? Number(item.duration) || null : null,
      age_rating: extractAgeRating(item.rating) || meta?.age || null,
      genres,
      poster_url: item.poster || null,
      auditorium: null,
      date,
      time,
      starts_at: startsAt,
      format: /\bIMAX\b/i.test(feedTitle)
        ? /\b3D\b/i.test(feedTitle)
          ? 'IMAX 3D'
          : 'IMAX'
        : /\b3D\b/i.test(feedTitle)
          ? '3D'
          : '2D',
      raw_format_hint: feedTitle,
      language,
      subtitles,
      is_dubbed_lt: isDubbed || language === 'LT',
      raw_lang_hint: `${feedTitle} ${hasLtSubHint ? 'with lithuanian subtitles' : ''}`,
      booking_url: item.screeningLink || item.link || null,
      movie_url: item.link || null,
    });
  }

  if (results.length === 0) {
    throw new Error('Forum Cinemas Vingis не вернул ни одного сеанса из /wp/v2/feed');
  }

  return results;
}
