import {
  decodeHtmlEntities,
  fetchWithTimeout,
  mapConcurrent,
  normalizeLanguage,
  normalizeSubtitles,
} from '../normalize.js';

const API_BASE = 'https://api.pasaka.lt';
const SITE_BASE = 'https://pasaka.lt';

function resolvePasakaVenue(theater) {
  if (!theater) return null;
  const id = Number(theater.id);
  const slug = String(theater.slug || '').toLowerCase();
  const name = String(theater.name || '').toLowerCase();

  if (id === 1 || slug.includes('senamies') || name.includes('senamies')) {
    return 'Pasaka Senamiestis';
  }
  if (id === 7 || slug.includes('paup') || name.includes('paup')) {
    return 'Pasaka Paupys';
  }
  return null;
}

async function fetchScheduleBucket(scheduleType) {
  const url = `${API_BASE}/movies?include=mpaaRating,genres,collections&filter[project_identifier]=pasaka&filter[schedule]=${scheduleType}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 25_000);
  const json = await res.json();
  return Array.isArray(json?.data) ? json.data : [];
}

export async function scrapePasaka({ dateFrom, dateTo }) {
  const [nowMovies, soonMovies] = await Promise.all([
    fetchScheduleBucket('now'),
    fetchScheduleBucket('soon').catch(() => []),
  ]);

  // Merge movies across "now" and "soon" buckets by slug
  const moviesBySlug = new Map();
  for (const movie of [...nowMovies, ...soonMovies]) {
    if (!movie?.slug) continue;
    if (!moviesBySlug.has(movie.slug)) {
      moviesBySlug.set(movie.slug, {
        ...movie,
        events: [...(movie.events || [])],
      });
    } else {
      const existing = moviesBySlug.get(movie.slug);
      existing.events.push(...(movie.events || []));
    }
  }

  // Filter movies that have at least one non-cancelled event in Senamiestis or Paupys within date range
  const activeMovies = [];
  for (const movie of moviesBySlug.values()) {
    const qualifyingEvents = (movie.events || []).filter((ev) => {
      if (ev?.is_cancelled) return false;
      const venue = resolvePasakaVenue(ev.theater);
      if (!venue) return false;
      const d = ev.starts_at?.date;
      if (!d) return false;
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      return true;
    });
    if (qualifyingEvents.length > 0) {
      activeMovies.push({ ...movie, qualifyingEvents });
    }
  }

  // Fetch spoken & subtitle languages for each active movie concurrently
  const details = await mapConcurrent(activeMovies, 6, async (movie) => {
    try {
      const detailUrl = `${API_BASE}/movies/${encodeURIComponent(movie.slug)}?include=languages,countries`;
      const res = await fetchWithTimeout(
        detailUrl,
        { headers: { Accept: 'application/json' } },
        15_000,
      );
      const json = await res.json();
      return json?.data || null;
    } catch {
      return null;
    }
  });

  const results = [];
  activeMovies.forEach((movie, idx) => {
    const detail = details[idx];
    const soundLangs = Array.isArray(detail?.sound_languages) ? detail.sound_languages : [];
    const subLangs = Array.isArray(detail?.subtitle_languages) ? detail.subtitle_languages : [];

    const hasExplicitDubTag =
      soundLangs.some(
        (l) =>
          String(l.id) === '1' ||
          /(?:[iį]garsint|dubliuot)/i.test(String(l.name || '')),
      ) || /\(\s*dubliuot[a-z]*\s*\)/i.test(movie.name || '');

    let language = hasExplicitDubTag ? 'LT' : null;
    if (!language) {
      for (const l of soundLangs) {
        const code = normalizeLanguage(l.name);
        if (code) {
          language = code;
          break;
        }
      }
    }

    const subtitles = normalizeSubtitles(subLangs.map((s) => s.name));
    const ratingRaw = movie.mpaa_rating?.name;
    const ageRating = ratingRaw
      ? String(ratingRaw).replace(/^N(\d+)$/i, 'N-$1').toUpperCase()
      : null;
    const genres = Array.isArray(movie.genres)
      ? movie.genres.map((g) => g.name).filter(Boolean)
      : [];
    const posterUrl =
      movie.image?.poster || movie.image?.original || detail?.image?.original || null;
    const movieUrl = `${SITE_BASE}/filmas/${movie.slug}`;

    for (const ev of movie.qualifyingEvents) {
      const cinema = resolvePasakaVenue(ev.theater);
      const date = ev.starts_at?.date;
      const time = ev.starts_at?.time;
      if (!cinema || !date || !time) continue;

      const bookingUrl = ev.markus_link
        ? String(ev.markus_link).replace(/^http:\/\//i, 'https://')
        : movieUrl;

      results.push({
        cinema,
        cinema_group: 'pasaka',
        title: decodeHtmlEntities(movie.name || ''),
        original_title: decodeHtmlEntities(movie.original_name || '') || null,
        year: movie.release_year ? Number(movie.release_year) || null : null,
        duration_minutes: movie.runtime ? Number(movie.runtime) || null : null,
        age_rating: ageRating,
        genres,
        poster_url: posterUrl,
        auditorium: null,
        date,
        time: String(time).slice(0, 5),
        format: '2D',
        language,
        subtitles,
        is_dubbed_lt: hasExplicitDubTag || (language === 'LT' && subtitles.length === 0),
        raw_lang_hint: [
          ...soundLangs.map((s) => s.name),
          ev.info_text || '',
          ev.tag_text || '',
        ].join(' '),
        booking_url: bookingUrl,
        movie_url: movieUrl,
      });
    }
  });

  if (results.length === 0) {
    throw new Error('Pasaka (Senamiesčio / Paupio) не вернула ни одного сеанса');
  }

  return results;
}
