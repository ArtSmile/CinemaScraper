(function () {
  'use strict';

  if (window.plugin_vilnius_cinema_ready) return;
  window.plugin_vilnius_cinema_ready = true;

  var DATA_URL = 'https://artsmile.github.io/CinemaScraper/vilnius-movies.json';
  var COMPONENT_NAME = 'vilnius_cinema';
  var TMDB_CACHE_KEY = 'vilnius_cinema_tmdb_cache_v1';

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

  function getVilniusTodayStr() {
    try {
      var fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Vilnius',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      var formatted = fmt.format(new Date());
      if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
    } catch (e) {}
    var now = new Date();
    var y = now.getFullYear();
    var m = ('0' + (now.getMonth() + 1)).slice(-2);
    var d = ('0' + now.getDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }

  function addDaysStr(yyyyMmDd, days) {
    var parts = yyyyMmDd.split('-');
    var dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + days));
    var y = dt.getUTCFullYear();
    var m = ('0' + (dt.getUTCMonth() + 1)).slice(-2);
    var d = ('0' + dt.getUTCDate()).slice(-2);
    return y + '-' + m + '-' + d;
  }

  function formatDateCardInfo(yyyyMmDd, todayStr, tomorrowStr) {
    var parts = yyyyMmDd.split('-');
    var y = Number(parts[0]);
    var m = Number(parts[1]) - 1;
    var d = Number(parts[2]);
    var dt = new Date(Date.UTC(y, m, d));
    var wd = dt.getUTCDay();

    var topLabel = WEEKDAYS_SHORT_RU[wd];
    if (yyyyMmDd === todayStr) topLabel = 'Сегодня';
    else if (yyyyMmDd === tomorrowStr) topLabel = 'Завтра';

    return {
      top: topLabel,
      dayMonth: d + ' ' + MONTHS_SHORT_RU[m],
      sub: yyyyMmDd === todayStr || yyyyMmDd === tomorrowStr ? WEEKDAYS_FULL_RU[wd] : ''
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

  function saveTmdbCache(cacheObj) {
    try {
      Lampa.Storage.set(TMDB_CACHE_KEY, cacheObj);
    } catch (e) {}
  }

  var tmdbCache = null;
  var tmdbInFlight = {};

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

  function searchTmdbSingle(network, queryText, callback) {
    if (!queryText || !Lampa.TMDB || !Lampa.TMDB.api || !Lampa.TMDB.key) {
      callback([]);
      return;
    }
    var apiUrl = Lampa.TMDB.api(
      'search/movie?query=' +
        encodeURIComponent(queryText) +
        '&language=ru&api_key=' +
        Lampa.TMDB.key()
    );
    network.silent(
      apiUrl,
      function (json) {
        callback(json && Array.isArray(json.results) ? json.results : []);
      },
      function () {
        callback([]);
      }
    );
  }

  function resolveMovieTmdb(network, movie, done) {
    var cache = getCache();
    var cacheKey = movie.id || normalizeCompareTitle(movie.original_title || movie.title);

    if (cache[cacheKey] !== undefined) {
      done(cache[cacheKey]);
      return;
    }

    if (tmdbInFlight[cacheKey]) {
      tmdbInFlight[cacheKey].push(done);
      return;
    }

    tmdbInFlight[cacheKey] = [done];

    function finish(result) {
      cache[cacheKey] = result;
      saveTmdbCache(cache);
      var waiters = tmdbInFlight[cacheKey] || [];
      delete tmdbInFlight[cacheKey];
      for (var i = 0; i < waiters.length; i++) {
        try {
          waiters[i](result);
        } catch (e) {}
      }
    }

    var primaryQuery = cleanSearchQuery(movie.original_title || movie.title);
    var secondaryQuery = cleanSearchQuery(movie.title);

    searchTmdbSingle(network, primaryQuery, function (results1) {
      var match1 = pickBestTmdbCandidate(results1, movie);
      if (match1) {
        finish(match1);
        return;
      }
      if (secondaryQuery && secondaryQuery.toLowerCase() !== primaryQuery.toLowerCase()) {
        searchTmdbSingle(network, secondaryQuery, function (results2) {
          var match2 = pickBestTmdbCandidate(results2, movie);
          finish(match2 || null);
        });
      } else {
        finish(null);
      }
    });
  }

  function injectStyles() {
    if (document.getElementById('vilnius-cinema-lampa-styles')) return;
    var css = [
      '.vc-wrap { padding: 0.5em 1.5em 3em 1.5em; }',
      '.vc-filters { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-flex-wrap: wrap; flex-wrap: wrap; gap: 0.8em; margin-bottom: 1.1em; }',
      '.vc-filter-btn { display: -webkit-inline-box; display: -webkit-inline-flex; display: inline-flex; -webkit-box-align: center; -webkit-align-items: center; align-items: center; background: rgba(255,255,255,0.08); border: 0.12em solid rgba(255,255,255,0.14); border-radius: 0.6em; padding: 0.65em 1.1em; cursor: pointer; -webkit-transition: background 0.15s, border-color 0.15s, -webkit-transform 0.15s; transition: background 0.15s, border-color 0.15s, transform 0.15s; }',
      '.vc-filter-btn + .vc-filter-btn { margin-left: 0.2em; }',
      '.vc-filter-btn__label { color: rgba(255,255,255,0.6); font-size: 0.95em; margin-right: 0.45em; }',
      '.vc-filter-btn__val { color: #fff; font-weight: 700; font-size: 1em; }',
      '.vc-filter-btn.focus { background: #fff; border-color: #fff; -webkit-transform: scale(1.03); transform: scale(1.03); }',
      '.vc-filter-btn.focus .vc-filter-btn__label { color: rgba(0,0,0,0.6); }',
      '.vc-filter-btn.focus .vc-filter-btn__val { color: #000; }',

      '.vc-dates-row { display: -webkit-box; display: -webkit-flex; display: flex; overflow-x: auto; overflow-y: hidden; padding: 0.25em 0.15em 0.65em 0.15em; margin-bottom: 1.1em; scrollbar-width: none; -ms-overflow-style: none; }',
      '.vc-dates-row::-webkit-scrollbar { display: none; }',
      '.vc-date-card { -webkit-flex-shrink: 0; flex-shrink: 0; min-width: 6.8em; padding: 0.65em 0.95em; margin-right: 0.65em; border-radius: 0.65em; background: rgba(255,255,255,0.06); border: 0.13em solid rgba(255,255,255,0.1); text-align: center; cursor: pointer; -webkit-transition: background 0.15s, border-color 0.15s, -webkit-transform 0.15s; transition: background 0.15s, border-color 0.15s, transform 0.15s; }',
      '.vc-date-card__top { font-size: 0.85em; font-weight: 600; color: rgba(255,255,255,0.62); text-transform: uppercase; letter-spacing: 0.03em; }',
      '.vc-date-card__main { font-size: 1.18em; font-weight: 700; color: #fff; margin-top: 0.18em; white-space: nowrap; }',
      '.vc-date-card.is-active { background: rgba(255,255,255,0.18); border-color: rgba(255,255,255,0.65); }',
      '.vc-date-card.is-active .vc-date-card__top { color: #fff; }',
      '.vc-date-card.focus { background: #fff !important; border-color: #fff !important; -webkit-transform: scale(1.05); transform: scale(1.05); }',
      '.vc-date-card.focus .vc-date-card__top { color: rgba(0,0,0,0.65) !important; }',
      '.vc-date-card.focus .vc-date-card__main { color: #000 !important; }',

      '.vc-movies-list { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-orient: vertical; -webkit-box-direction: normal; -webkit-flex-direction: column; flex-direction: column; }',
      '.vc-card { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-align: stretch; -webkit-align-items: stretch; align-items: stretch; width: 100%; background: rgba(255,255,255,0.05); border: 0.14em solid rgba(255,255,255,0.08); border-radius: 0.85em; padding: 0.95em; margin-bottom: 0.95em; cursor: pointer; -webkit-transition: background 0.16s, border-color 0.16s, -webkit-transform 0.16s; transition: background 0.16s, border-color 0.16s, transform 0.16s; box-sizing: border-box; }',
      '.vc-card.focus { background: rgba(255,255,255,0.13); border-color: #fff; -webkit-transform: scale(1.01); transform: scale(1.01); box-shadow: 0 0.6em 1.8em rgba(0,0,0,0.45); }',
      '.vc-card__poster-box { width: 7.4em; min-width: 7.4em; height: 11.1em; border-radius: 0.55em; overflow: hidden; background: rgba(255,255,255,0.08); position: relative; -webkit-flex-shrink: 0; flex-shrink: 0; margin-right: 1.3em; }',
      '.vc-card__poster { width: 100%; height: 100%; object-fit: cover; display: block; }',
      '.vc-card__poster-fallback { width: 100%; height: 100%; display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-align: center; -webkit-align-items: center; align-items: center; -webkit-box-pack: center; -webkit-justify-content: center; justify-content: center; color: rgba(255,255,255,0.35); font-size: 0.85em; padding: 0.5em; text-align: center; box-sizing: border-box; }',
      '.vc-card__details { -webkit-box-flex: 1; -webkit-flex: 1; flex: 1; min-width: 0; display: -webkit-box; display: -webkit-flex; display: flex; -webkit-box-orient: vertical; -webkit-box-direction: normal; -webkit-flex-direction: column; flex-direction: column; -webkit-box-pack: center; -webkit-justify-content: center; justify-content: center; }',
      '.vc-card__title-ru { font-size: 1.45em; font-weight: 700; color: #fff; line-height: 1.22; margin-bottom: 0.22em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.vc-card__title-orig { font-size: 1.02em; color: rgba(255,255,255,0.58); line-height: 1.25; margin-bottom: 0.55em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.vc-card__meta { font-size: 1.02em; font-weight: 600; color: rgba(255,255,255,0.86); margin-bottom: 0.75em; }',
      '.vc-card__times { display: -webkit-box; display: -webkit-flex; display: flex; -webkit-flex-wrap: wrap; flex-wrap: wrap; margin: -0.22em; }',
      '.vc-time-tag { display: inline-block; margin: 0.22em; padding: 0.34em 0.68em; border-radius: 0.45em; background: rgba(255,255,255,0.11); border: 0.08em solid rgba(255,255,255,0.2); color: #fff; font-size: 0.98em; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: 0.02em; }',
      '.vc-card.focus .vc-time-tag { background: rgba(255,255,255,0.2); border-color: rgba(255,255,255,0.42); }',
      '.vc-empty { padding: 3em 1em; text-align: center; color: rgba(255,255,255,0.6); font-size: 1.2em; }',
      '@media (max-width: 600px) {',
      '  .vc-wrap { padding: 0.5em 0.8em 2.5em 0.8em; }',
      '  .vc-card__poster-box { width: 5.6em; min-width: 5.6em; height: 8.4em; margin-right: 0.9em; }',
      '  .vc-card__title-ru { font-size: 1.2em; white-space: normal; }',
      '}'
    ].join('\n');

    var styleEl = document.createElement('style');
    styleEl.id = 'vilnius-cinema-lampa-styles';
    styleEl.type = 'text/css';
    styleEl.appendChild(document.createTextNode(css));
    document.head.appendChild(styleEl);
  }

  function VilniusCinemaComponent(object) {
    var network = new Lampa.Reguest();
    var scroll = new Lampa.Scroll({ mask: true, over: true });
    var html = $('<div></div>');
    var wrap = $('<div class="vc-wrap"></div>');
    var filtersBox = $('<div class="vc-filters"></div>');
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

      if (zone === 'dates') {
        scrollDateIntoView(target[0]);
        scroll.update(filtersBox, false);
      } else if (zone === 'filters') {
        scroll.update(filtersBox, false);
      } else {
        scroll.update(target, false);
      }
    }

    function scrollDateIntoView(domNode) {
      if (!domNode || !datesRow[0]) return;
      var container = datesRow[0];
      var targetLeft =
        domNode.offsetLeft - container.clientWidth / 2 + domNode.offsetWidth / 2;
      if (container.scrollTo) {
        try {
          container.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
          return;
        } catch (e) {}
      }
      container.scrollLeft = Math.max(0, targetLeft);
    }

    function formatLanguageOptionLabel(code) {
      if (!code) return 'Все языки';
      if (code === 'UNKNOWN') return 'Не указан [—]';
      var ru = LANG_NAMES_RU[code] || code;
      return ru + ' [' + code + ']';
    }

    function buildMetaLine(movie, matchingSlots, tmdbInfo) {
      var parts = [];
      var year = movie.year || (tmdbInfo && tmdbInfo.year) || null;
      if (year) parts.push(String(year));

      if (movie.duration_minutes) {
        parts.push(movie.duration_minutes + ' мин');
      }

      var langs = [];
      var seenLangs = {};
      for (var i = 0; i < matchingSlots.length; i++) {
        var code = matchingSlots[i].language;
        if (code && !seenLangs[code]) {
          seenLangs[code] = true;
          langs.push(code);
        }
      }
      if (!langs.length && Array.isArray(movie.languages)) {
        for (var j = 0; j < movie.languages.length; j++) {
          var mc = movie.languages[j];
          if (mc && !seenLangs[mc]) {
            seenLangs[mc] = true;
            langs.push(mc);
          }
        }
      }

      parts.push('[' + (langs.length ? langs.join(', ') : '—') + ']');
      return parts.join(' · ');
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

    function openCinemaSelector() {
      var items = [
        {
          title: 'Все кинотеатры',
          value: '',
          selected: state.cinema === ''
        }
      ];
      for (var i = 0; i < allCinemas.length; i++) {
        var c = allCinemas[i];
        items.push({
          title: c,
          value: c,
          selected: state.cinema === c
        });
      }

      Lampa.Select.show({
        title: 'Кинотеатр',
        items: items,
        onSelect: function (selected) {
          state.cinema = selected.value;
          updateFilterButtonsText();
          renderMoviesList();
          zone = 'filters';
          filterIdx = 0;
          Lampa.Controller.toggle('content');
        },
        onBack: function () {
          zone = 'filters';
          filterIdx = 0;
          Lampa.Controller.toggle('content');
        }
      });
    }

    function openLanguageSelector() {
      var items = [
        {
          title: 'Все языки',
          value: '',
          selected: state.lang === ''
        }
      ];
      for (var i = 0; i < allLanguages.length; i++) {
        var code = allLanguages[i];
        items.push({
          title: formatLanguageOptionLabel(code),
          value: code,
          selected: state.lang === code
        });
      }

      Lampa.Select.show({
        title: 'Язык озвучки',
        items: items,
        onSelect: function (selected) {
          state.lang = selected.value;
          updateFilterButtonsText();
          renderMoviesList();
          zone = 'filters';
          filterIdx = 1;
          Lampa.Controller.toggle('content');
        },
        onBack: function () {
          zone = 'filters';
          filterIdx = 1;
          Lampa.Controller.toggle('content');
        }
      });
    }

    function renderFilters() {
      filtersBox.empty();
      filterEls = [];

      var cinemaBtn = $(
        '<div class="vc-filter-btn selector">' +
          '<span class="vc-filter-btn__label">Кинотеатр:</span>' +
          '<span class="vc-filter-btn__val"></span>' +
        '</div>'
      );
      var langBtn = $(
        '<div class="vc-filter-btn selector">' +
          '<span class="vc-filter-btn__label">Язык озвучки:</span>' +
          '<span class="vc-filter-btn__val"></span>' +
        '</div>'
      );

      cinemaBtn
        .on('hover:focus hover:hover', function () {
          zone = 'filters';
          filterIdx = 0;
        })
        .on('hover:enter', function () {
          openCinemaSelector();
        });

      langBtn
        .on('hover:focus hover:hover', function () {
          zone = 'filters';
          filterIdx = 1;
        })
        .on('hover:enter', function () {
          openLanguageSelector();
        });

      filterEls.push(cinemaBtn, langBtn);
      filtersBox.append(cinemaBtn).append(langBtn);
      updateFilterButtonsText();
    }

    function updateFilterButtonsText() {
      if (filterEls[0]) {
        filterEls[0]
          .find('.vc-filter-btn__val')
          .text(state.cinema || 'Все кинотеатры');
      }
      if (filterEls[1]) {
        filterEls[1]
          .find('.vc-filter-btn__val')
          .text(state.lang ? formatLanguageOptionLabel(state.lang) : 'Все языки');
      }
    }

    function renderDates() {
      datesRow.empty();
      dateEls = [];

      var todayStr = getVilniusTodayStr();
      var tomorrowStr = addDaysStr(todayStr, 1);

      for (var i = 0; i < allDates.length; i++) {
        (function (idx, dStr) {
          var info = formatDateCardInfo(dStr, todayStr, tomorrowStr);
          var card = $(
            '<div class="vc-date-card selector">' +
              '<div class="vc-date-card__top"></div>' +
              '<div class="vc-date-card__main"></div>' +
            '</div>'
          );
          card.find('.vc-date-card__top').text(info.top);
          card.find('.vc-date-card__main').text(info.dayMonth);

          if (dStr === state.date) {
            card.addClass('is-active');
            dateIdx = idx;
          }

          card
            .on('hover:focus hover:hover', function () {
              zone = 'dates';
              dateIdx = idx;
              scrollDateIntoView(card[0]);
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
      var cacheKey = movie.id || normalizeCompareTitle(movie.original_title || movie.title);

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

      if (Lampa.Loading && Lampa.Loading.start) {
        Lampa.Loading.start(function () {
          network.clear();
        });
      }

      resolveMovieTmdb(network, movie, function (match) {
        if (Lampa.Loading && Lampa.Loading.stop) Lampa.Loading.stop();
        pushFull(match);
      });
    }

    function renderMoviesList() {
      moviesBox.empty();
      movieEls = [];
      movieIdx = 0;

      var list = (payload && payload.movies) || [];
      var matchedItems = [];

      for (var i = 0; i < list.length; i++) {
        var movie = list[i];
        var showtimes = movie.showtimes || [];
        var slots = [];
        for (var j = 0; j < showtimes.length; j++) {
          if (matchesFilterSlot(showtimes[j])) {
            slots.push(showtimes[j]);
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
          var cacheKey =
            movie.id || normalizeCompareTitle(movie.original_title || movie.title);
          var cachedTmdb = cache[cacheKey] || null;

          var card = $(
            '<div class="vc-card selector">' +
              '<div class="vc-card__poster-box"></div>' +
              '<div class="vc-card__details">' +
                '<div class="vc-card__title-ru"></div>' +
                '<div class="vc-card__title-orig"></div>' +
                '<div class="vc-card__meta"></div>' +
                '<div class="vc-card__times"></div>' +
              '</div>' +
            '</div>'
          );

          var posterBox = card.find('.vc-card__poster-box');
          var titleRuEl = card.find('.vc-card__title-ru');
          var titleOrigEl = card.find('.vc-card__title-orig');
          var metaEl = card.find('.vc-card__meta');
          var timesEl = card.find('.vc-card__times');

          var initialPoster = movie.poster_url || '';
          if (!initialPoster && cachedTmdb && cachedTmdb.poster_path && Lampa.TMDB) {
            initialPoster = Lampa.TMDB.image('t/p/w300' + cachedTmdb.poster_path);
          }

          function showPosterFallback() {
            posterBox
              .empty()
              .append(
                $('<div class="vc-card__poster-fallback"></div>').text(movie.title || 'В кино')
              );
          }

          if (initialPoster) {
            var img = $('<img class="vc-card__poster" alt="" />');
            img.on('error', function () {
              if (
                cachedTmdb &&
                cachedTmdb.poster_path &&
                Lampa.TMDB &&
                img.attr('src').indexOf('tmdb.org') === -1
              ) {
                img.attr('src', Lampa.TMDB.image('t/p/w300' + cachedTmdb.poster_path));
              } else {
                showPosterFallback();
              }
            });
            img.attr('src', initialPoster);
            posterBox.append(img);
          } else {
            showPosterFallback();
          }

          var ruTitle =
            (cachedTmdb && cachedTmdb.title_ru) || movie.title || movie.original_title || '';
          var origTitle =
            (cachedTmdb && cachedTmdb.original_title) ||
            movie.original_title ||
            movie.title ||
            '';

          titleRuEl.text(ruTitle);
          titleOrigEl.text(origTitle);
          metaEl.text(buildMetaLine(movie, slots, cachedTmdb));

          // Deduplicate identical [hh:mm] times while preserving chronological order
          var seenTimes = {};
          for (var s = 0; s < slots.length; s++) {
            var tStr = String(slots[s].time || '').slice(0, 5);
            if (!tStr) continue;
            var timeKey = tStr;
            if (seenTimes[timeKey]) continue;
            seenTimes[timeKey] = true;

            var tag = $('<span class="vc-time-tag"></span>').text('[' + tStr + ']');
            timesEl.append(tag);
          }

          card
            .on('hover:focus hover:hover', function () {
              zone = 'movies';
              movieIdx = cardIndex;
              scroll.update(card, false);
            })
            .on('hover:enter', function () {
              openStandardLampaCard(movie);
            });

          movieEls.push(card);
          moviesBox.append(card);

          if (cache[cacheKey] === undefined) {
            toResolveQueue.push({
              movie: movie,
              slots: slots,
              titleRuEl: titleRuEl,
              titleOrigEl: titleOrigEl,
              metaEl: metaEl,
              posterBox: posterBox,
              hasOwnPoster: Boolean(movie.poster_url)
            });
          }
        })(m, matchedItems[m]);
      }

      Lampa.Controller.collectionSet(scroll.render());
      runTmdbEnrichmentQueue(toResolveQueue);
    }

    function runTmdbEnrichmentQueue(queue) {
      var cursor = 0;
      var concurrency = 3;

      function next() {
        if (destroyed || cursor >= queue.length) return;
        var task = queue[cursor++];
        resolveMovieTmdb(network, task.movie, function (tmdbInfo) {
          if (destroyed) return;
          if (tmdbInfo) {
            if (tmdbInfo.title_ru) {
              task.titleRuEl.text(tmdbInfo.title_ru);
            }
            if (tmdbInfo.original_title) {
              task.titleOrigEl.text(tmdbInfo.original_title);
            }
            task.metaEl.text(buildMetaLine(task.movie, task.slots, tmdbInfo));
            if (!task.hasOwnPoster && tmdbInfo.poster_path && Lampa.TMDB) {
              var tmdbImg = $('<img class="vc-card__poster" alt="" />');
              tmdbImg.attr('src', Lampa.TMDB.image('t/p/w300' + tmdbInfo.poster_path));
              task.posterBox.empty().append(tmdbImg);
            }
          }
          next();
        });
      }

      for (var i = 0; i < concurrency && i < queue.length; i++) {
        next();
      }
    }

    this.create = function () {
      var self = this;
      this.activity.loader(true);
      injectStyles();

      var bustUrl = DATA_URL + '?_=' + Math.floor(Date.now() / 900000);
      network.silent(
        bustUrl,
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

      for (var i = 0; i < movies.length; i++) {
        var showtimes = movies[i].showtimes || [];
        for (var j = 0; j < showtimes.length; j++) {
          var st = showtimes[j];
          if (st.date) dateSet[st.date] = true;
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

      var todayStr = getVilniusTodayStr();
      state.date = allDates[0] || todayStr;
      for (var d = 0; d < allDates.length; d++) {
        if (allDates[d] >= todayStr) {
          state.date = allDates[d];
          break;
        }
      }

      scroll.minus();
      wrap.append(filtersBox).append(datesRow).append(moviesBox);
      scroll.append(wrap);
      html.append(scroll.render());

      renderFilters();
      renderDates();
      renderMoviesList();

      zone = dateEls.length ? 'dates' : 'filters';
      this.activity.loader(false);
      this.activity.toggle();
    };

    this.start = function () {
      if (Lampa.Activity.active().activity !== this.activity) return;

      var self = this;
      Lampa.Controller.add('content', {
        toggle: function () {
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
          }
        },
        up: function () {
          if (zone === 'movies') {
            if (movieIdx > 0) {
              movieIdx--;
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
            if (movieIdx < movieEls.length - 1) {
              movieIdx++;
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
      network.clear();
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
        version: '1.0.0',
        name: 'CinemaScrapper',
        description: 'Афиша кинотеатров Вильнюса (раздел «В кино»)',
        component: COMPONENT_NAME
      };
    }

    Lampa.Component.add(COMPONENT_NAME, VilniusCinemaComponent);

    if (window.appready) {
      addMenuButton();
    } else {
      Lampa.Listener.follow('app', function (e) {
        if (e.type === 'ready') {
          addMenuButton();
        }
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
