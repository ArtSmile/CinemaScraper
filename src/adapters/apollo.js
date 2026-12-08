import {
  decodeHtmlEntities,
  fetchWithTimeout,
  normalizeLanguage,
  toVilniusDateTime,
} from '../normalize.js';

const SCHEDULE_ENDPOINT = 'https://www.apollokinas.lt/xml/Schedule/';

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
    { headers: { Accept: 'application/json' } },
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

export async function scrapeApollo({ dateFrom, horizonDays = 21 }) {
  const settled = await Promise.allSettled(
    VILNIUS_AREAS.map((area) => fetchAreaSchedule(area, dateFrom, horizonDays)),
  );

  const allEntries = [];
  const partialErrors = [];

  settled.forEach((outcome, idx) => {
    const venue = VILNIUS_AREAS[idx];
    if (outcome.status === 'fulfilled') {
      allEntries.push(...outcome.value);
    } else {
      partialErrors.push({
        source: 'apollo',
        cinema: venue.cinema,
        message: outcome.reason?.message || String(outcome.reason),
      });
    }
  });

  if (allEntries.length === 0) {
    const reason = partialErrors.map((e) => `${e.cinema}: ${e.message}`).join('; ');
    throw new Error(reason || 'Apollo Kinas (Вильнюс) не вернул ни одного сеанса');
  }

  return { entries: allEntries, partialErrors };
}
