# Обновление кэша Apollo Kinas с Android-телефона

Документ описывает, как устроен и настроен механизм, который раз в сутки обновляет расписание Apollo Kinas с Android-телефона. Он рассчитан на человека или AI-агента, которому нужно проверить, починить или улучшить этот механизм.

Настроено и впервые успешно запущено **2026-12-09 в 15:40 (Europe/Vilnius)**, коммит `e880270`.

---

## 1. Зачем это нужно

- `apollokinas.lt` и резервный `cinema.lt` закрыты Cloudflare-челленджем (`HTTP 403`, заголовок `cf-mitigated: challenge`) для IP-адресов дата-центров, в том числе для раннеров GitHub Actions. Проверено 2026-12-09: так же закрыты `apollokino.ee` и `apollokino.lv`.
- С домашней сети и мобильного интернета оба сайта отвечают нормально.
- Поэтому в CI Apollo берётся из кэша [`data/apollo-cache.json`](../data/apollo-cache.json), а свежие данные в кэш кладёт телефон.

## 2. Общая схема

```
Android (Termux, раз в сутки)
  └─ ~/refresh-apollo.sh
       ├─ git fetch + reset --hard origin/main        (копия = точная копия GitHub)
       └─ node scripts/refresh-apollo-cache.mjs --push
            ├─ apollokinas.lt API  → если не вышло → cinema.lt
            ├─ записывает data/apollo-cache.json
            └─ commit "chore: refresh Apollo Kinas cache" → push в main
                                   │
GitHub Actions: «Update Showtimes & Deploy Pages»
  (запускается от пуша, т.к. data/apollo-cache.json есть в on.push.paths,
   плюс по cron 17 3,9,15,21 * * * UTC)
  └─ node src/index.js
       └─ adapter Apollo: apollokinas.lt → cinema.lt → кэш (403 в CI → кэш)
  └─ коммит public/vilnius-movies.json [skip ci] → деплой на GitHub Pages
```

Связанный код в репозитории:

| Файл | Роль |
| --- | --- |
| [`scripts/refresh-apollo-cache.mjs`](../scripts/refresh-apollo-cache.mjs) | Живой сбор Apollo и запись кэша. С флагом `--push` ещё и коммитит и пушит |
| [`src/adapters/apollo.js`](../src/adapters/apollo.js) | Цепочка источников: `scrapeApolloLive` (apollokinas.lt → cinema.lt) и `scrapeApollo` (добавляет кэш третьим уровнем) |
| [`src/apollo-cache.js`](../src/apollo-cache.js) | Чтение и запись кэша, отбор ещё не начавшихся сеансов |
| [`.github/workflows/update-showtimes.yml`](../.github/workflows/update-showtimes.yml) | Сборка и деплой |

Если в CI используется кэш, в `public/vilnius-movies.json` у кинотеатров Apollo в `stats.cinemas` появляется поле `cached_at`, а в `errors` — запись с `level: "warning"`. На странице предпросмотра такие кинотеатры помечены «OK · кэш».

## 3. Что установлено на телефоне

| Что | Значение |
| --- | --- |
| Приложения | **Termux** и **Termux:API**, оба из **F-Droid**. Источник должен быть один: разные подписи несовместимы |
| Play Protect | Блокирует Termux с сообщением «built for an older version of Android»: Termux специально собран под старый `targetSdk`. Установлен через «Подробнее → Всё равно установить» или с временно выключенной проверкой Play Protect |
| Пакеты Termux | `nodejs-lts git openssh termux-api`, после этого обязательно `pkg upgrade -y` (см. раздел 6) |
| Копия репозитория | `~/CinemaScraper` (полный путь `/data/data/com.termux/files/home/CinemaScraper`), клонирована по SSH: `git@github.com:ArtSmile/CinemaScraper.git` |
| SSH-ключ | `~/.ssh/id_ed25519` (ed25519, без пароля). `github.com` добавлен в `~/.ssh/known_hosts` через `ssh-keyscan` |
| Доступ на GitHub | **Deploy key** с названием «Android телефон» и **Allow write access** в настройках репозитория (Settings → Deploy keys). Даёт доступ только к этому репозиторию |
| Git-автор | `user.name = "Android Apollo updater"`, `user.email = "android-updater@example.com"` (`git config --global`). По этому автору коммиты телефона легко найти |
| Сценарий запуска | `~/refresh-apollo.sh` (содержимое ниже) |
| Журнал | `~/apollo.log`. Каждый запуск начинается со строки `=== <дата>` |
| Планировщик | Android JobScheduler через `termux-job-scheduler`, раз в 24 часа, при любой сети, сохраняется после перезагрузки |
| Батарея | Для Termux и Termux:API выставлено «Без ограничений» (на Xiaomi, Huawei, Samsung также включён «Автозапуск») |

Ещё не записано: модель телефона, версия Android и через какую сеть он обычно работает (Wi-Fi или мобильная). Если узнаете, допишите сюда.

### Содержимое `~/refresh-apollo.sh`

```bash
#!/data/data/com.termux/files/usr/bin/bash
{ echo "=== $(date)"; cd ~/CinemaScraper && git fetch -q origin && git reset -q --hard origin/main && node scripts/refresh-apollo-cache.mjs --push; } >> ~/apollo.log 2>&1
```

`git reset --hard` сделан намеренно: копия на телефоне служит только для обновлений, и любые локальные изменения в ней мешают (см. раздел 6). **Не редактируйте код в `~/CinemaScraper` на телефоне** — изменения будут стёрты при следующем запуске.

### Как была создана задача планировщика

```bash
termux-job-scheduler --script ~/refresh-apollo.sh --period-ms 86400000 --network any --persisted true
```

`--job-id` не указывался, поэтому используется значение по умолчанию.

## 4. Как проверить, что всё работает

**С компьютера или AI-агентом (без телефона):**

```bash
git fetch origin && git log origin/main --author="Android Apollo updater" --format='%h %ad %s' --date=iso -5
```

```bash
git show origin/main:data/apollo-cache.json | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['updated_at'],d['source'],len(d['entries']))"
```

```bash
curl -s https://artsmile.github.io/CinemaScraper/vilnius-movies.json | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['updated_at']);print({k:(v['showtimes'],v.get('cached_at')) for k,v in d['stats']['cinemas'].items() if 'Apollo' in k})"
```

Норма:
- коммит от «Android Apollo updater» появляется примерно раз в сутки. В кэше всегда меняется `updated_at`, поэтому коммит создаётся при каждом запуске;
- `source` в кэше — `apollokinas.lt` (или `cinema.lt`, если основной сайт не ответил);
- `cached_at` на сайте не старше 1–2 суток.

**На телефоне (в Termux):**

```bash
tail -20 ~/apollo.log
```

```bash
termux-job-scheduler --pending
```

Ручной запуск:

```bash
~/refresh-apollo.sh; tail -5 ~/apollo.log
```

В журнале нормальна одна из строк:
- `[apollo-cache] отправлено в main — GitHub Actions пересоберёт расписание`;
- `[apollo-cache] изменений нет, коммит не нужен`.

## 5. Что будет, если телефон перестанет работать

Ничего не ломается сразу. CI продолжает показывать Apollo из последнего кэша и с каждым днём отбрасывает прошедшие сеансы. Apollo публикует расписание примерно на 2–3 недели вперёд, поэтому без обновлений кэш постепенно пустеет. Когда в нём не останется будущих сеансов, Apollo на сайте получит статус «Ошибка» с сообщением о кэше. Остальные кинотеатры от телефона не зависят.

Резервный способ обновить кэш — с любого компьютера с обычной (не дата-центровой) сетью:

```bash
node scripts/refresh-apollo-cache.mjs --push
```

## 6. Проблемы, которые уже встречались, и их решения

| Симптом | Причина | Решение |
| --- | --- | --- |
| Play Protect: «Unsafe app blocked: Termux… built for an older version of Android» | Termux специально собран под старый `targetSdk` | «Подробнее → Всё равно установить» или временно выключить проверку в Play Protect и сразу включить обратно |
| `CANNOT LINK EXECUTABLE "node": cannot locate symbol "_ZNSt6ndk113hash_memoryEPKvm"` | После `pkg update` новый Node.js оказался со старой `libc++`: `update` обновляет только список пакетов | `pkg upgrade -y`. Если не помогло, сменить зеркало: `termux-change-repo` → Mirrors in Europe, затем `pkg upgrade -y && pkg install -y --reinstall nodejs-lts` |
| `error: cannot pull with rebase: You have unstaged changes` | Проверочный запуск без `--push` изменил `data/apollo-cache.json`, а старая версия сценария делала `git pull --rebase` | Сценарий переписан на `git fetch` + `git reset --hard origin/main` (текущая версия выше) |

Возможные проблемы в будущем:

| Симптом | Вероятная причина | Что делать |
| --- | --- | --- |
| Коммиты от телефона перестали появляться, в `~/apollo.log` нет новых записей | Android усыпил или выгрузил Termux, задача планировщика пропала | Проверить настройки батареи и автозапуска, `termux-job-scheduler --pending`. При необходимости создать задачу заново (раздел 3) |
| В журнале `HTTP 403 Forbidden` от обоих сайтов | Cloudflare начал блокировать сеть телефона | Переключить Wi-Fi ↔ мобильный интернет. Если не помогает, обновлять кэш с компьютера |
| `Permission denied (publickey)` или `ERROR: The key you are using has write access disabled` | Deploy key удалён или у него снята галочка записи | Проверить Settings → Deploy keys на GitHub, при необходимости добавить ключ заново (`cat ~/.ssh/id_ed25519.pub`) |
| `! [rejected] ... (fetch first)` при пуше | Между `fetch` и `push` в `main` попал другой коммит (например, от бота CI) | Скрипт сам делает `pull --rebase` перед пушем. Если повторяется, просто дождаться следующего запуска |
| Ошибки `node` после обновления Android или Termux | Несовпадение пакетов | `pkg upgrade -y` |

## 7. Как отключить или перенастроить

Отменить автозапуск:

```bash
termux-job-scheduler --cancel-all
```

Изменить период (пример — каждые 12 часов): отменить задачу и создать заново с другим `--period-ms`, например `43200000`.

Полностью отозвать доступ телефона: удалить deploy key «Android телефон» на GitHub (Settings → Deploy keys).

## 8. Идеи для улучшения

- **Предупреждение об устаревшем кэше.** Добавить в `src/index.js` или workflow проверку: если `cached_at` старше 3 суток, записывать отдельное предупреждение (или проваливать шаг, чтобы GitHub прислал письмо). Сейчас о том, что телефон перестал работать, никто не узнает, пока кэш не опустеет.
- **Хранить сценарий телефона в репозитории**, например `scripts/android/refresh-apollo.sh`, а `~/refresh-apollo.sh` сделать однострочной обёрткой. Тогда изменения сценария будут доставляться на телефон автоматически через `git reset`.
- **Не коммитить, если изменилось только `updated_at`.** Сейчас коммит появляется каждый день, даже если расписание то же. Можно сравнивать `entries` и в таком случае пропускать коммит. Тогда, правда, отметка «свежести» будет означать время последнего изменения расписания, а не последнего успешного запуска.
- **Termux:Boot** — дополнительная страховка, чтобы задача восстанавливалась после перезагрузки на прошивках, где `--persisted` работает ненадёжно.
- **Облачные альтернативы** (Google Apps Script, Cloudflare Worker) не проверялись. Скорее всего, их тоже блокирует Cloudflare, так как это IP дата-центров. Сервисы обхода Cloudflare сознательно не используются.
