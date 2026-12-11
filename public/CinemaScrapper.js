(function () {
  'use strict';

  if (window.plugin_vilnius_cinema_ready) return;
  window.plugin_vilnius_cinema_ready = true;

  var DATA_URL = 'https://artsmile.github.io/CinemaScraper/vilnius-movies.json';
  var COMPONENT_NAME = 'vilnius_cinema';
  var TMDB_CACHE_KEY = 'vilnius_cinema_tmdb_cache_v1';
  var GRID_TWO_COLUMNS_MIN_EM = 66;
  var MAX_COUNTRIES_SHOWN = 2;
  var SCHEDULE_BUCKET_MS = 15 * 60 * 1000;
  // Card sources whose ids are TMDB ids.
  var TMDB_CARD_SOURCES = { tmdb: true, cub: true };

  var LANG_NAMES_RU = {
    EN: 'Английский',
    LT: 'Литовский',
    RU: 'Русский',
    FR: 'Французский',
    DE: 'Немецкий',
    ES: 'Испанский',
    IT: 'Итальянский',
    JA: 'Японский',
    PL: 'Польский',
    UK: 'Украинский',
    NO: 'Норвежский',
    DA: 'Датский',
    SV: 'Шведский',
    FI: 'Финский',
    PT: 'Португальский',
    KO: 'Корейский',
    ZH: 'Китайский',
    CS: 'Чешский',
    LV: 'Латышский',
    ET: 'Эстонский',
    HE: 'Иврит',
    LA: 'Латынь',
    YI: 'Идиш',
    UNKNOWN: 'Не указан'
  };

  var MONTHS_SHORT_RU = [
    'янв', 'фев', 'мар', 'апр', 'мая', 'июн',
    'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'
  ];

  var WEEKDAYS_SHORT_RU = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  var WEEKDAYS_FULL_RU = [
    'Воскресенье', 'Понедельник', 'Вторник',
    'Среда', 'Четверг', 'Пятница', 'Суббота'
  ];

  // Dates travel as 'YYYY-MM-DD' strings; calendar maths runs in UTC so DST never shifts a day.
  function pad2(n) {
    return ('0' + n).slice(-2);
  }

  function parseDateStr(yyyyMmDd, addDays) {
    var parts = yyyyMmDd.split('-');
    return new Date(Date.UTC(+parts[0], +parts[1] - 1, +parts[2] + (addDays || 0)));
  }

  var vilniusDateFormat = null;

  function getVilniusTodayStr() {
    try {
      vilniusDateFormat =
        vilniusDateFormat ||
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Vilnius',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        });
      var formatted = vilniusDateFormat.format(new Date());
      if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
    } catch (e) {}
    var now = new Date();
    return now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());
  }

  function addDaysStr(yyyyMmDd, days) {
    var dt = parseDateStr(yyyyMmDd, days);
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  // A session is upcoming if its day is not over and it has not started yet.
  function isSlotUpcoming(slot, todayStr, nowMs) {
    if (!slot.date || slot.date < todayStr) return false;
    var startMs = slot.starts_at ? Date.parse(slot.starts_at) : NaN;
    return isNaN(startMs) || startMs >= nowMs;
  }

  function compareSlots(a, b) {
    return (a.date + ' ' + a.time).localeCompare(b.date + ' ' + b.time);
  }

  function formatSlotTime(slot) {
    return String(slot.time || '').slice(0, 5);
  }

  // Non-empty keys of `list` in first-seen order.
  function uniqueValues(list, getKey) {
    var seen = {};
    var result = [];
    for (var i = 0; i < list.length; i++) {
      var key = getKey(list[i]);
      if (key && !seen[key]) {
        seen[key] = true;
        result.push(key);
      }
    }
    return result;
  }

  // `top` is "Сегодня" / "Завтра" for the nearest days, otherwise the short weekday.
  function formatDateInfo(yyyyMmDd, todayStr, tomorrowStr) {
    var dt = parseDateStr(yyyyMmDd);
    var wd = dt.getUTCDay();
    var isNear = yyyyMmDd === todayStr || yyyyMmDd === tomorrowStr;
    return {
      top: yyyyMmDd === todayStr ? 'Сегодня' : yyyyMmDd === tomorrowStr ? 'Завтра' : WEEKDAYS_SHORT_RU[wd],
      dayMonth: dt.getUTCDate() + ' ' + MONTHS_SHORT_RU[dt.getUTCMonth()],
      weekday: WEEKDAYS_FULL_RU[wd],
      isNear: isNear
    };
  }

  function normalizeCompareTitle(str) {
    if (!str) return '';
    var s = String(str).toLowerCase();
    if (s.normalize) {
      s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    return s
      .replace(/^(?:the|a|an)\s+/i, '')
      .replace(/[^a-z0-9а-яёąčęėįšųūž]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanSearchQuery(str) {
    if (!str) return '';
    return String(str)
      .replace(/^opera'\d+\s*:\s*/i, '')
      .replace(/\b(?:re-?release|director'?s\s+cut|extended)\b/gi, '')
      .replace(/\(\s*(?:19\d\d|20\d\d)\s*\)/g, '')
      .replace(/[.]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function loadTmdbCache() {
    try {
      var raw = Lampa.Storage.get(TMDB_CACHE_KEY, '{}');
      if (typeof raw === 'string') return JSON.parse(raw) || {};
      if (raw && typeof raw === 'object') return raw;
    } catch (e) {}
    return {};
  }

  // Lookups tend to finish in bursts (the first run resolves the whole schedule), so write the
  // cache once they settle instead of after each one.
  var cacheSaveTimer = 0;

  function saveTmdbCacheSoon() {
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(function () {
      try {
        Lampa.Storage.set(TMDB_CACHE_KEY, getCache());
      } catch (e) {}
    }, 1000);
  }

  var tmdbCache = null;
  var tmdbInFlight = {};
  var tmdbDetailsFailed = {};
  var sharedNetwork = null;

  // One long-lived network for TMDB and the schedule: Reguest.clear() silently drops pending
  // callbacks, which would strand the waiters that tmdbInFlight shares between callers.
  function getNetwork() {
    return sharedNetwork || (sharedNetwork = new Lampa.Reguest());
  }

  function getCache() {
    if (!tmdbCache) tmdbCache = loadTmdbCache();
    return tmdbCache;
  }

  function pickBestTmdbCandidate(results, movie) {
    if (!results || !results.length) return null;

    var targetOrig = normalizeCompareTitle(cleanSearchQuery(movie.original_title || ''));
    var targetTitle = normalizeCompareTitle(cleanSearchQuery(movie.title || ''));
    var targetYear = movie.year ? Number(movie.year) : 0;

    var best = null;
    var bestScore = -9999;

    for (var i = 0; i < results.length; i++) {
      var item = results[i];
      if (!item || !item.id) continue;

      var score = 0;
      var candOrig = normalizeCompareTitle(item.original_title || item.original_name || '');
      var candTitle = normalizeCompareTitle(item.title || item.name || '');

      if (targetOrig && (candOrig === targetOrig || candTitle === targetOrig)) {
        score += 65;
      } else if (targetTitle && (candOrig === targetTitle || candTitle === targetTitle)) {
        score += 55;
      } else if (
        targetOrig &&
        candOrig &&
        (candOrig.indexOf(targetOrig) === 0 || targetOrig.indexOf(candOrig) === 0)
      ) {
        score += 28;
      } else if (
        targetTitle &&
        candTitle &&
        (candTitle.indexOf(targetTitle) === 0 || targetTitle.indexOf(candTitle) === 0)
      ) {
        score += 22;
      }

      var relDate = item.release_date || item.first_air_date || '';
      var candYear = relDate ? Number(relDate.slice(0, 4)) : 0;
      if (targetYear && candYear) {
        var diff = Math.abs(targetYear - candYear);
        if (diff === 0) score += 35;
        else if (diff === 1) score += 24;
        else if (diff === 2) score += 6;
        else score -= Math.min(40, diff * 6);
      }

      if (item.poster_path) score += 4;
      if (item.popularity) score += Math.min(10, Number(item.popularity) / 15);

      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }

    if (!best || bestScore < 10) return null;

    var releaseDate = best.release_date || best.first_air_date || '';
    return {
      id: best.id,
      media_type: best.first_air_date && !best.release_date ? 'tv' : 'movie',
      title_ru: best.title || best.name || '',
      original_title: best.original_title || best.original_name || '',
      release_date: releaseDate,
      year: releaseDate ? Number(releaseDate.slice(0, 4)) || null : null,
      poster_path: best.poster_path || '',
      backdrop_path: best.backdrop_path || ''
    };
  }

  function hasTmdbApi() {
    return Boolean(Lampa.TMDB && Lampa.TMDB.api && Lampa.TMDB.key);
  }

  function tmdbApiUrl(path) {
    var sep = path.indexOf('?') === -1 ? '?' : '&';
    return Lampa.TMDB.api(path + sep + 'language=ru&api_key=' + Lampa.TMDB.key());
  }

  function tmdbPosterUrl(posterPath) {
    return Lampa.TMDB.image('t/p/w342' + posterPath);
  }

  function searchTmdbSingle(queryText, callback) {
    if (!queryText || !hasTmdbApi()) {
      callback([]);
      return;
    }
    getNetwork().silent(
      tmdbApiUrl('search/movie?query=' + encodeURIComponent(queryText)),
      function (json) {
        callback(json && Array.isArray(json.results) ? json.results : []);
      },
      function () {
        callback([]);
      }
    );
  }

  function getMovieCacheKey(movie) {
    return movie.id || normalizeCompareTitle(movie.original_title || movie.title);
  }

  // A resolved entry is complete once TMDB details (countries, runtime) are attached.
  function isTmdbEntryComplete(entry) {
    return entry === null || (entry !== undefined && entry.countries !== undefined);
  }

  function fetchTmdbDetails(match, callback) {
    if (!match || !match.id || !hasTmdbApi()) {
      callback(false);
      return;
    }
    getNetwork().silent(
      tmdbApiUrl((match.media_type === 'tv' ? 'tv/' : 'movie/') + match.id),
      function (json) {
        var list = (json && json.production_countries) || [];
        var countries = [];
        for (var i = 0; i < list.length; i++) {
          if (list[i] && list[i].iso_3166_1) {
            countries.push({ code: list[i].iso_3166_1, name: list[i].name || '' });
          }
        }
        if (!countries.length && json && Array.isArray(json.origin_country)) {
          for (var j = 0; j < json.origin_country.length; j++) {
            countries.push({ code: json.origin_country[j], name: '' });
          }
        }
        match.countries = countries;
        var runtime = json && (json.runtime || (json.episode_run_time && json.episode_run_time[0]));
        if (runtime) match.runtime = Number(runtime) || 0;
        callback(true);
      },
      function () {
        callback(false);
      }
    );
  }

  function resolveMovieTmdb(movie, done) {
    var cache = getCache();
    var cacheKey = getMovieCacheKey(movie);

    if (isTmdbEntryComplete(cache[cacheKey]) || tmdbDetailsFailed[cacheKey]) {
      done(cache[cacheKey]);
      return;
    }

    if (tmdbInFlight[cacheKey]) {
      tmdbInFlight[cacheKey].push(done);
      return;
    }

    tmdbInFlight[cacheKey] = [done];

    function notify(result) {
      var waiters = tmdbInFlight[cacheKey] || [];
      delete tmdbInFlight[cacheKey];
      for (var i = 0; i < waiters.length; i++) {
        try {
          waiters[i](result);
        } catch (e) {}
      }
    }

    function finish(result) {
      cache[cacheKey] = result;
      if (!result) {
        saveTmdbCacheSoon();
        notify(result);
        return;
      }
      // Keep the match even if details fail: the next session will retry them.
      fetchTmdbDetails(result, function (ok) {
        if (!ok) tmdbDetailsFailed[cacheKey] = true;
        saveTmdbCacheSoon();
        notify(result);
      });
    }

    if (cache[cacheKey]) {
      finish(cache[cacheKey]);
      return;
    }

    var primaryQuery = cleanSearchQuery(movie.original_title || movie.title);
    var secondaryQuery = cleanSearchQuery(movie.title);

    searchTmdbSingle(primaryQuery, function (results1) {
      var match1 = pickBestTmdbCandidate(results1, movie);
      if (match1) {
        finish(match1);
        return;
      }
      if (secondaryQuery && secondaryQuery.toLowerCase() !== primaryQuery.toLowerCase()) {
        searchTmdbSingle(secondaryQuery, function (results2) {
          finish(pickBestTmdbCandidate(results2, movie));
        });
      } else {
        finish(null);
      }
    });
  }

  function translateCountry(country) {
    var key = 'country_' + String(country.code || '').toLowerCase();
    var translated = '';
    try {
      translated = Lampa.Lang.translate(key);
    } catch (e) {}
    if (translated && translated !== key) return translated;
    return country.name || country.code || '';
  }

  function formatCountries(tmdbInfo) {
    if (!tmdbInfo || !tmdbInfo.countries || !tmdbInfo.countries.length) return '';
    var names = [];
    for (var i = 0; i < tmdbInfo.countries.length && names.length < MAX_COUNTRIES_SHOWN; i++) {
      var name = translateCountry(tmdbInfo.countries[i]);
      if (name) names.push(name);
    }
    return names.join(', ');
  }

  // Mirrors Lampa's own account-login opener: TVs and Electron have no browser to open.
  function openExternalLink(url) {
    var platform = Lampa.Platform;
    try {
      if (platform && (platform.tv() || platform.is('philips') || platform.is('electron'))) {
        return false;
      }
      if (platform && platform.is('android')) {
        if (typeof AndroidJS !== 'undefined' && typeof AndroidJS.openBrowser === 'function') {
          Lampa.Android.openBrowser(url);
          return true;
        }
        return false;
      }
      if (platform && platform.is('nw')) {
        if (typeof nw !== 'undefined' && nw.Shell && nw.Shell.openExternal) {
          nw.Shell.openExternal(url);
          return true;
        }
        return false;
      }
      if (typeof window.open === 'function') {
        window.open(url, '_blank');
        return true;
      }
    } catch (e) {}
    return false;
  }

  // ---------------------------------------------------------------------------
  // Schedule: one fetch per 15-minute bucket, shared by the page, badges and the full card.

  var schedule = { data: null, bucket: -1, waiters: null };

  function loadSchedule(onLoad, onError) {
    var bucket = Math.floor(Date.now() / SCHEDULE_BUCKET_MS);
    if (schedule.data && schedule.bucket === bucket) {
      onLoad(schedule.data);
      return;
    }
    var waiter = { load: onLoad, error: onError };
    if (schedule.waiters) {
      schedule.waiters.push(waiter);
      return;
    }
    schedule.waiters = [waiter];

    function flush(ok) {
      var waiters = schedule.waiters;
      schedule.waiters = null;
      for (var i = 0; i < waiters.length; i++) {
        var cb = ok ? waiters[i].load : waiters[i].error;
        if (cb) cb(schedule.data);
      }
    }

    getNetwork().silent(
      DATA_URL + '?_=' + bucket,
      function (data) {
        schedule.data = data || {};
        schedule.bucket = bucket;
        flush(true);
      },
      function () {
        flush(false);
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Now-showing index: TMDB movie id -> scraped movies, built from the current schedule.

  var nowShowing = { source: null, byTmdbId: {}, waiters: [] };

  // TMDB movie id of a Lampa card, or 0 for series, people and other catalogues.
  function getCardTmdbMovieId(data) {
    if (!data || !data.id || data.original_name || data.name) return 0;
    if (data.media_type && data.media_type !== 'movie') return 0;
    if (data.source && !TMDB_CARD_SOURCES[data.source]) return 0;
    return data.id;
  }

  // A session someone can still go to: it has a cinema and has not started yet.
  function isSlotBookable(slot, todayStr, nowMs) {
    return Boolean(slot.cinema) && isSlotUpcoming(slot, todayStr, nowMs);
  }

  function hasBookableSlot(movie, todayStr, nowMs) {
    return (movie.showtimes || []).some(function (slot) {
      return isSlotBookable(slot, todayStr, nowMs);
    });
  }

  // Bookable sessions of `movies`, in time order.
  function bookableSlotsOf(movies) {
    var todayStr = getVilniusTodayStr();
    var nowMs = Date.now();
    var slots = [];
    movies.forEach(function (movie) {
      (movie.showtimes || []).forEach(function (slot) {
        if (isSlotBookable(slot, todayStr, nowMs)) slots.push(slot);
      });
    });
    return slots.sort(compareSlots);
  }

  // Runs for every poster card, so it only checks and never collects.
  function isNowShowing(tmdbId) {
    var movies = nowShowing.byTmdbId[tmdbId];
    if (!movies) return false;
    var todayStr = getVilniusTodayStr();
    var nowMs = Date.now();
    return movies.some(function (movie) {
      return hasBookableSlot(movie, todayStr, nowMs);
    });
  }

  // Calls `done` once the index matches the current schedule (at once when it already does).
  function whenNowShowingReady(done) {
    loadSchedule(
      function (data) {
        if (nowShowing.source === data) {
          done();
          return;
        }
        nowShowing.waiters.push(done);
        if (nowShowing.waiters.length === 1) buildNowShowingIndex(data);
      },
      function () {
        done();
      }
    );
  }

  function buildNowShowingIndex(data) {
    var todayStr = getVilniusTodayStr();
    var nowMs = Date.now();
    var movies = (data.movies || []).filter(function (movie) {
      return hasBookableSlot(movie, todayStr, nowMs);
    });
    var byTmdbId = {};
    var pending = movies.length;

    function finish() {
      nowShowing.source = data;
      nowShowing.byTmdbId = byTmdbId;
      var waiters = nowShowing.waiters;
      nowShowing.waiters = [];
      refreshCardBadges();
      for (var i = 0; i < waiters.length; i++) waiters[i]();
    }

    if (!pending) {
      finish();
      return;
    }
    // Cached matches resolve synchronously, so after the first run this finishes at once.
    movies.forEach(function (movie) {
      resolveMovieTmdb(movie, function (match) {
        if (match && match.id) (byTmdbId[match.id] = byTmdbId[match.id] || []).push(movie);
        if (--pending === 0) finish();
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Sessions and booking, shared by the showtimes modal and the full card.

  function createSessionButton(slot, onEnter) {
    var info = [];
    if (slot.format) info.push(slot.format);
    if (slot.language) info.push(slot.language);
    var btn = $(
      '<div class="vc-session selector">' +
        '<div class="vc-session__time"></div>' +
        '<div class="vc-session__info"></div>' +
      '</div>'
    );
    btn.find('.vc-session__time').text(formatSlotTime(slot));
    btn.find('.vc-session__info').text(info.join(' · ') || ' ');
    btn.on('hover:enter', function () {
      onEnter(slot, btn);
    });
    return btn;
  }

  // Opens the booking page, or a QR code where the device has no browser (TV / set-top box).
  // `onBack` runs after the QR modal closes, to give focus back to the caller.
  function openBooking(slot, onBack) {
    var url = slot.booking_url || slot.movie_url;
    if (!url) {
      Lampa.Noty.show('Ссылка на покупку билета недоступна');
      return;
    }
    if (openExternalLink(url)) return;

    var qr = $(
      '<div class="vc-qr">' +
        '<div class="vc-qr__code"></div>' +
        '<div class="vc-qr__text">Отсканируйте QR-код телефоном, чтобы купить билет</div>' +
        '<div class="vc-qr__url"></div>' +
      '</div>'
    );
    qr.find('.vc-qr__url').text(url);
    if (Lampa.Utils && Lampa.Utils.qrcode) {
      Lampa.Utils.qrcode(url, qr.find('.vc-qr__code'), function () {
        qr.find('.vc-qr__code').remove();
      });
    } else {
      qr.find('.vc-qr__code').remove();
    }
    Lampa.Modal.open({
      title: slot.cinema + ' · ' + formatSlotTime(slot),
      size: 'small',
      html: qr,
      onBack: function () {
        Lampa.Modal.close();
        onBack();
      }
    });
  }

  // Scrolls a horizontal row so that `node` sits in its middle.
  function centerInRow(row, node) {
    if (!row || !node) return;
    var left = Math.max(
      0,
      row.scrollLeft +
        node.getBoundingClientRect().left -
        row.getBoundingClientRect().left -
        (row.clientWidth - node.offsetWidth) / 2
    );
    if (row.scrollTo) {
      try {
        row.scrollTo({ left: left, behavior: 'smooth' });
        return;
      } catch (e) {}
    }
    row.scrollLeft = left;
  }

  function createDateCard(dStr, todayStr, tomorrowStr) {
    var info = formatDateInfo(dStr, todayStr, tomorrowStr);
    var card = $(
      '<div class="vc-date-card selector">' +
        '<div class="vc-date-card__top"></div>' +
        '<div class="vc-date-card__main"></div>' +
      '</div>'
    );
    card.find('.vc-date-card__top').text(info.top);
    card.find('.vc-date-card__main').text(info.dayMonth);
    return card;
  }

  // ---------------------------------------------------------------------------
  // "В кино" badge on Lampa's poster cards.

  var BADGE_CLASS = 'vc-badge';

  function createBadge() {
    var badge = document.createElement('div');
    badge.className = 'card__type ' + BADGE_CLASS;
    badge.textContent = 'В кино';
    return badge;
  }

  // Idempotent: adds or removes the badge to match the index. Lampa keeps card data on the node.
  function updateCardBadge(node) {
    var view = node.querySelector('.card__view');
    if (!view) return;
    var badge = view.querySelector('.' + BADGE_CLASS);
    var showing = isNowShowing(getCardTmdbMovieId(node.card_data));
    if (showing && !badge && !view.querySelector('.card__type')) view.appendChild(createBadge());
    else if (!showing && badge) view.removeChild(badge);
  }

  function refreshCardBadges() {
    var cards = document.querySelectorAll('.card');
    for (var i = 0; i < cards.length; i++) updateCardBadge(cards[i]);
  }

  // Cards are created all over Lampa (main, catalogues, search, the full card), so watch the DOM
  // instead of hooking each screen.
  function observeCardBadges() {
    if (!window.MutationObserver) return;
    new MutationObserver(function (mutations) {
      if (!nowShowing.source) return;
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node.nodeType !== 1) continue;
          if (node.classList.contains('card')) {
            updateCardBadge(node);
          } else if (node.firstElementChild) {
            var cards = node.querySelectorAll('.card');
            for (var k = 0; k < cards.length; k++) updateCardBadge(cards[k]);
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  // ---------------------------------------------------------------------------
  // "Сейчас в кино" section on the full movie card, between the details and the cast.

  // Right below the description ("Подробно"); without one, above the cast and the card lines.
  function findSectionRow(rows) {
    for (var i = 0; i < rows.length; i++) {
      var name = Array.isArray(rows[i]) ? rows[i][0] : rows[i];
      if (name === 'description') return i + 1;
      if (name === 'persons' || name === 'cards') return i;
    }
    return rows.length;
  }

  // A row of Lampa's full card: an Emit with create/toggle/render/destroy, like its own rows.
  function createNowShowingSection(slots) {
    var item = new Lampa.Emit();
    var html = $(
      '<div class="items-line vc-now">' +
        '<div class="items-line__head"><div class="items-line__title">Сейчас в кино</div></div>' +
        '<div class="items-line__body">' +
          '<div class="vc-now__dates"></div>' +
          '<div class="vc-now__sessions"></div>' +
        '</div>' +
      '</div>'
    );
    var datesBox = html.find('.vc-now__dates');
    var sessionsBox = html.find('.vc-now__sessions');
    var todayStr = getVilniusTodayStr();
    var tomorrowStr = addDaysStr(todayStr, 1);
    var dates = uniqueValues(slots, function (slot) {
      return slot.date;
    });
    var activeDate = dates[0];
    var last = null;

    function remember(el) {
      el.on('hover:focus hover:hover hover:touch', function () {
        last = el[0];
      });
      return el;
    }

    function onSession(slot, btn) {
      openBooking(slot, function () {
        last = btn[0];
        item.toggle();
      });
    }

    function renderSessions() {
      sessionsBox.empty();
      var rows = {};
      for (var i = 0; i < slots.length; i++) {
        var slot = slots[i];
        if (slot.date !== activeDate) continue;
        // Cinemas come in order of their first session that day.
        if (!rows[slot.cinema]) {
          rows[slot.cinema] = $(
            '<div class="vc-now__cinema">' +
              '<div class="vc-now__cinema-name"></div>' +
              '<div class="vc-modal__times"></div>' +
            '</div>'
          );
          rows[slot.cinema].find('.vc-now__cinema-name').text(slot.cinema);
          sessionsBox.append(rows[slot.cinema]);
        }
        rows[slot.cinema].find('.vc-modal__times').append(remember(createSessionButton(slot, onSession)));
      }
    }

    dates.forEach(function (dStr) {
      var card = remember(createDateCard(dStr, todayStr, tomorrowStr));
      card.toggleClass('is-active', dStr === activeDate);
      card.on('hover:focus', function () {
        centerInRow(datesBox[0], card[0]);
      });
      card.on('hover:enter', function () {
        if (dStr === activeDate) return;
        activeDate = dStr;
        datesBox.children().removeClass('is-active');
        card.addClass('is-active');
        renderSessions();
        item.toggle();
      });
      datesBox.append(card);
    });
    renderSessions();

    // Lampa's navigator skips targets that are only diagonally below or above (the sessions to the
    // right of the date chips, a shorter row of sessions), so step between lines here instead:
    // the nearest line first, then the closest element in it. Sessions belong to the active date,
    // so going up into the dates lands on it.
    function moveVertically(down) {
      if (!last) return false;
      var from = last.getBoundingClientRect();
      var fromX = from.left + from.width / 2;
      var best = null;
      var bestGap = 0;
      var bestDx = 0;
      html.find('.selector').each(function () {
        var rect = this.getBoundingClientRect();
        var gap = down ? rect.top - from.bottom : from.top - rect.bottom;
        if (gap < -1) return;
        var dx = Math.abs(rect.left + rect.width / 2 - fromX);
        if (!best || gap < bestGap - 1 || (Math.abs(gap - bestGap) <= 1 && dx < bestDx)) {
          best = this;
          bestGap = gap;
          bestDx = dx;
        }
      });
      if (best && $.contains(datesBox[0], best) && !$.contains(datesBox[0], last)) {
        best = datesBox.find('.is-active')[0];
      }
      if (best) Lampa.Controller.collectionFocus(best, html);
      return Boolean(best);
    }

    item.create = function () {};
    item.render = function (js) {
      return js ? html[0] : html;
    };
    item.toggle = function () {
      Lampa.Controller.add('vc_now_showing', {
        link: item,
        toggle: function () {
          Lampa.Controller.collectionSet(html);
          Lampa.Controller.collectionFocus(last || datesBox.find('.is-active')[0], html);
          item.emit('toggle');
        },
        update: function () {},
        right: function () {
          Navigator.move('right');
        },
        left: function () {
          if (Navigator.canmove('left')) Navigator.move('left');
          else item.emit('left');
        },
        down: function () {
          if (!moveVertically(true)) item.emit('down');
        },
        up: function () {
          if (!moveVertically(false)) item.emit('up');
        },
        back: function () {
          item.emit('back');
        }
      });
      Lampa.Controller.toggle('vc_now_showing');
    };
    item.destroy = function () {
      html.remove();
      item.emit('destroy');
    };
    return item;
  }

  // Lampa builds the full card lazily, row by row (`link.rows` -> `link.items`), and has no API for
  // extra rows. So once the rows above the section exist, splice it into both lists (they must stay
  // aligned for the lazy builder) and into the DOM, the way Lampa inserts its own lines.
  function placeNowShowing(ctx) {
    if (!ctx.slots || !ctx.slots.length || ctx.destroyed) return;

    if (!ctx.posterBadge) {
      var poster = ctx.body.find('.full-start-new__poster');
      if (poster.length) {
        ctx.posterBadge = true;
        if (!poster.find('.card__type').length) poster.append(createBadge());
      }
    }

    if (ctx.section) return;
    var link = ctx.link;
    var rows = link.rows;
    var items = link.items;
    var target = findSectionRow(rows);
    var prev = items[target - 1];
    var prevNode = prev && prev.render(true);
    if (target > items.length || !prevNode || !prevNode.parentNode) return;

    var section = createNowShowingSection(ctx.slots);
    // Main's 'append' wires up/down/back/toggle and pushes to `items`; it appends to `fragment`.
    var fragment = link.fragment;
    link.fragment = document.createDocumentFragment();
    link.emit('append', section);
    link.fragment = fragment;
    items.splice(items.indexOf(section), 1);
    items.splice(target, 0, section);
    rows.splice(target, 0, ['vc_now_showing', null]);
    prevNode.parentNode.insertBefore(section.render(true), prevNode.nextSibling);
    if (target <= link.active) link.active++;
    ctx.section = section;
  }

  function followFullCard() {
    Lampa.Listener.follow('full', function (e) {
      var link = e.link;
      if (!link || !link.rows || !link.items || !link.use) return;

      if (e.type === 'start') {
        var tmdbId = getCardTmdbMovieId(e.data && e.data.movie);
        if (!tmdbId || !Lampa.Emit) return;
        var ctx = (link.vcNowShowing = { link: link, body: e.body, slots: null });
        link.use({
          onDestroy: function () {
            ctx.destroyed = true;
          }
        });
        whenNowShowingReady(function () {
          ctx.slots = bookableSlotsOf(nowShowing.byTmdbId[tmdbId] || []);
          placeNowShowing(ctx);
        });
      } else if (link.vcNowShowing && (e.type === 'build' || e.type === 'complite')) {
        placeNowShowing(link.vcNowShowing);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Filter chips, shared word for word by CinemaScrapper, Kinopoisk watchlist, Kinopoisk releases
  // and Release quality, so every filter bar looks and behaves the same. The first plugin to load
  // injects the sheet; bump the version in the id whenever a rule changes.
  //
  //   chipSelectHtml(attrs, 'Период')  -> "Период: <value> ▾", fill .fchip__val
  //   chipToggleHtml(attrs, 'Только зарубежные') -> "☐ Только зарубежные"
  //   .fchip--active marks a non-default value or an enabled toggle.

  var CHIPS_STYLE_ID = 'lampa-filter-chips-v1';

  var CHIP_ARROW_SVG =
    '<svg viewBox="0 0 12 8" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1.6 1.5C1.15 1.5 0.9 2.02 1.2 2.36L5.6 7.16C5.81 7.39 6.19 7.39 6.4 7.16L10.8 2.36C11.1 2.02 10.85 1.5 10.4 1.5H1.6Z" fill="currentColor"/></svg>';

  var CHIP_CHECK_SVG =
    '<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3 8.5L6.5 12L13.5 4.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function injectChipStyles() {
    if (document.getElementById(CHIPS_STYLE_ID)) return;
    var FLEX_CENTER =
      'display:-webkit-inline-box;display:-webkit-inline-flex;display:inline-flex;' +
      '-webkit-box-align:center;-webkit-align-items:center;align-items:center;';
    var NO_SHRINK = '-webkit-flex-shrink:0;flex-shrink:0;';
    var css = [
      '.fchips{display:-webkit-box;display:-webkit-flex;display:flex;-webkit-flex-wrap:wrap;flex-wrap:wrap;-webkit-box-align:center;-webkit-align-items:center;align-items:center;}',
      // Margins rather than flex gap: old TV engines do not support gap in flexbox.
      '.fchip{' + FLEX_CENTER + 'max-width:100%;-webkit-box-sizing:border-box;box-sizing:border-box;margin:0 0.65em 0.6em 0;padding:0.52em 1em;border-radius:2em;border:1px solid rgba(255,255,255,0.1);background:rgba(255,255,255,0.1);color:#fff;font-size:1.04em;line-height:1.2;cursor:pointer;-webkit-user-select:none;user-select:none;-webkit-transition:background-color .15s,color .15s,-webkit-transform .15s;transition:background-color .15s,color .15s,transform .15s;}',
      '.fchip--active{background:rgba(255,219,77,0.18);border-color:rgba(255,219,77,0.55);color:#ffdb4d;}',
      '.fchip--reset{background:rgba(255,90,90,0.18);border-color:rgba(255,90,90,0.4);color:#ff9a9a;}',
      // Declared after the states above with the same specificity, so focus wins without !important.
      '.fchip.focus{background:#fff;border-color:#fff;color:#111;-webkit-transform:scale(1.04);transform:scale(1.04);}',
      '.fchip__label{' + NO_SHRINK + 'margin-right:0.38em;white-space:nowrap;opacity:0.72;}',
      '.fchip--active .fchip__label,.fchip.focus .fchip__label{opacity:0.9;}',
      '.fchip__val{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.fchip__icon{' + NO_SHRINK + 'display:block;width:0.95em;height:0.95em;margin-right:0.45em;opacity:0.8;}',
      '.fchip__arrow{' + NO_SHRINK + 'display:block;width:0.72em;height:0.48em;margin-left:0.5em;opacity:0.72;}',
      '.fchip__arrow svg,.fchip__check svg{display:block;width:100%;height:100%;}',
      '.fchip__check{' + FLEX_CENTER + NO_SHRINK + '-webkit-box-pack:center;-webkit-justify-content:center;justify-content:center;width:1.1em;height:1.1em;margin-right:0.48em;padding:0.05em;-webkit-box-sizing:border-box;box-sizing:border-box;border-radius:0.28em;border:0.13em solid rgba(255,255,255,0.6);}',
      '.fchip__check svg{opacity:0;}',
      '.fchip--active .fchip__check{background:#ffdb4d;border-color:#ffdb4d;color:#111;}',
      '.fchip--active .fchip__check svg{opacity:1;}',
      '.fchip.focus .fchip__check{border-color:#111;}',
      '.fchip--active.focus .fchip__check{background:#111;color:#fff;}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = CHIPS_STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  // `attrs` is the raw attribute string for the chip (e.g. 'data-flt="genre"'); `label` is plain text.
  function chipSelectHtml(attrs, label) {
    return (
      '<div class="fchip selector" ' + attrs + '>' +
        '<span class="fchip__label">' + label + ':</span>' +
        '<span class="fchip__val"></span>' +
        '<span class="fchip__arrow">' + CHIP_ARROW_SVG + '</span>' +
      '</div>'
    );
  }

  function chipToggleHtml(attrs, title) {
    return (
      '<div class="fchip selector" ' + attrs + '>' +
        '<span class="fchip__check">' + CHIP_CHECK_SVG + '</span>' +
        '<span class="fchip__val">' + title + '</span>' +
      '</div>'
    );
  }

  function injectStyles() {
    if (document.getElementById('vilnius-cinema-lampa-styles')) return;
    var css = [
      '.vc-wrap { padding: 0.5em 1.5em 3em 1.5em; }',
      '.vc-filters { margin-bottom: 0.5em; }',

      '.vc-dates-row { display: -webkit-box; display: -webkit-flex; display: flex; overflow-x: auto; overflow-y: hidden; padding: 0.25em 0.15em 0.65em 0.15em; margin-bottom: 1.1em; scrollbar-width: none; -ms-overflow-style: none; }',
      '.vc-dates-row::-webkit-scrollbar { display: none; }',
      '.vc-date-card { -webkit-flex-shrink: 0; flex-shrink: 0; min-width: 6.8em; padding: 0.65em 0.95em; margin-right: 0.65em; border-radius: 0.65em; background: rgba(255,255,255,0.06); border: 0.13em solid rgba(255,255,255,0.1); text-align: center; cursor: pointer; -webkit-transition: background 0.15s, border-color 0.15s, -webkit-transform 0.15s; transition: background 0.15s, border-color 0.15s, transform 0.15s; }',
      '.vc-date-card__top { font-size: 0.85em; font-weight: 600; color: rgba(255,255,255,0.62); text-transform: uppercase; letter-spacing: 0.03em; }',
      '.vc-date-card__main { font-size: 1.18em; font-weight: 700; color: #fff; margin-top: 0.18em; white-space: nowrap; }',
      '.vc-date-card.is-active { background: rgba(255,255,255,0.18); border-color: rgba(255,255,255,0.65); }',
      '.vc-date-card.is-active .vc-date-card__top { color: #fff; }',
      '.vc-date-card.focus { background: #fff; border-color: #fff; -webkit-transform: scale(1.05); transform: scale(1.05); }',
      '.vc-date-card.focus .vc-date-card__top { color: rgba(0,0,0,0.65); }',
      '.vc-date-card.focus .vc-date-card__main { color: #000; }',

      '.vc-movies-list { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-flex-wrap: wrap; flex-wrap: wrap; -webkit-box-align: stretch; -webkit-align-items: stretch; align-items: stretch; }',
      '.vc-card { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-align: stretch; -webkit-align-items: stretch; align-items: stretch; width: 100%; background: rgba(255,255,255,0.05); border: 0.14em solid rgba(255,255,255,0.08); border-radius: 0.85em; padding: 0; overflow: hidden; margin-bottom: 0.95em; cursor: pointer; -webkit-transition: background 0.16s, border-color 0.16s, -webkit-transform 0.16s; transition: background 0.16s, border-color 0.16s, transform 0.16s; box-sizing: border-box; }',
      '.vc-movies-list.is-grid .vc-card { width: calc(50% - 0.55em); margin-right: 1.1em; margin-bottom: 1.1em; }',
      '.vc-movies-list.is-grid .vc-card:nth-child(2n) { margin-right: 0; }',
      '.vc-card.focus { background: rgba(255,255,255,0.13); border-color: #fff; -webkit-transform: scale(1.01); transform: scale(1.01); box-shadow: 0 0.6em 1.8em rgba(0,0,0,0.45); }',
      '.vc-card__poster-box { width: 10.4em; min-width: 10.4em; min-height: 15.6em; overflow: hidden; background: rgba(255,255,255,0.08); position: relative; -webkit-flex-shrink: 0; flex-shrink: 0; -webkit-align-self: stretch; align-self: stretch; }',
      '.vc-card__poster { position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; display: block; }',
      '.vc-card__poster-fallback { position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-align: center; -webkit-align-items: center; align-items: center; -webkit-box-pack: center; -webkit-justify-content: center; justify-content: center; color: rgba(255,255,255,0.35); font-size: 0.85em; padding: 0.5em; text-align: center; box-sizing: border-box; }',
      '.vc-card__details { -webkit-box-flex: 1; -webkit-flex: 1; flex: 1; min-width: 0; padding: 1.1em 1.3em; display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-orient: vertical; -webkit-box-direction: normal; -webkit-flex-direction: column; flex-direction: column; -webkit-box-pack: center; -webkit-justify-content: center; justify-content: center; }',
      '.vc-card__title-ru { font-size: 1.45em; font-weight: 700; color: #fff; line-height: 1.22; margin-bottom: 0.22em; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }',
      '.vc-card__title-orig { font-size: 1.02em; color: rgba(255,255,255,0.58); line-height: 1.25; margin-bottom: 0.55em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.vc-card__meta { font-size: 1.02em; font-weight: 600; color: rgba(255,255,255,0.86); line-height: 1.35; margin-bottom: 0.75em; }',
      '.vc-card__times { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-flex-wrap: wrap; flex-wrap: wrap; margin: -0.22em; }',
      '.vc-time-tag { display: inline-block; margin: 0.22em; padding: 0.34em 0.68em; border-radius: 0.45em; background: rgba(255,255,255,0.11); border: 0.08em solid rgba(255,255,255,0.2); color: #fff; font-size: 0.98em; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: 0.02em; }',
      '.vc-card.focus .vc-time-tag { background: rgba(255,255,255,0.2); border-color: rgba(255,255,255,0.42); }',
      '.vc-empty { width: 100%; padding: 3em 1em; text-align: center; color: rgba(255,255,255,0.6); font-size: 1.2em; }',

      // No modal title, so drop the scroll's top inset: the poster gets the same gap from the top as from the left.
      '.vc-showtimes-modal .scroll__content { padding-top: 0; }',
      // The scroll clips its overflow and has no side inset, so a focused (scaled-up) session at the
      // row's edge got its corners cut. Move 0.5em of the modal's side padding inside the scroll:
      // the layout stays where it was, but focused items now have room to grow.
      '.vc-showtimes-modal .modal__content { padding-left: 1em; padding-right: 1em; }',
      '.vc-showtimes-modal .scroll__content { padding-left: 0.5em; padding-right: 0.5em; }',
      '.vc-modal__head.vc-card { cursor: default; margin: 0 0 1.5em 0; background: none; border: 0; border-radius: 0; overflow: visible; }',
      '.vc-modal__head .vc-card__poster-box { width: 9em; min-width: 9em; min-height: 13.5em; border-radius: 0.7em; }',
      '.vc-modal__head .vc-card__details { padding: 0.4em 0 0.4em 1.5em; }',
      '.vc-modal__head .vc-card__title-ru { font-size: 2.1em; line-height: 1.15; margin-bottom: 0.3em; }',
      '.vc-modal__head .vc-card__title-orig { font-size: 1.15em; margin-bottom: 0.7em; }',
      '.vc-modal__head .vc-card__meta { font-size: 1.05em; margin-bottom: 0; }',
      '.vc-modal .navigation-tabs { -webkit-flex-wrap: wrap; flex-wrap: wrap; margin-bottom: 1.5em; }',
      '.vc-modal .navigation-tabs__button { white-space: nowrap; }',
      '.vc-modal__day + .vc-modal__day { margin-top: 1.4em; }',
      '.vc-modal__day-title { font-size: 1.1em; font-weight: 600; color: rgba(255,255,255,0.62); margin-bottom: 0.6em; }',
      '.vc-modal__day-title b { color: #fff; font-weight: 700; }',
      '.vc-modal__times { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-flex-wrap: wrap; flex-wrap: wrap; margin: -0.3em; }',
      '.vc-session { margin: 0.3em; min-width: 5.6em; padding: 0.55em 0.9em; border-radius: 0.55em; background: rgba(255,255,255,0.1); border: 0.1em solid rgba(255,255,255,0.18); text-align: center; cursor: pointer; box-sizing: border-box; -webkit-transition: background 0.15s, -webkit-transform 0.15s; transition: background 0.15s, transform 0.15s; }',
      '.vc-session__time { font-size: 1.3em; font-weight: 700; color: #fff; font-variant-numeric: tabular-nums; }',
      '.vc-session__info { font-size: 0.82em; color: rgba(255,255,255,0.6); margin-top: 0.2em; white-space: nowrap; }',
      '.vc-session.focus { background: #fff; border-color: #fff; -webkit-transform: scale(1.06); transform: scale(1.06); }',
      '.vc-session.focus .vc-session__time { color: #000; }',
      '.vc-session.focus .vc-session__info { color: rgba(0,0,0,0.6); }',
      '.vc-modal__empty { padding: 1.5em 0; color: rgba(255,255,255,0.6); font-size: 1.1em; }',

      // Sits where Lampa puts its own TV badge, in a colour of its own.
      '.card__type.vc-badge { background: #ff6a3d; color: #fff; }',

      '.vc-now .items-line__body { padding: 0 1.5em; }',
      // One scrolling row, like the page's date strip; it runs into the line's side padding so
      // chips scroll out at the screen edge instead of being cut at the text column.
      '.vc-now__dates { display: -webkit-box; display: -webkit-flex; display: flex; overflow-x: auto; overflow-y: hidden; margin: 0 -1.5em 0.5em; padding: 0.25em 1.5em 0.5em; scrollbar-width: none; -ms-overflow-style: none; }',
      '.vc-now__dates::-webkit-scrollbar { display: none; }',
      '.vc-now .vc-date-card { min-width: 5.6em; padding: 0.5em 0.8em; margin: 0 0.6em 0 0; }',
      '.vc-now .vc-date-card:last-child { margin-right: 1.5em; }',
      '.vc-now .vc-date-card__main { font-size: 1.05em; }',
      '.vc-now__cinema { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-align: center; -webkit-align-items: center; align-items: center; padding: 0.45em 0; }',
      '.vc-now__cinema + .vc-now__cinema { border-top: 0.07em solid rgba(255,255,255,0.08); }',
      '.vc-now__cinema-name { -webkit-flex-shrink: 0; flex-shrink: 0; width: 13em; padding-right: 1em; font-size: 1.05em; color: rgba(255,255,255,0.8); box-sizing: border-box; }',
      '.vc-now .vc-modal__times { -webkit-box-flex: 1; -webkit-flex: 1; flex: 1; min-width: 0; }',
      '.vc-now .vc-session { min-width: 4.8em; padding: 0.4em 0.7em; }',
      '.vc-now .vc-session__time { font-size: 1.15em; }',

      '.vc-qr { text-align: center; padding-bottom: 1em; }',
      '.vc-qr__code { display: inline-block; width: 15em; height: 15em; background: #fff; border-radius: 0.6em; overflow: hidden; }',
      '.vc-qr__code svg { width: 100%; height: 100%; display: block; }',
      '.vc-qr__text { margin-top: 1em; font-size: 1.1em; color: rgba(255,255,255,0.75); }',
      '.vc-qr__url { margin-top: 0.5em; font-size: 0.9em; color: rgba(255,255,255,0.45); word-break: break-all; }',

      '@media (max-width: 600px) {',
      '  .vc-wrap { padding: 0.5em 0.8em 2.5em 0.8em; }',
      '  .vc-card__poster-box { width: 7.6em; min-width: 7.6em; min-height: 11.4em; }',
      '  .vc-card__details { padding: 0.8em 0.9em; }',
      '  .vc-card__title-ru { font-size: 1.2em; }',
      '  .vc-now__cinema { display: block; }',
      '  .vc-now__cinema-name { width: auto; margin-bottom: 0.5em; }',
      '}'
    ].join('\n');

    var styleEl = document.createElement('style');
    styleEl.id = 'vilnius-cinema-lampa-styles';
    styleEl.appendChild(document.createTextNode(css));
    document.head.appendChild(styleEl);
  }

  function VilniusCinemaComponent() {
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var html = $('<div></div>');
    var wrap = $('<div class="vc-wrap"></div>');
    var filtersBox = $('<div class="fchips vc-filters"></div>');
    var datesRow = $('<div class="vc-dates-row"></div>');
    var moviesBox = $('<div class="vc-movies-list"></div>');

    var payload = null;
    var allDates = [];
    var allCinemas = [];
    var allLanguages = [];

    var state = {
      cinema: '',
      lang: '',
      date: ''
    };

    var zone = 'dates'; // 'filters' | 'dates' | 'movies'
    var filterEls = [];
    var dateEls = [];
    var movieEls = [];
    var filterIdx = 0;
    var dateIdx = 0;
    var movieIdx = 0;
    var destroyed = false;
    var gridCols = 1;
    var enrichmentToken = 0;
    var lastLongPressAt = 0;

    var resizeTimer = 0;

    // Debounced: Lampa rescales its root font size on resize, so measure after it settles.
    function onWindowResize() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (destroyed) return;
        var before = gridCols;
        updateGridLayout();
        var enabled = Lampa.Controller.enabled && Lampa.Controller.enabled();
        if (before !== gridCols && zone === 'movies' && enabled && enabled.name === 'content') {
          applyFocus();
        }
      }, 200);
    }

    function getCurrentFocusEl() {
      if (zone === 'filters' && filterEls[filterIdx]) return filterEls[filterIdx];
      if (zone === 'dates' && dateEls[dateIdx]) return dateEls[dateIdx];
      if (zone === 'movies' && movieEls[movieIdx]) return movieEls[movieIdx];
      if (dateEls[dateIdx]) {
        zone = 'dates';
        return dateEls[dateIdx];
      }
      if (filterEls[0]) {
        zone = 'filters';
        filterIdx = 0;
        return filterEls[0];
      }
      return null;
    }

    function applyFocus() {
      var target = getCurrentFocusEl();
      if (!target) return;
      Lampa.Controller.collectionSet(scroll.render());
      Lampa.Controller.collectionFocus(target[0], scroll.render());

      if (zone === 'dates') centerInRow(datesRow[0], target[0]);
      // Filters and dates sit above the list: keep the page scrolled to its top for both.
      scroll.update(zone === 'movies' ? target : filtersBox, false);
    }

    function formatLanguageOptionLabel(code) {
      if (code === 'UNKNOWN') return 'Не указан [—]';
      var ru = LANG_NAMES_RU[code] || code;
      return ru + ' [' + code + ']';
    }

    function buildMetaLine(movie, matchingSlots, tmdbInfo) {
      var parts = [];
      var year = movie.year || (tmdbInfo && tmdbInfo.year) || null;
      if (year) parts.push(String(year));

      var countries = formatCountries(tmdbInfo);
      if (countries) parts.push(countries);

      var duration = movie.duration_minutes || (tmdbInfo && tmdbInfo.runtime) || 0;
      if (duration) {
        parts.push(duration + ' мин');
      }

      var langs = uniqueValues(matchingSlots, function (slot) {
        return slot.language;
      });
      if (!langs.length && Array.isArray(movie.languages)) {
        langs = uniqueValues(movie.languages, function (code) {
          return code;
        });
      }

      parts.push('[' + (langs.length ? langs.join(', ') : '—') + ']');
      return parts.join(' · ');
    }

    // The scraped poster wins; TMDB's is the first fallback, a text placeholder the last.
    function renderPoster(posterBox, movie, tmdbInfo) {
      var tmdbUrl = tmdbInfo && tmdbInfo.poster_path && Lampa.TMDB ? tmdbPosterUrl(tmdbInfo.poster_path) : '';

      function showFallback() {
        posterBox
          .empty()
          .append($('<div class="vc-card__poster-fallback"></div>').text(movie.title || 'В кино'));
      }

      var url = movie.poster_url || tmdbUrl;
      if (!url) {
        showFallback();
        return;
      }

      var img = $('<img class="vc-card__poster" alt="" />');
      img.on('error', function () {
        var src = img.attr('src') || '';
        if (tmdbUrl && src.indexOf('tmdb.org') === -1) {
          img.attr('src', tmdbUrl);
        } else {
          showFallback();
        }
      });
      img.attr('src', url);
      posterBox.empty().append(img);
    }

    // Builds the movie card markup shared by the list and the showtimes modal.
    // `slots` drive the language list in the meta line; `timeSlots` (optional) render time tags.
    function createMovieCard(movie, slots, tmdbInfo, options) {
      options = options || {};
      var card = $(
        '<div class="vc-card">' +
          '<div class="vc-card__poster-box"></div>' +
          '<div class="vc-card__details">' +
            '<div class="vc-card__title-ru"></div>' +
            '<div class="vc-card__title-orig"></div>' +
            '<div class="vc-card__meta"></div>' +
            '<div class="vc-card__times"></div>' +
          '</div>' +
        '</div>'
      );
      if (options.className) card.addClass(options.className);

      var posterBox = card.find('.vc-card__poster-box');
      var titleRuEl = card.find('.vc-card__title-ru');
      var titleOrigEl = card.find('.vc-card__title-orig');
      var metaEl = card.find('.vc-card__meta');
      var timesEl = card.find('.vc-card__times');

      function apply(info) {
        var ruTitle = (info && info.title_ru) || movie.title || movie.original_title || '';
        var origTitle =
          (info && info.original_title) || movie.original_title || movie.title || '';
        titleRuEl.text(ruTitle);
        titleOrigEl.text(origTitle).toggle(Boolean(origTitle) && origTitle !== ruTitle);
        metaEl.text(buildMetaLine(movie, slots, info));
      }

      apply(tmdbInfo);
      renderPoster(posterBox, movie, tmdbInfo);

      if (options.timeSlots && options.timeSlots.length) {
        // One tag per hh:mm, in chronological order.
        var times = uniqueValues(options.timeSlots, formatSlotTime);
        for (var s = 0; s < times.length; s++) {
          timesEl.append($('<span class="vc-time-tag"></span>').text(times[s]));
        }
      } else {
        timesEl.remove();
      }

      return {
        card: card,
        update: function (info) {
          apply(info);
          if (!movie.poster_url && info && info.poster_path) renderPoster(posterBox, movie, info);
        }
      };
    }

    function updateGridLayout() {
      var node = moviesBox[0];
      if (!node) return;
      var width = node.clientWidth;
      var fontSize = parseFloat(window.getComputedStyle(node).fontSize) || 16;
      // Two cards per row once each card gets at least ~33em (poster + readable details).
      var cols = width && width / fontSize >= GRID_TWO_COLUMNS_MIN_EM ? 2 : 1;
      if (cols !== gridCols) {
        gridCols = cols;
        moviesBox.toggleClass('is-grid', cols > 1);
      }
    }

    function matchesFilterSlot(slot) {
      if (state.date && slot.date !== state.date) return false;
      if (state.cinema && slot.cinema !== state.cinema) return false;
      if (state.lang) {
        var code = slot.language || 'UNKNOWN';
        if (code !== state.lang) return false;
      }
      return true;
    }

    // The filter buttons, in on-screen order (their index is `filterIdx`).
    var FILTERS = [
      {
        key: 'cinema',
        label: 'Кинотеатр',
        allTitle: 'Все кинотеатры',
        options: function () {
          return allCinemas;
        },
        format: function (cinema) {
          return cinema;
        }
      },
      {
        key: 'lang',
        label: 'Язык озвучки',
        allTitle: 'Все языки',
        options: function () {
          return allLanguages;
        },
        format: formatLanguageOptionLabel
      }
    ];

    function openFilterSelector(idx) {
      var filter = FILTERS[idx];
      var current = state[filter.key];
      var values = [''].concat(filter.options());
      var items = [];
      for (var i = 0; i < values.length; i++) {
        items.push({
          title: values[i] ? filter.format(values[i]) : filter.allTitle,
          value: values[i],
          selected: current === values[i]
        });
      }

      function backToFilter() {
        zone = 'filters';
        filterIdx = idx;
        Lampa.Controller.toggle('content');
      }

      Lampa.Select.show({
        title: filter.label,
        items: items,
        onSelect: function (selected) {
          state[filter.key] = selected.value;
          updateFilterButtonsText();
          renderMoviesList();
          backToFilter();
        },
        onBack: backToFilter
      });
    }

    function renderFilters() {
      filtersBox.empty();
      filterEls = [];

      for (var i = 0; i < FILTERS.length; i++) {
        (function (idx) {
          var btn = $(chipSelectHtml('data-filter="' + FILTERS[idx].key + '"', FILTERS[idx].label));
          btn
            .on('hover:focus hover:hover', function () {
              zone = 'filters';
              filterIdx = idx;
            })
            .on('hover:enter', function () {
              openFilterSelector(idx);
            });
          filterEls.push(btn);
          filtersBox.append(btn);
        })(i);
      }
      updateFilterButtonsText();
    }

    function updateFilterButtonsText() {
      for (var i = 0; i < filterEls.length; i++) {
        var filter = FILTERS[i];
        var value = state[filter.key];
        filterEls[i]
          .toggleClass('fchip--active', Boolean(value))
          .find('.fchip__val')
          .text(value ? filter.format(value) : filter.allTitle);
      }
    }

    function renderDates() {
      datesRow.empty();
      dateEls = [];

      var todayStr = getVilniusTodayStr();
      var tomorrowStr = addDaysStr(todayStr, 1);

      for (var i = 0; i < allDates.length; i++) {
        (function (idx, dStr) {
          var card = createDateCard(dStr, todayStr, tomorrowStr);

          if (dStr === state.date) {
            card.addClass('is-active');
            dateIdx = idx;
          }

          card
            .on('hover:focus hover:hover', function () {
              zone = 'dates';
              dateIdx = idx;
              centerInRow(datesRow[0], card[0]);
            })
            .on('hover:enter', function () {
              if (state.date === dStr) return;
              state.date = dStr;
              for (var k = 0; k < dateEls.length; k++) {
                dateEls[k].toggleClass('is-active', k === idx);
              }
              dateIdx = idx;
              renderMoviesList();
              zone = 'dates';
              applyFocus();
            });

          dateEls.push(card);
          datesRow.append(card);
        })(i, allDates[i]);
      }
    }

    function openStandardLampaCard(movie) {
      var cache = getCache();
      var cacheKey = getMovieCacheKey(movie);

      function pushFull(tmdbMatch) {
        if (tmdbMatch && tmdbMatch.id) {
          Lampa.Activity.push({
            url: '',
            component: 'full',
            id: tmdbMatch.id,
            method: tmdbMatch.media_type === 'tv' ? 'tv' : 'movie',
            card: {
              id: tmdbMatch.id,
              source: 'tmdb',
              title: tmdbMatch.title_ru || movie.title,
              original_title: tmdbMatch.original_title || movie.original_title || movie.title,
              release_date:
                tmdbMatch.release_date || (movie.year ? String(movie.year) + '-01-01' : ''),
              poster_path: tmdbMatch.poster_path || '',
              backdrop_path: tmdbMatch.backdrop_path || ''
            },
            source: 'tmdb'
          });
        } else if (Lampa.Search && typeof Lampa.Search.open === 'function') {
          Lampa.Search.open({
            input: cleanSearchQuery(movie.original_title || movie.title)
          });
        } else if (Lampa.Noty) {
          Lampa.Noty.show('Карточка фильма не найдена в TMDB');
        }
      }

      if (cache[cacheKey] !== undefined) {
        pushFull(cache[cacheKey]);
        return;
      }

      // Back on the loader cancels: stop it now and ignore the late answer.
      var cancelled = false;
      if (Lampa.Loading && Lampa.Loading.start) {
        Lampa.Loading.start(function () {
          cancelled = true;
          Lampa.Loading.stop();
        });
      }

      resolveMovieTmdb(movie, function (match) {
        if (cancelled || destroyed) return;
        if (Lampa.Loading && Lampa.Loading.stop) Lampa.Loading.stop();
        pushFull(match);
      });
    }

    function renderMoviesList() {
      moviesBox.empty();
      movieEls = [];
      movieIdx = 0;
      enrichmentToken++;

      var list = (payload && payload.movies) || [];
      var matchedItems = [];
      var todayStr = getVilniusTodayStr();
      var nowMs = Date.now();

      for (var i = 0; i < list.length; i++) {
        var movie = list[i];
        var showtimes = movie.showtimes || [];
        var slots = [];
        for (var j = 0; j < showtimes.length; j++) {
          var slot = showtimes[j];
          if (matchesFilterSlot(slot) && isSlotUpcoming(slot, todayStr, nowMs)) {
            slots.push(slot);
          }
        }
        if (slots.length > 0) {
          slots.sort(function (a, b) {
            return String(a.time).localeCompare(String(b.time));
          });
          matchedItems.push({ movie: movie, slots: slots });
        }
      }

      // Sort movies by earliest session on the selected date
      matchedItems.sort(function (a, b) {
        var ta = (a.slots[0] && a.slots[0].time) || '99:99';
        var tb = (b.slots[0] && b.slots[0].time) || '99:99';
        if (ta !== tb) return ta.localeCompare(tb);
        return b.slots.length - a.slots.length;
      });

      if (!matchedItems.length) {
        moviesBox.append(
          $('<div class="vc-empty">На выбранную дату и фильтры сеансов не найдено</div>')
        );
        Lampa.Controller.collectionSet(scroll.render());
        return;
      }

      var cache = getCache();
      var toResolveQueue = [];

      for (var m = 0; m < matchedItems.length; m++) {
        (function (cardIndex, item) {
          var movie = item.movie;
          var slots = item.slots;
          var cacheKey = getMovieCacheKey(movie);
          var view = createMovieCard(movie, slots, cache[cacheKey] || null, {
            timeSlots: slots
          });
          var card = view.card.addClass('selector');

          card
            .on('hover:focus hover:hover', function () {
              zone = 'movies';
              movieIdx = cardIndex;
              scroll.update(card, false);
            })
            .on('hover:enter', function () {
              if (Date.now() - lastLongPressAt < 600) return;
              openStandardLampaCard(movie);
            })
            .on('hover:long', function () {
              lastLongPressAt = Date.now();
              zone = 'movies';
              movieIdx = cardIndex;
              openShowtimesModal(movie);
            });

          movieEls.push(card);
          moviesBox.append(card);

          if (!isTmdbEntryComplete(cache[cacheKey])) {
            toResolveQueue.push({ movie: movie, view: view });
          }
        })(m, matchedItems[m]);
      }

      updateGridLayout();
      Lampa.Controller.collectionSet(scroll.render());
      runTmdbEnrichmentQueue(toResolveQueue);
    }

    function runTmdbEnrichmentQueue(queue) {
      var cursor = 0;
      var concurrency = 3;
      var token = enrichmentToken;

      function next() {
        if (destroyed || token !== enrichmentToken || cursor >= queue.length) return;
        var task = queue[cursor++];
        resolveMovieTmdb(task.movie, function (tmdbInfo) {
          if (destroyed || token !== enrichmentToken) return;
          if (tmdbInfo) task.view.update(tmdbInfo);
          next();
        });
      }

      for (var i = 0; i < concurrency && i < queue.length; i++) {
        next();
      }
    }

    // "<b>Сегодня</b>, 11 дек · Пятница" for the nearest days, "<b>Воскресенье</b>, 13 дек" after.
    function formatSessionDayTitle(dStr, todayStr, tomorrowStr) {
      var info = formatDateInfo(dStr, todayStr, tomorrowStr);
      var lead = info.isNear ? info.top : info.weekday;
      return '<b>' + lead + '</b>, ' + info.dayMonth + (info.isNear ? ' · ' + info.weekday : '');
    }

    // Long-press modal: poster + details, cinema tabs, sessions grouped by day.
    function openShowtimesModal(movie) {
      var todayStr = getVilniusTodayStr();
      var tomorrowStr = addDaysStr(todayStr, 1);
      var cacheKey = getMovieCacheKey(movie);

      // Sessions come sorted, so each cinema's list stays in time order.
      var byCinema = {};
      var cinemas = [];
      bookableSlotsOf([movie]).forEach(function (slot) {
        if (!byCinema[slot.cinema]) {
          byCinema[slot.cinema] = [];
          cinemas.push(slot.cinema);
        }
        byCinema[slot.cinema].push(slot);
      });
      cinemas.sort();

      var activeCinema = '';
      if (state.cinema && byCinema[state.cinema]) {
        activeCinema = state.cinema;
      } else {
        // Prefer the cinema with the earliest session on the selected date.
        var bestTime = '';
        for (var k = 0; k < cinemas.length; k++) {
          var list = byCinema[cinemas[k]];
          for (var n = 0; n < list.length; n++) {
            if (list[n].date === state.date && (!bestTime || list[n].time < bestTime)) {
              bestTime = list[n].time;
              activeCinema = cinemas[k];
            }
          }
        }
        if (!activeCinema) activeCinema = cinemas[0] || '';
      }

      var head = null;
      var focusTarget = null;

      var modalParams = {
        title: '',
        size: 'medium',
        html: null,
        select: null,
        onBack: function () {
          Lampa.Modal.listener.remove('toggle', patchModalController);
          Lampa.Modal.listener.remove('fullshow', patchModalScroll);
          Lampa.Modal.close();
          Lampa.Controller.toggle('content');
        }
      };

      // Lampa moves focus geometrically, so "down" from a right-hand tab finds nothing when
      // the sessions below are left-aligned. Jump from the tab bar to the first session.
      function patchModalController(e) {
        if (!e || e.active !== modalParams) return;
        var enabled = Lampa.Controller.enabled();
        if (!enabled || enabled.name !== 'modal' || !enabled.controller) return;
        var ctrl = enabled.controller;
        if (ctrl.vcPatched) return;
        var originalDown = ctrl.down;
        ctrl.vcPatched = true;
        ctrl.down = function () {
          var onTab = Lampa.Modal.render().find('.vc-modal .navigation-tabs__button.focus').length;
          if (onTab && focusTarget) {
            Lampa.Controller.collectionFocus(focusTarget, Lampa.Modal.scroll().render());
          } else if (originalDown) {
            originalDown.apply(ctrl, arguments);
          }
        };
      }

      // Lampa's modal scroll pins every focused element to the top edge, so with many sessions the
      // initial focus (the active tab) scrolled the poster header and the tabs out of view. Scroll as
      // little as possible instead: stay at the top while the element fits on the first screen,
      // otherwise keep its whole day (title included) in view, and only then fall back to the element.
      function patchModalScroll(e) {
        if (!e || e.active !== modalParams) return;
        var modalScroll = Lampa.Modal.scroll();
        if (!modalScroll || modalScroll.vcPatched) return;
        var originalUpdate = modalScroll.update;
        modalScroll.vcPatched = true;
        modalScroll.update = function (elem, tocenter) {
          var target = elem && elem.jquery ? elem[0] : elem;
          var view = modalScroll.render()[0];
          var body = view && view.querySelector('.scroll__body');
          var root = body && body.firstElementChild;
          if (!target || !body || !root || tocenter) return originalUpdate.apply(this, arguments);

          var viewHeight = view.offsetHeight;
          var bodyTop = body.getBoundingClientRect().top;
          var bottom = target.getBoundingClientRect().bottom - bodyTop;
          var anchor = target;
          if (bottom <= viewHeight) {
            anchor = root;
          } else {
            var day = $(target).closest('.vc-modal__day')[0];
            if (day && bottom - (day.getBoundingClientRect().top - bodyTop) <= viewHeight) anchor = day;
          }
          return originalUpdate.call(this, $(anchor), tocenter);
        };
      }

      function renderTabs(tabsBox) {
        for (var t = 0; t < cinemas.length; t++) {
          (function (name, idx) {
            var btn = $('<div class="navigation-tabs__button selector"></div>').text(name);
            if (name === activeCinema) btn.addClass('active');
            btn.on('hover:enter', function () {
              if (activeCinema === name) return;
              activeCinema = name;
              // Modal.update() wipes the old DOM (and its handlers), so build a fresh tree.
              var root = buildModalHtml();
              modalParams.select = root.find('.navigation-tabs__button.active')[0] || focusTarget;
              Lampa.Modal.update(root);
            });
            if (idx > 0) tabsBox.append('<div class="navigation-tabs__split">|</div>');
            tabsBox.append(btn);
          })(cinemas[t], t);
        }
      }

      function renderSessions(sessionsBox) {
        var slots = byCinema[activeCinema] || [];
        if (!slots.length) {
          sessionsBox.append('<div class="vc-modal__empty">Ближайших сеансов нет</div>');
          return;
        }

        var timesBox = null;
        var currentDate = '';

        for (var s = 0; s < slots.length; s++) {
          var slot = slots[s];
          if (slot.date !== currentDate) {
            currentDate = slot.date;
            var dayBox = $('<div class="vc-modal__day"></div>');
            dayBox.append(
              $('<div class="vc-modal__day-title"></div>').html(
                formatSessionDayTitle(slot.date, todayStr, tomorrowStr)
              )
            );
            timesBox = $('<div class="vc-modal__times"></div>');
            dayBox.append(timesBox);
            sessionsBox.append(dayBox);
          }

          var btn = createSessionButton(slot, openModalBooking);
          timesBox.append(btn);

          // "Down" from the tabs lands on the first session in the list.
          if (!focusTarget) focusTarget = btn[0];
        }
      }

      function buildModalHtml() {
        focusTarget = null;
        var info = getCache()[cacheKey] || null;
        head = createMovieCard(movie, movie.showtimes || [], info, { className: 'vc-modal__head' });

        var root = $('<div class="vc-modal"></div>');
        var body = $('<div class="vc-modal__body"></div>');
        root.append(head.card).append(body);
        if (cinemas.length > 1) {
          var tabsBox = $('<div class="navigation-tabs"></div>');
          renderTabs(tabsBox);
          body.append(tabsBox);
        }
        var sessionsBox = $('<div class="vc-modal__sessions"></div>');
        renderSessions(sessionsBox);
        body.append(sessionsBox);
        return root;
      }

      function openModalBooking(slot, btn) {
        openBooking(slot, function () {
          Lampa.Modal.toggle(btn[0]);
        });
      }

      modalParams.html = buildModalHtml();
      // Like Lampa's notifications: start on the active tab so the poster header stays in view.
      modalParams.select =
        modalParams.html.find('.navigation-tabs__button.active')[0] ||
        focusTarget ||
        modalParams.html.find('.selector')[0] ||
        null;

      Lampa.Modal.listener.follow('toggle', patchModalController);
      // 'fullshow' fires once the modal's scroll exists but before the initial focus scrolls it.
      Lampa.Modal.listener.follow('fullshow', patchModalScroll);
      Lampa.Modal.open(modalParams);
      Lampa.Modal.render().addClass('vc-showtimes-modal');

      if (!isTmdbEntryComplete(getCache()[cacheKey])) {
        resolveMovieTmdb(movie, function (info) {
          if (info) head.update(info);
        });
      }
    }

    this.create = function () {
      var self = this;
      this.activity.loader(true);

      loadSchedule(
        function (data) {
          if (destroyed) return;
          self.build(data);
        },
        function () {
          if (destroyed) return;
          var empty = new Lampa.Empty({
            title: 'Не удалось загрузить расписание',
            descr: 'Проверьте подключение к интернету и попробуйте снова'
          });
          html.append(empty.render());
          self.start = empty.start.bind(empty);
          self.activity.loader(false);
          self.activity.toggle();
        }
      );

      return this.render();
    };

    this.build = function (data) {
      payload = data || {};
      var movies = payload.movies || [];

      var dateSet = {};
      var cinemaSet = {};
      var langCounts = {};
      var todayStr = getVilniusTodayStr();
      var nowMs = Date.now();

      // Build filters and the date strip from upcoming sessions only,
      // so finished days (and today once it is over) never show up.
      for (var i = 0; i < movies.length; i++) {
        var showtimes = movies[i].showtimes || [];
        for (var j = 0; j < showtimes.length; j++) {
          var st = showtimes[j];
          if (!isSlotUpcoming(st, todayStr, nowMs)) continue;
          dateSet[st.date] = true;
          if (st.cinema) cinemaSet[st.cinema] = true;
          var lc = st.language || 'UNKNOWN';
          langCounts[lc] = (langCounts[lc] || 0) + 1;
        }
      }

      allDates = Object.keys(dateSet).sort();
      allCinemas = Object.keys(cinemaSet).sort();
      allLanguages = Object.keys(langCounts).sort(function (a, b) {
        return (langCounts[b] || 0) - (langCounts[a] || 0);
      });

      state.date = allDates[0] || todayStr;

      scroll.minus();
      wrap.append(filtersBox).append(datesRow).append(moviesBox);
      scroll.append(wrap);
      html.append(scroll.render());

      renderFilters();
      renderDates();
      renderMoviesList();
      window.addEventListener('resize', onWindowResize);

      zone = dateEls.length ? 'dates' : 'filters';
      this.activity.loader(false);
      this.activity.toggle();
    };

    this.start = function () {
      if (Lampa.Activity.active().activity !== this.activity) return;

      var self = this;
      Lampa.Controller.add('content', {
        toggle: function () {
          updateGridLayout();
          applyFocus();
        },
        left: function () {
          if (zone === 'filters') {
            if (filterIdx > 0) {
              filterIdx--;
              applyFocus();
            } else {
              Lampa.Controller.toggle('menu');
            }
          } else if (zone === 'dates') {
            if (dateIdx > 0) {
              dateIdx--;
              applyFocus();
            } else {
              Lampa.Controller.toggle('menu');
            }
          } else if (zone === 'movies' && gridCols > 1 && movieIdx % gridCols > 0) {
            movieIdx--;
            applyFocus();
          } else {
            Lampa.Controller.toggle('menu');
          }
        },
        right: function () {
          if (zone === 'filters') {
            if (filterIdx < filterEls.length - 1) {
              filterIdx++;
              applyFocus();
            }
          } else if (zone === 'dates') {
            if (dateIdx < dateEls.length - 1) {
              dateIdx++;
              applyFocus();
            }
          } else if (zone === 'movies') {
            if (movieIdx % gridCols < gridCols - 1 && movieIdx < movieEls.length - 1) {
              movieIdx++;
              applyFocus();
            }
          }
        },
        up: function () {
          if (zone === 'movies') {
            if (movieIdx - gridCols >= 0) {
              movieIdx -= gridCols;
              applyFocus();
            } else if (dateEls.length) {
              zone = 'dates';
              applyFocus();
            } else {
              zone = 'filters';
              applyFocus();
            }
          } else if (zone === 'dates') {
            zone = 'filters';
            applyFocus();
          } else {
            Lampa.Controller.toggle('head');
          }
        },
        down: function () {
          if (zone === 'filters') {
            if (dateEls.length) {
              zone = 'dates';
              applyFocus();
            } else if (movieEls.length) {
              zone = 'movies';
              movieIdx = 0;
              applyFocus();
            }
          } else if (zone === 'dates') {
            if (movieEls.length) {
              zone = 'movies';
              movieIdx = 0;
              applyFocus();
            }
          } else if (zone === 'movies') {
            var lastIdx = movieEls.length - 1;
            if (movieIdx + gridCols <= lastIdx) {
              movieIdx += gridCols;
              applyFocus();
            } else if (Math.floor(movieIdx / gridCols) < Math.floor(lastIdx / gridCols)) {
              // Next row is shorter than this column: land on its last card.
              movieIdx = lastIdx;
              applyFocus();
            }
          }
        },
        back: function () {
          self.back();
        }
      });

      Lampa.Controller.toggle('content');
    };

    this.pause = function () {};
    this.stop = function () {};

    this.render = function () {
      return html;
    };

    this.back = function () {
      Lampa.Activity.backward();
    };

    this.destroy = function () {
      destroyed = true;
      window.removeEventListener('resize', onWindowResize);
      clearTimeout(resizeTimer);
      scroll.destroy();
      html.remove();
      filterEls = [];
      dateEls = [];
      movieEls = [];
    };
  }

  function addMenuButton() {
    if ($('.menu .menu__item[data-action="' + COMPONENT_NAME + '"]').length) return;

    var iconSvg =
      '<svg width="36" height="32" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M4 4H20C21.1 4 22 4.9 22 6V9C20.9 9 20 9.9 20 11C20 12.1 20.9 13 22 13V18C22 19.1 21.1 20 20 20H4C2.9 20 2 19.1 2 18V13C3.1 13 4 12.1 4 11C4 9.9 3.1 9 2 9V6C2 4.9 2.9 4 4 4ZM9.5 8.5V15.5L15.5 12L9.5 8.5Z" fill="currentColor"/>' +
      '</svg>';

    var button = $(
      '<li class="menu__item selector" data-action="' + COMPONENT_NAME + '">' +
        '<div class="menu__ico">' + iconSvg + '</div>' +
        '<div class="menu__text">В кино</div>' +
      '</li>'
    );

    button.on('hover:enter', function () {
      Lampa.Activity.push({
        url: '',
        title: 'В кино — Вильнюс',
        component: COMPONENT_NAME,
        page: 1
      });
    });

    $('.menu .menu__list').eq(0).append(button);
  }

  function initPlugin() {
    if (Lampa.Manifest) {
      Lampa.Manifest.plugins = {
        type: 'video',
        version: '1.2.0',
        name: 'CinemaScrapper',
        description: 'Афиша кинотеатров Вильнюса (раздел «В кино»)',
        component: COMPONENT_NAME
      };
    }

    Lampa.Component.add(COMPONENT_NAME, VilniusCinemaComponent);
    injectChipStyles();
    injectStyles();
    followFullCard();

    function onAppReady() {
      addMenuButton();
      observeCardBadges();
      // Warm the index up front so badges appear without opening the page.
      whenNowShowingReady(function () {});
    }

    if (window.appready) {
      onAppReady();
    } else {
      Lampa.Listener.follow('app', function (e) {
        if (e.type === 'ready') onAppReady();
      });
    }
  }

  if (window.Lampa) {
    initPlugin();
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      if (window.Lampa) initPlugin();
    });
  }
})();
