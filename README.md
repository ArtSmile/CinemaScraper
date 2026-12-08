# Vilnius Cinema Scraper (`vilnius-cinema-scraper`)

Автоматический сборщик расписания кинотеатров Вильнюса на ближайшие 3 недели (21 день).  
Дважды в день собирает афишу в единый файл `public/vilnius-movies.json` и публикует его вместе со страницей предпросмотра на GitHub Pages.

## Какие кинотеатры собираются

- **Forum Cinemas Vingis** (`forumcinemas.lt`)
- **Apollo Kinas Akropolis** и **Apollo Kinas Vilnius Outlet** (`apollokinas.lt`)
- **Vue Vilnius Ozas** (`vuekinas.lt`)
- **Skalvija** (`skalvija.lt`)
- **Pasaka Senamiestis** и **Pasaka Paupys** (`pasaka.lt`)

Все даты и время приводятся строго к часовому поясу **`Europe/Vilnius`**. Одинаковые фильмы из разных кинотеатров автоматически объединяются в одну карточку, а ошибка на одном сайте не ломает сбор остальных площадок.

---

## Как включить публикацию на GitHub Pages

1. Откройте репозиторий **CinemaScraper** на GitHub.
2. Перейдите во вкладку **Settings** (в верхнем меню репозитория).
3. В левом боковом меню выберите раздел **Pages**.
4. В блоке **Build and deployment → Source** выберите вариант **GitHub Actions**.

Готово — после следующего запуска сборщика сайт и JSON-файл появятся по адресу:
- Страница предпросмотра и диагностики: `https://artsmile.github.io/CinemaScraper/`
- Прямая ссылка на JSON с расписанием: `https://artsmile.github.io/CinemaScraper/vilnius-movies.json`
- Плагин **CinemaScrapper** для **Lampa** (раздел «В кино»): `https://artsmile.github.io/CinemaScraper/CinemaScrapper.js`

---

## Как запустить обновление вручную

По умолчанию расписание обновляется автоматически дважды в день — в **05:00** и **17:00 UTC** (утром и вечером по Вильнюсу). Чтобы обновить данные прямо сейчас:

1. Откройте вкладку **Actions** в репозитории на GitHub.
2. Слева выберите процесс **Update Showtimes & Deploy Pages**.
3. Нажмите кнопку **Run workflow** справа и подтвердите запуск зелёной кнопкой **Run workflow**.

Через ~15–20 секунд свежая афиша обновится и на сайте, и в файле `public/vilnius-movies.json`.

---

## Как запустить на своём компьютере

Нужен только установленный **Node.js 20+** (никаких сторонних библиотек устанавливать не требуется):

```bash
node src/index.js
```

Для проверки тестов нормализации:

```bash
npm test
```

---

## Структура `public/vilnius-movies.json`

- `updated_at` — время последнего обновления (`Europe/Vilnius`).
- `date_from` / `date_to` — диапазон дат собранного расписания.
- `stats` — сводка по количеству фильмов, сеансов и статусу каждого кинотеатра.
- `errors` — список проблем, если один из кинотеатров временно не ответил.
- `movies` — массив фильмов:
  - `title`, `original_title`, `year`, `duration_minutes`, `age_rating`, `genres`, `poster_url`
  - `cinemas` — список кинотеатров, где идёт фильм
  - `languages` — коды языков озвучки (`EN`, `LT`, `FR`, `ES` и др.)
  - `showtimes` — сеансы, отсортированные по дате и времени (`cinema`, `auditorium`, `date`, `time`, `starts_at`, `format`, `language`, `subtitles`, `is_dubbed_lt`, `booking_url`, `movie_url`).
