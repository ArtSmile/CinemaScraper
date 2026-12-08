import {
  decodeHtmlEntities,
  fetchWithTimeout,
  normalizeLanguage,
  normalizeSubtitles,
  toVilniusDateTime,
} from '../normalize.js';

const BASE_URL = 'https://skalvija.lt';
const SHOWS_API_URL = `${BASE_URL}/wp-json/data/v1/get_shows/`;
const CINEMA_NAME = 'Skalvija';

/**
 * Parses Skalvija event infoline, e.g.:
 * "Drama, Ispanija, Prancūzija, N-13, Ispanų k., Lietuvių sub., 2026, 2.16"
 */
function parseInfoline(infoline, englishFriendly = false) {
  const info = {
    language: null,
    subtitles: [],
    age_rating: null,
    year: null,
    duration_minutes: null,
    genres: [],
  };
  if (!infoline) {
    if (englishFriendly) info.subtitles.push('EN');
    return info;
  }

  const decoded = decodeHtmlEntities(infoline);
  // Extract "... k." language phrase (can span commas like "Prancūzų, anglų k.")
  const langSegmentMatch = decoded.match(/(?:^|,\s*)([^,]+?(?:,\s*[^,\d]+?)?)\s+k\.(?=,|$)/i);
  if (langSegmentMatch) {
    const parts = langSegmentMatch[1].split(/[,/]+/);
    for (const part of parts) {
      const code = normalizeLanguage(part);
      if (code) {
        info.language = code;
        break;
      }
    }
  }

  // Extract "... sub." subtitles phrase (can span commas like "Lietuvių, anglų sub.")
  const subSegmentMatch = decoded.match(/(?:^|,\s*)([^,]+?(?:,\s*[^,\d]+?)?)\s+sub\.(?=,|$)/i);
  if (subSegmentMatch) {
    info.subtitles = normalizeSubtitles(subSegmentMatch[1]);
  }
  if (englishFriendly && info.language !== 'EN' && !info.subtitles.includes('EN')) {
    info.subtitles.push('EN');
  }

  const tokens = decoded.split(',').map((t) => t.trim()).filter(Boolean);
  for (const tok of tokens) {
    if (/^(?:N-\d{1,2}|V|S)$/i.test(tok)) {
      info.age_rating = tok.toUpperCase();
    } else if (/^(?:19\d{2}|20\d{2})$/.test(tok)) {
      info.year = Number(tok);
    } else {
      const durMatch = tok.match(/^(\d)\.(\d{2})$/);
      if (durMatch) {
        info.duration_minutes = Number(durMatch[1]) * 60 + Number(durMatch[2]);
      }
    }
  }

  // First token is typically genre (e.g. "Drama", "Dokumentika", "Animacija")
  if (
    tokens[0] &&
    !/\b(?:k|sub)\.$/i.test(tokens[0]) &&
    !/^(?:N-\d+|V|S|\d{4}|\d\.\d{2})$/i.test(tokens[0])
  ) {
    info.genres.push(tokens[0]);
  }

  return info;
}

export async function scrapeSkalvija() {
  const res = await fetchWithTimeout(SHOWS_API_URL, {}, 25_000);
  const rawText = await res.text();

  // Skalvija's WordPress PHP endpoint occasionally prepends PHP warnings before JSON output
  const jsonStart = rawText.indexOf('{');
  if (jsonStart === -1) {
    throw new Error('Skalvija API не вернул JSON-объект в /wp-json/data/v1/get_shows/');
  }

  const data = JSON.parse(rawText.slice(jsonStart));
  if (!Array.isArray(data?.shows)) {
    throw new Error('Skalvija API: отсутствует массив shows');
  }

  const eventsList = Array.isArray(data.events)
    ? data.events
    : Object.values(data.events || {});
  const eventMap = new Map();
  for (const ev of eventsList) {
    const id = Number(ev.eventid ?? ev._id);
    if (id) eventMap.set(id, ev);
  }

  const results = [];
  for (const show of data.shows) {
    const epochSec = Number(show.start_date);
    if (!epochSec) continue;

    const ev = eventMap.get(Number(show.eventid));
    const title = decodeHtmlEntities(
      ev?.title || (Array.isArray(show.title) ? show.title[0] : show.title) || '',
    );
    if (!title) continue;

    const originalTitle =
      decodeHtmlEntities(ev?.title_originalo_kalba || show.title_originalo_kalba || '') || null;

    const { date, time, startsAt } = toVilniusDateTime(epochSec * 1000);
    const meta = parseInfoline(ev?.infoline, Boolean(ev?.english_friendly));
    const movieUrl = ev?.link ? new URL(ev.link, BASE_URL).toString() : null;

    results.push({
      cinema: CINEMA_NAME,
      cinema_group: 'skalvija',
      title,
      original_title: originalTitle,
      year: meta.year,
      duration_minutes: meta.duration_minutes,
      age_rating: meta.age_rating,
      genres: meta.genres,
      poster_url: ev?.mainimg || null,
      auditorium: null,
      date,
      time,
      starts_at: startsAt,
      format: '2D',
      language: meta.language,
      subtitles: meta.subtitles,
      is_dubbed_lt: meta.language === 'LT' && meta.subtitles.length === 0 ? true : null,
      raw_lang_hint: ev?.infoline || '',
      booking_url: show.url || ev?.eventurl || movieUrl,
      movie_url: movieUrl,
    });
  }

  if (results.length === 0) {
    throw new Error('Skalvija не вернула ни одного сеанса');
  }

  return results;
}
