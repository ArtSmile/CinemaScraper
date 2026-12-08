import assert from 'node:assert/strict';
import test from 'node:test';

import {
  cleanMovieTitle,
  computeIsDubbedLt,
  normalizeAndMergeShowtimes,
  normalizeFormat,
  normalizeLanguage,
  toVilniusDateTime,
} from '../src/normalize.js';

test('cleanMovieTitle strips technical tags, dubbing suffixes, ratings, and embedded original titles', () => {
  assert.equal(
    cleanMovieTitle('AŠ BŪSIU ROKIS (I Play Rocky)', 'I Play Rocky'),
    'AŠ BŪSIU ROKIS',
  );
  assert.equal(cleanMovieTitle('The Cat in the Hat (dubbed)'), 'The Cat in the Hat');
  assert.equal(cleanMovieTitle('Hexed (dubbed) 3D'), 'Hexed');
  assert.equal(
    cleanMovieTitle('Hexed (with lithuanian subtitles)'),
    'Hexed',
  );
  assert.equal(
    cleanMovieTitle('5 eurų diena: Pamatysi viską'),
    'Pamatysi viską',
  );
  assert.equal(
    cleanMovieTitle('Mano prancūzų animacijos dienos. Asteriksas: Nubijos karalystė (dubliuotas)'),
    'Asteriksas: Nubijos karalystė',
  );
  assert.equal(
    cleanMovieTitle('Kopa (IMAX) (3D) (LT) (DUB) (N-13) Seansas įgarsintas lietuviškai'),
    'Kopa',
  );
});

test('normalizeLanguage maps Lithuanian names and ISO codes to uppercase 2-letter codes', () => {
  assert.equal(normalizeLanguage('Anglų k.'), 'EN');
  assert.equal(normalizeLanguage('Lietuvių'), 'LT');
  assert.equal(normalizeLanguage('Įgarsinta lietuviškai'), 'LT');
  assert.equal(normalizeLanguage('Prancūzų'), 'FR');
  assert.equal(normalizeLanguage('Vokiečių'), 'DE');
  assert.equal(normalizeLanguage('Japonų k.'), 'JA');
  assert.equal(normalizeLanguage('Nėra'), null);
  assert.equal(normalizeLanguage(null), null);
});

test('computeIsDubbedLt accurately distinguishes LT dub/original from subtitled foreign audio', () => {
  assert.equal(
    computeIsDubbedLt({ language: 'LT', subtitles: [], rawText: 'Dubliuotas lietuviškai' }),
    true,
  );
  assert.equal(
    computeIsDubbedLt({ language: 'LT', subtitles: [], rawText: 'Lietuvių k.' }),
    true,
  );
  assert.equal(
    computeIsDubbedLt({
      language: 'EN',
      subtitles: ['LT'],
      rawText: 'Filmas anglų kalba su lietuviškais subtitrais',
    }),
    false,
  );
  assert.equal(
    computeIsDubbedLt({ language: null, subtitles: [], rawText: '' }),
    false,
  );
});

test('normalizeAndMergeShowtimes merges identical films across cinemas and sorts showtimes by date and time', () => {
  const merged = normalizeAndMergeShowtimes(
    [
      {
        cinema: 'Forum Cinemas Vingis',
        cinema_group: 'forum',
        title: 'The Cat in the Hat (dubbed)',
        original_title: 'The Cat in the Hat (dubbed)',
        date: '2026-12-10',
        time: '16:30',
        format: '2D',
        language: 'LT',
        subtitles: [],
        is_dubbed_lt: true,
      },
      {
        cinema: 'Vue Vilnius Ozas',
        cinema_group: 'vue',
        title: 'KATINAS SU SKRYBĖLE (The Cat in the Hat)',
        original_title: 'The Cat in the Hat',
        date: '2026-12-09',
        time: '18:00',
        format: '2D',
        language: 'LT',
        subtitles: [],
        is_dubbed_lt: true,
      },
      {
        cinema: 'Apollo Kinas Akropolis',
        cinema_group: 'apollo',
        title: 'Katinas su skrybėle',
        original_title: 'The Cat in the Hat',
        date: '2026-12-09',
        time: '11:15',
        format: '3D',
        language: 'EN',
        subtitles: ['LT'],
        is_dubbed_lt: false,
      },
    ],
    { dateFrom: '2026-12-08', dateTo: '2026-12-25' },
  );

  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, 'Katinas su skrybėle');
  assert.equal(merged[0].original_title, 'The Cat in the Hat');
  assert.equal(merged[0].showtimes.length, 3);
  assert.deepEqual(
    merged[0].showtimes.map((s) => `${s.date} ${s.time}`),
    ['2026-12-09 11:15', '2026-12-09 18:00', '2026-12-10 16:30'],
  );
  assert.equal(normalizeFormat('2D', 'Avatar IMAX 3D'), 'IMAX 3D');
});

test('toVilniusDateTime converts UTC instants strictly to Europe/Vilnius', () => {
  // Winter time (EET = UTC+2)
  const winter = toVilniusDateTime('2026-12-10T08:10:00Z');
  assert.equal(winter.date, '2026-12-10');
  assert.equal(winter.time, '10:10');
  assert.equal(winter.offset, '+02:00');

  // Summer time (EEST = UTC+3)
  const summer = toVilniusDateTime('2026-07-10T08:10:00Z');
  assert.equal(summer.date, '2026-07-10');
  assert.equal(summer.time, '11:10');
  assert.equal(summer.offset, '+03:00');
});
