import {
  decodeHtmlEntities,
  fetchWithTimeout,
  mapConcurrent,
  normalizeLanguage,
} from '../normalize.js';

const BASE_URL = 'https://vuekinas.lt';
const SHOWINGS_URL = `${BASE_URL}/data/filmswithshowings/1001`;
const CINEMA_NAME = 'Vue Vilnius Ozas';

/**
 * Extracts spoken language, subtitle languages, and dubbing flag from Vue film page fullsynopsis.
 * Example tails found on vuekinas.lt:
 * - "Filmas anglų kalba su lietuviškais subtitrais"
 * - "Anglų kalba su lietuviškais subtitrais"
 * - "Dubliuotas lietuviškai"
 * - "Įgarsinta lietuviškai"
 */
function parseVueLanguageFromHtml(html) {
  if (!html) return { language: null, subtitles: [], isDubbed: null, rawHint: '' };
  const match = html.match(/class="fullsynopsis__inner[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (!match) return { language: null, subtitles: [], isDubbed: null, rawHint: '' };

  const text = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ' '));

  if (/(?:dubliuot[a-z]*\s+lietuvi[sš]kai|[iį]garsint[a-z]*\s+lietuvi[sš]kai)/i.test(text)) {
    return {
      language: 'LT',
      subtitles: [],
      isDubbed: true,
      rawHint: 'Dubliuotas lietuviškai',
    };
  }

  let language = null;
  const langMatch = text.match(
    /\b(lietuvi[uų]|angl[uų]|pranc[uū]z[uų]|vokie[cč]i[uų]|rus[uų]|lenk[uų]|japon[uų]|ispan[uų]|ital[uų]|ukrainie[cč]i[uų]|norveg[uų]|dan[uų]|[sš]ved[uų]|suomi[uų]|portugal[uų]|kor[eė]jie[cč]i[uų]|kin[uų])\s+kalba\b/i,
  );
  if (langMatch) {
    language = normalizeLanguage(langMatch[1]);
  }

  const subtitles = [];
  if (/su\s+lietuvi[sš]kais\s+subtitrais/i.test(text)) {
    subtitles.push('LT');
  }
  if (/su\s+angli[sš]kais\s+subtitrais/i.test(text)) {
    subtitles.push('EN');
  }
  if (/lietuvi[sš]ki\s+ir\s+angli[sš]ki\s+subtitrai/i.test(text)) {
    if (!subtitles.includes('LT')) subtitles.push('LT');
    if (!subtitles.includes('EN')) subtitles.push('EN');
  }

  const isDubbed = language === 'LT' ? true : language ? false : null;
  return { language, subtitles, isDubbed, rawHint: langMatch ? langMatch[0] : '' };
}

function parseRunningTime(raw) {
  if (!raw) return null;
  const m = String(raw).match(/(\d+)/);
  return m ? Number(m[1]) || null : null;
}

function parseReleaseYear(film) {
  if (film.ReleaseDate) {
    const y = Number(String(film.ReleaseDate).slice(0, 4));
    if (y >= 1900 && y <= 2100) return y;
  }
  if (film.info_release) {
    const m = String(film.info_release).match(/\b(19\d\d|20\d\d)\b/);
    if (m) return Number(m[1]);
  }
  return null;
}

export async function scrapeVue() {
  const res = await fetchWithTimeout(
    SHOWINGS_URL,
    {
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
    },
    25_000,
  );

  const data = await res.json();
  const films = data?.films;
  if (!Array.isArray(films)) {
    throw new Error('Vue Kinas вернул некорректный JSON (отсутствует массив films)');
  }

  const activeFilms = films.filter(
    (f) => !f.hidden && Array.isArray(f.showings) && f.showings.length > 0,
  );

  // Enrich each active film with language/subtitle details from its detail page
  const langDetails = await mapConcurrent(activeFilms, 6, async (film) => {
    if (!film.filmlink) {
      return { language: null, subtitles: [], isDubbed: null, rawHint: '' };
    }
    try {
      const detailUrl = new URL(film.filmlink, BASE_URL).toString();
      const pageRes = await fetchWithTimeout(
        detailUrl,
        { headers: { Accept: 'text/html' } },
        12_000,
      );
      const html = await pageRes.text();
      return parseVueLanguageFromHtml(html);
    } catch {
      return { language: null, subtitles: [], isDubbed: null, rawHint: '' };
    }
  });

  const results = [];
  activeFilms.forEach((film, idx) => {
    const langInfo = langDetails[idx];
    const movieUrl = film.filmlink ? new URL(film.filmlink, BASE_URL).toString() : null;
    const genres = Array.isArray(film.genres?.names)
      ? film.genres.names.map((g) => g.name).filter(Boolean)
      : [];
    const year = parseReleaseYear(film);
    const duration = parseRunningTime(film.info_runningtime);

    for (const showing of film.showings || []) {
      const date = showing.date_time;
      if (!date) continue;

      for (const slot of showing.times || []) {
        if (slot.hidden || !slot.time) continue;

        const slotLang = normalizeLanguage(slot.lang) || langInfo.language;
        const bookingUrl = slot.link ? new URL(slot.link, BASE_URL).toString() : movieUrl;

        results.push({
          cinema: CINEMA_NAME,
          cinema_group: 'vue',
          title: decodeHtmlEntities(film.title || ''),
          original_title: decodeHtmlEntities(film.title_orginal || '') || null,
          year,
          duration_minutes: duration,
          age_rating: film.info_age ? String(film.info_age).trim() : null,
          genres,
          poster_url: film.image_poster || null,
          auditorium: slot.screen_number ? `${slot.screen_number} salė` : null,
          date,
          time: String(slot.time).trim().slice(0, 5),
          format: slot.screen_type || '2D',
          language: slotLang,
          subtitles: langInfo.subtitles,
          is_dubbed_lt: langInfo.isDubbed,
          raw_lang_hint: langInfo.rawHint,
          booking_url: bookingUrl,
          movie_url: movieUrl,
        });
      }
    }
  });

  if (results.length === 0) {
    throw new Error('Vue Vilnius Ozas не вернул ни одного сеанса');
  }

  return results;
}
