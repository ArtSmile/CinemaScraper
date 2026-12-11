export const VILNIUS_TZ = 'Europe/Vilnius';

const vilniusPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: VILNIUS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});

/**
 * Formats a Date object (or epoch ms / ISO string) strictly in Europe/Vilnius.
 */
export function toVilniusDateTime(input) {
  const dateObj = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dateObj.getTime())) {
    throw new Error(`Invalid date input: ${String(input)}`);
  }
  const parts = Object.fromEntries(
    vilniusPartsFormatter.formatToParts(dateObj).map((p) => [p.type, p.value]),
  );
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${hour}:${parts.minute}`;
  const rawOffset = parts.timeZoneName || 'GMT+02:00';
  const offsetMatch = rawOffset.match(/([+-]\d{2}:\d{2})/);
  const offset = offsetMatch ? offsetMatch[1] : '+02:00';
  return {
    date,
    time,
    offset,
    iso: `${date}T${time}:${parts.second}${offset}`,
    startsAt: `${date}T${time}:00${offset}`,
  };
}

/**
 * Builds an ISO timestamp in Europe/Vilnius from local Vilnius wall-clock YYYY-MM-DD and HH:mm.
 */
export function buildVilniusStartsAt(dateStr, timeStr) {
  const cleanDate = String(dateStr).trim();
  const cleanTime = String(timeStr).trim().slice(0, 5);
  // Probe noon UTC on that date to get the exact Europe/Vilnius offset (+02:00 or +03:00 DST)
  const probe = new Date(`${cleanDate}T12:00:00Z`);
  const { offset } = toVilniusDateTime(probe);
  return {
    date: cleanDate,
    time: cleanTime,
    startsAt: `${cleanDate}T${cleanTime}:00${offset}`,
  };
}

/**
 * Adds N calendar days to a YYYY-MM-DD string.
 */
export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * HTTP helper with timeout and clean error reporting.
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 20_000) {
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    ...options.headers,
  };
  try {
    const res = await fetch(url, {
      ...options,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const httpErr = new Error(`HTTP ${res.status} ${res.statusText} (${url})`);
      httpErr.status = res.status;
      throw httpErr;
    }
    return res;
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      const timeoutErr = new Error(`Превышено время ожидания (${timeoutMs} мс) при запросе ${url}`, {
        cause: err,
      });
      timeoutErr.retryable = true;
      throw timeoutErr;
    }
    throw err;
  }
}

/**
 * Server-side hiccups worth another try: 5xx, 429, timeouts and network failures.
 * 4xx such as a Cloudflare 403 are final, so they are never retried.
 */
function isRetryableFetchError(err) {
  if (err?.retryable) return true;
  if (typeof err?.status === 'number') return err.status >= 500 || err.status === 429;
  return err instanceof TypeError; // undici: "fetch failed" (DNS, reset, refused)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * fetchWithTimeout that retries transient failures, waiting delaysMs[i] before retry i+1.
 * Forum Cinemas, for one, answers 502 for a short while each time its feed cache is rebuilt.
 */
export async function fetchWithRetry(
  url,
  options = {},
  timeoutMs = 20_000,
  { delaysMs = [5_000, 15_000, 30_000], label = url } = {},
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchWithTimeout(url, options, timeoutMs);
    } catch (err) {
      if (attempt >= delaysMs.length || !isRetryableFetchError(err)) throw err;
      const delay = delaysMs[attempt];
      console.log(
        `  [retry] ${label}: ${err.message}; попытка ${attempt + 2}/${delaysMs.length + 1} через ${Math.round(delay / 1000)} с`,
      );
      await sleep(delay);
    }
  }
}

/**
 * Simple concurrency limiter for batch HTTP requests.
 */
export async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Decodes common HTML entities in titles/descriptions.
 */
export function decodeHtmlEntities(str) {
  if (!str) return '';
  const named = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#039;': "'",
    '&apos;': "'",
    '&nbsp;': ' ',
    '&ndash;': '–',
    '&mdash;': '—',
    '&bdquo;': '„',
    '&ldquo;': '“',
    '&rdquo;': '”',
    '&lsquo;': '‘',
    '&rsquo;': '’',
    '&hellip;': '…',
    '&scaron;': 'š',
    '&Scaron;': 'Š',
    '&eacute;': 'é',
    '&Eacute;': 'É',
    '&egrave;': 'è',
    '&aacute;': 'á',
    '&oacute;': 'ó',
    '&uuml;': 'ü',
    '&ouml;': 'ö',
    '&auml;': 'ä',
  };
  return String(str)
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&[a-zA-Z0-9]+;/g, (entity) => named[entity] ?? entity)
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const LANGUAGE_PATTERNS = [
  [/^(?:lt|lit|lietuvi[uų]|lietuvi[sš]k|lithuanian)/i, 'LT'],
  [/^(?:en|eng|angl[uų]|angli[sš]k|english)/i, 'EN'],
  [/^(?:fr|fra|fre|pranc[uū]z[uų]|french)/i, 'FR'],
  [/^(?:de|deu|ger|vokie[cč]i[uų]|german)/i, 'DE'],
  [/^(?:ru|rus|rus[uų]|russian)/i, 'RU'],
  [/^(?:pl|pol|lenk[uų]|polish)/i, 'PL'],
  [/^(?:ja|jpn|japon[uų]|japanese)/i, 'JA'],
  [/^(?:es|spa|ispan[uų]|spanish)/i, 'ES'],
  [/^(?:it|ita|ital[uų]|italian)/i, 'IT'],
  [/^(?:uk|ukr|ukrainie[cč]i[uų]|ukrainian)/i, 'UK'],
  [/^(?:no|nor|nb|nn|norveg[uų]|norwegian)/i, 'NO'],
  [/^(?:da|dan|dan[uų]|danish)/i, 'DA'],
  [/^(?:sv|swe|[sš]ved[uų]|swedish)/i, 'SV'],
  [/^(?:fi|fin|suomi[uų]|finnish)/i, 'FI'],
  [/^(?:pt|por|portugal[uų]|portuguese)/i, 'PT'],
  [/^(?:ko|kor|kor[eė]jie[cč]i[uų]|korean)/i, 'KO'],
  [/^(?:zh|chi|zho|kin[uų]|mandarin[uų]|kanton[uų]|chinese)/i, 'ZH'],
  [/^(?:he|heb|hebraj[uų]|hebrew)/i, 'HE'],
  [/^(?:yi|yid|jidi[sš]|yiddish)/i, 'YI'],
  [/^(?:la|lat|lotyn[uų]|latin)/i, 'LA'],
  [/^(?:lv|lav|latvi[uų]|latvian)/i, 'LV'],
  [/^(?:et|est|est[uų]|estonian)/i, 'ET'],
  [/^(?:cs|cze|ces|[cč]ek[uų]|czech)/i, 'CS'],
  [/^(?:hu|hun|vengr[uų]|hungarian)/i, 'HU'],
  [/^(?:ro|ron|rum|rumun[uų]|romanian)/i, 'RO'],
  [/^(?:tr|tur|turk[uų]|turkish)/i, 'TR'],
  [/^(?:ar|ara|arab[uų]|arabic)/i, 'AR'],
  [/^(?:hi|hin|hindi)/i, 'HI'],
  [/^(?:fa|per|fas|pers[uų]|persian|farsi)/i, 'FA'],
  [/^(?:el|gre|ell|graik[uų]|greek)/i, 'EL'],
  [/^(?:nl|nld|dut|oland[uų]|nyderland[uų]|dutch)/i, 'NL'],
  [/^(?:is|isl|ice|island[uų]|icelandic)/i, 'IS'],
  [/^(?:ka|geo|kartvel[uų]|gruzin[uų]|georgian)/i, 'KA'],
  [/^(?:hy|arm|arm[eė]n[uų]|armenian)/i, 'HY'],
  [/^(?:sr|srp|serb[uų]|serbian)/i, 'SR'],
  [/^(?:hr|hrv|kroat[uų]|croatian)/i, 'HR'],
  [/^(?:th|tha|taj[uų]|thai)/i, 'TH'],
  [/^(?:vi|vie|vietnamie[cč]i[uų]|vietnamese)/i, 'VI'],
  [/^(?:id|ind|indonezie[cč]i[uų]|indonesian)/i, 'ID'],
];

/**
 * Normalizes a language string or ISO code to a 2-letter uppercase code (e.g. EN, LT) or null.
 */
export function normalizeLanguage(raw) {
  if (!raw) return null;
  let cleaned = decodeHtmlEntities(String(raw))
    .trim()
    .replace(/^(?:filmas\s+|kalba\s*:?\s*|subtitrai\s*:?\s*)/i, '')
    .replace(/\s+(?:k\.|kalba|sub\.|subtitrai|subtitrais)$/i, '')
    .trim();

  if (!cleaned) return null;
  if (/^(?:n[eė]ra|none|null|unknown|-|be\s+dialog[uų]|be\s+[zž]od[zž]i[uų]|[iį]vairios|fremen[uų])/i.test(cleaned)) {
    return null;
  }
  if (/(?:[iį]garsint[a-z]*\s+lietuvi|dubliuot[a-z]*\s+lietuvi|^dubliuot)/i.test(cleaned)) {
    return 'LT';
  }

  for (const [regex, code] of LANGUAGE_PATTERNS) {
    if (regex.test(cleaned)) return code;
  }

  if (/^[a-zA-Z]{2}$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  return null;
}

/**
 * Normalizes an array or delimited string of subtitle languages into unique 2-letter codes.
 */
export function normalizeSubtitles(rawList) {
  if (!rawList) return [];
  const items = Array.isArray(rawList) ? rawList : String(rawList).split(/[,;/+]+/);
  const codes = new Set();
  for (const item of items) {
    const code = normalizeLanguage(item);
    if (code) codes.add(code);
  }
  return [...codes];
}

/**
 * Normalizes screening format (2D, 3D, IMAX, IMAX 3D, etc.).
 */
export function normalizeFormat(rawFormat, rawTitle = '') {
  const combined = `${rawFormat || ''} ${rawTitle || ''}`;
  const hasImax = /\bIMAX\b/i.test(combined);
  const has3d = /\b3D\b/i.test(combined);
  const hasIsense = /\biSense\b/i.test(combined);
  if (hasImax && has3d) return 'IMAX 3D';
  if (hasImax) return 'IMAX';
  if (hasIsense && has3d) return 'iSense 3D';
  if (hasIsense) return 'iSense';
  if (has3d) return '3D';
  if (/\b35\s*mm\b/i.test(combined)) return '35mm';
  return '2D';
}

/**
 * Determines whether a screening is dubbed/voiced in Lithuanian (or original Lithuanian without foreign track).
 */
export function computeIsDubbedLt({ language, subtitles = [], rawText = '', explicitDub = null }) {
  if (explicitDub === true) return true;
  if (explicitDub === false && language && language !== 'LT') return false;

  const text = decodeHtmlEntities(rawText);
  if (
    /(?:\(\s*dubbed\s*\)|\(\s*dub\s*\)|\(\s*lt\s*dub\s*\)|dubliuot[a-z]*|[iį]garsint[a-z]*\s+lietuvi[sš]kai|lietuvi[sš]kai\s+film[aą]\s+dubliavo)/i.test(
      text,
    )
  ) {
    return true;
  }
  if (
    /(?:with\s+lithuanian\s+subtitles|su\s+lietuvi[sš]kais\s+subtitrais|originalo\s+kalba)/i.test(
      text,
    ) &&
    language !== 'LT'
  ) {
    return false;
  }
  if (language === 'LT') {
    return true;
  }
  return false;
}

const PROMO_PREFIX_RE =
  /^(?:5\s*eur[uų]\s*diena\s*:\s*|pamatyk\s+kine(?:\s+premjera)?\s*:\s*|pasiklyd[eę]\s+ekrane\s+pristato\s*:\s*|lnk\s+(?:kino\s+startas|premiere)\s*:\s*|rc\s+premiere\s*:\s*|mano\s+pranc[uū]z[uų]\s+animacijos\s+dienos\.\s*|myfrenchanimationdays\.\s*(?:french\s+)?|[sš]vent[eė]s\s+su\s+pasaka\s*:\s*|kal[eė]dos\s+su\s+pasaka\s*:\s*|ypatingas\s+seansas\s*:\s*|specialus\s+seansas\s*:\s*|i[sš]ankstinis(?:\s+seansas)?\s*:\s*|bohemi[sš]ki\s+vakarai\s*:\s*|seansai\s+su\s+ma[zž]yliais\s*:\s*|[iį]\s+kin[aą]\s+su\s+augintiniu\s*:\s*|[sš]eim[uų]\s+sekmadienis\s*:\s*|filmai\s*\+\s*virbalai\s*:\s*|vidurnak[cč]io\s+klyksmai\s*:\s*)/iu;

const PAREN_NOISE_RE =
  /\(\s*(?:2d|3d|imax(?:\s*3d)?|isense|dolby\s*atmos|lt|en|ru|pl|fr|de|dub|sub|lt\s*dub|lt\s*sub|dubbed|dubliuot[a-z]*(?:\s+lietuvi[sš]kai)?|[iį]garsint[a-z]*(?:\s+lietuvi[sš]kai)?|subtitruot[a-z]*|with\s+lithuanian\s+subtitles|su\s+lietuvi[sš]kais\s+subtitrais|originalo\s+kalba|kartojimas|premjera|i[sš]ankstinis|n-?\d{1,2}|v|s|19\d{2}|20\d{2})\s*\)/giu;

const TRAILING_NOISE_RE =
  /(?:\s*\|\s*screening\s+presented\s+by.*$|\s*[-–—]?\s*seansas\s+[iį]garsintas\s+lietuvi[sš]kai.*$|\s*[-–—]?\s*[iį]garsinta\s+lietuvi[sš]kai.*$|\s*[-–—]?\s*dubliuot[a-z]*\s+lietuvi[sš]kai.*$|\s+(?:3D|2D|IMAX)$)/giu;

/**
 * Cleans a movie title from technical tags, dubbing notes, age ratings, and promo prefixes.
 */
export function cleanMovieTitle(rawTitle, rawOriginalTitle = '') {
  if (!rawTitle) return '';
  let title = decodeHtmlEntities(rawTitle);

  // Strip embedded "(Original Title)" at the end (used by Vue Kinas, e.g. "AŠ BŪSIU ROKIS (I Play Rocky)")
  if (rawOriginalTitle) {
    const origClean = cleanMovieTitle(rawOriginalTitle, '');
    if (origClean && origClean.length >= 2) {
      const escaped = origClean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const trailingOrigRe = new RegExp(`\\(\\s*${escaped}\\s*\\)\\s*$`, 'i');
      const stripped = title.replace(trailingOrigRe, '').trim();
      if (stripped.length >= 2) {
        title = stripped;
      }
    }
  }

  // Strip promo prefixes repeatedly in case of nested prefixes
  for (let i = 0; i < 3; i++) {
    const next = title.replace(PROMO_PREFIX_RE, '').trim();
    if (next === title || next.length < 2) break;
    title = next;
  }

  // Handle "Akiros Kurosawos „Ran“" style quoted titles after promo prefix removal
  const authorQuotedMatch = title.match(/^[A-ZĄČĘĖĮŠŲŪŽ][\wąčęėįšųūž.\s-]{2,35}[„"“]([^„"“”]{2,})[”"“]\s*(?:\(\d{4}\))?$/);
  if (authorQuotedMatch) {
    title = authorQuotedMatch[1].trim();
  }

  title = title
    .replace(PAREN_NOISE_RE, ' ')
    .replace(TRAILING_NOISE_RE, ' ')
    .replace(/[‘’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

  // Strip outer quotes if entire title is quoted
  title = title.replace(/^[„"“«]+|[”"“»]+$/g, '').trim();

  return title;
}

/**
 * Converts ALL-CAPS titles (like "KATINAS SU SKRYBĖLE") into readable sentence case
 * when no mixed-case variant is available from another cinema.
 */
function normalizeAllCapsTitle(title) {
  if (!title) return '';
  const letters = [...title].filter((ch) => /\p{L}/u.test(ch));
  if (letters.length <= 4) return title; // Keep short acronyms
  const allUpper = letters.every((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase());
  if (!allUpper) return title;
  const lower = title.toLowerCase();
  return lower.replace(/(^\p{L}|[:.!?]\s+\p{L})/gu, (m) => m.toUpperCase());
}

/**
 * Generates normalized comparison keys for matching the same movie across cinemas.
 */
export function buildComparisonKeys(title, originalTitle) {
  const keys = new Set();
  for (const raw of [title, originalTitle]) {
    if (!raw) continue;
    const cleaned = cleanMovieTitle(raw);
    if (!cleaned) continue;

    const fold = cleaned
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ł/g, 'l')
      .replace(/['’‘`".:,;!?()[\]/\\–—-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (fold.length >= 2) {
      keys.add(fold);
      // Also add variant without leading English article "the " so e.g.
      // "Hunger Games: Sunrise on the Reaping" (Vue) matches "The Hunger Games: Sunrise on the Reaping" (Forum)
      const withoutThe = fold.replace(/^the\s+/, '').trim();
      if (withoutThe.length >= 4 && withoutThe !== fold) {
        keys.add(withoutThe);
      }
    }
  }
  return [...keys];
}

function slugifyId(str) {
  return (
    String(str || 'movie')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'movie'
  );
}

function isMixedCase(str) {
  if (!str) return false;
  const letters = [...str].filter((ch) => /\p{L}/u.test(ch));
  if (letters.length <= 3) return true;
  const hasLower = letters.some((ch) => ch === ch.toLowerCase() && ch !== ch.toUpperCase());
  return hasLower;
}

function hasLithuanianChars(str) {
  return /[ąčęėįšųūžĄČĘĖĮŠŲŪŽ]/.test(str || '');
}

/**
 * Picks the best display title (preferring mixed-case Lithuanian title over ALL-CAPS or English-only).
 */
function pickBestTitle(candidates) {
  const valid = candidates.filter(Boolean);
  if (valid.length === 0) return 'Be pavadinimo';

  const scored = valid.map((t) => {
    let score = 0;
    if (isMixedCase(t)) score += 4;
    if (hasLithuanianChars(t)) score += 3;
    // Prefer concise clean titles over overly verbose ones
    if (t.length >= 3 && t.length <= 60) score += 1;
    return { title: t, score };
  });

  scored.sort((a, b) => b.score - a.score || a.title.length - b.title.length);
  return normalizeAllCapsTitle(scored[0].title);
}

function pickBestOriginalTitle(candidates, chosenTitle) {
  const valid = candidates.filter(Boolean);
  if (valid.length === 0) return null;
  const scored = valid.map((t) => {
    let score = 0;
    if (isMixedCase(t)) score += 4;
    if (!hasLithuanianChars(t)) score += 2;
    return { title: t, score };
  });
  scored.sort((a, b) => b.score - a.score || a.title.length - b.title.length);
  return normalizeAllCapsTitle(scored[0].title);
}

/**
 * Merges raw screening entries from all adapters into deduplicated, sorted movie objects.
 */
export function normalizeAndMergeShowtimes(rawEntries, { dateFrom, dateTo }) {
  // Filter to date horizon [dateFrom .. dateTo]
  const validEntries = [];
  for (const entry of rawEntries) {
    if (!entry?.date || !entry?.time || !entry?.title) continue;
    if (dateFrom && entry.date < dateFrom) continue;
    if (dateTo && entry.date > dateTo) continue;

    const cleanTitle = cleanMovieTitle(entry.title, entry.original_title);
    const cleanOriginal = entry.original_title
      ? cleanMovieTitle(entry.original_title, '')
      : '';

    if (!cleanTitle && !cleanOriginal) continue;

    const language = normalizeLanguage(entry.language);
    const subtitles = normalizeSubtitles(entry.subtitles);
    const format = normalizeFormat(entry.format, `${entry.title} ${entry.raw_format_hint || ''}`);
    const is_dubbed_lt = computeIsDubbedLt({
      language,
      subtitles,
      rawText: `${entry.title} ${entry.original_title || ''} ${entry.raw_lang_hint || ''}`,
      explicitDub: entry.is_dubbed_lt,
    });
    const finalLanguage = language ?? (is_dubbed_lt ? 'LT' : null);
    const { date, time, startsAt } = buildVilniusStartsAt(entry.date, entry.time);

    validEntries.push({
      cleanTitle: cleanTitle || cleanOriginal,
      cleanOriginal: cleanOriginal || null,
      year: entry.year ? Number(entry.year) || null : null,
      duration_minutes: entry.duration_minutes ? Number(entry.duration_minutes) || null : null,
      age_rating: entry.age_rating ? String(entry.age_rating).trim() : null,
      genres: Array.isArray(entry.genres)
        ? entry.genres.map((g) => decodeHtmlEntities(g).trim()).filter(Boolean)
        : [],
      poster_url: entry.poster_url || null,
      showtime: {
        cinema: entry.cinema,
        cinema_group: entry.cinema_group,
        auditorium: entry.auditorium || null,
        date,
        time,
        starts_at: entry.starts_at || startsAt,
        format,
        language: finalLanguage,
        subtitles,
        is_dubbed_lt,
        booking_url: entry.booking_url || null,
        movie_url: entry.movie_url || null,
      },
    });
  }

  // Union-Find to merge entries sharing any normalized title or original_title key
  const parent = validEntries.map((_, i) => i);
  function find(i) {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }
  function union(a, b) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  }

  const keyToIndex = new Map();
  for (let i = 0; i < validEntries.length; i++) {
    const e = validEntries[i];
    const keys = buildComparisonKeys(e.cleanTitle, e.cleanOriginal);
    for (const key of keys) {
      if (keyToIndex.has(key)) {
        union(keyToIndex.get(key), i);
      } else {
        keyToIndex.set(key, i);
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < validEntries.length; i++) {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(validEntries[i]);
  }

  const usedIds = new Set();
  const movies = [];

  for (const items of groups.values()) {
    const title = pickBestTitle(items.map((x) => x.cleanTitle));
    const original_title = pickBestOriginalTitle(
      items.map((x) => x.cleanOriginal),
      title,
    );

    let baseId = slugifyId(original_title || title);
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix++}`;
    }
    usedIds.add(id);

    // Deduplicate identical showtimes (same cinema + date + time + auditorium + format)
    const seenShowtimes = new Set();
    const showtimes = [];
    for (const item of items) {
      const st = item.showtime;
      const dedupKey = `${st.cinema}|${st.date}|${st.time}|${st.auditorium || ''}|${st.format}|${st.booking_url || ''}`;
      if (seenShowtimes.has(dedupKey)) continue;
      seenShowtimes.add(dedupKey);
      showtimes.push(st);
    }

    // Strictly sort showtimes: first by date, then by time within date, then by cinema
    showtimes.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.time.localeCompare(b.time) ||
        a.cinema.localeCompare(b.cinema),
    );

    const cinemas = [...new Set(showtimes.map((s) => s.cinema))];
    const languages = [...new Set(showtimes.map((s) => s.language).filter(Boolean))];
    const genresMap = new Map();
    for (const g of items.flatMap((x) => x.genres)) {
      const k = g.toLowerCase();
      if (!genresMap.has(k)) genresMap.set(k, g);
    }

    movies.push({
      id,
      title,
      original_title,
      year: items.find((x) => x.year)?.year ?? null,
      duration_minutes: items.find((x) => x.duration_minutes)?.duration_minutes ?? null,
      age_rating: items.find((x) => x.age_rating)?.age_rating ?? null,
      genres: [...genresMap.values()],
      poster_url: items.find((x) => x.poster_url)?.poster_url ?? null,
      cinemas,
      languages,
      showtimes,
    });
  }

  // Sort movies by earliest upcoming screening date+time, then alphabetically by title
  movies.sort((a, b) => {
    const aFirst = `${a.showtimes[0]?.date || '9999-99-99'}T${a.showtimes[0]?.time || '99:99'}`;
    const bFirst = `${b.showtimes[0]?.date || '9999-99-99'}T${b.showtimes[0]?.time || '99:99'}`;
    return aFirst.localeCompare(bFirst) || a.title.localeCompare(b.title, 'lt');
  });

  return movies;
}
