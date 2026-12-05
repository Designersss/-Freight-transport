# DEV-01 — разработка, тестирование и staging через DevTools

## Порядок работы

- Один согласованный блок — один технический цикл: проверка GitHub/checkout, чтение инструкций, реализация, целевые тесты, диагностика и исправления, ревью, полный quality на контрольной точке, разрешённый deploy и результат владельцу. Не запрашивать подтверждение каждого коммита. Новые продуктовые решения, привилегии, destructive operations, production и merge по-прежнему требуют отдельного согласования.
- GitHub остаётся источником истины; не перезаписывать чужой diff. Проверять актуальный SHA, clean working tree перед build и release; проверять точные Git blob SHA при переносе локальных изменений через API. Не помещать секреты, дампы, env и браузерные данные в Git.
- Не менять утверждённые CI jobs, проверку типов, тестовые assertions или branch protection для ускорения. `quality` — независимая обязательная контрольная точка перед приёмкой и merge.

## Разделение окружений

Staging: `dev.orvano.ru`, `dev-admin.orvano.ru`, Compose project `orvano-rd08`. Рабочий checkout `/srv/devtools/workspace/orvano-rd08`; секреты, staging overlays, бэкапы и release records — в `/srv/devtools/workspace/orvano-rd08-runtime` (0700). Runtime env не копировать в тесты. Основные домены и ASOPT не менять. Сохранять Basic Auth, TLS, доверенный proxy, реальную почту и bot polling.

Тесты: случайный отдельный project `orvano-devtools-test-*`, PostgreSQL, SeaweedFS и Mailpit в одном отключённом сетевом пространстве (PostgreSQL `network_mode: none`, остальные используют его namespace); runner присоединяется только к нему. Controlled browser использует отдельный `network_mode: none`. Нет host ports, staging volumes, Docker socket или реальных integration credentials. Тестовые ресурсы удаляются только в собственном случайном project после проверки, что Docker не перезапускался. При аварии сохранить их для диагностики, не выполнять общий prune.

Build: выделенный rootless executor без staging и других запущенных контейнеров. Не выполнять BuildKit на общем staging daemon. На отдельном executor должны быть доступны проверяемые systemd/cgroup v2 controllers. Образы передавать приватно с проверкой SHA/image ID (например, docker save/load по согласованному защищённому каналу); не публиковать образы или секреты без разрешения.

## Ресурсная изоляция

Инцидент 04.12.2026: ошибки создания Node/Rust worker threads при запуске Playwright, потеря соединения с Rootless Docker; после аварии оставались старые процессы, попытка пересоздать PostgreSQL до их завершения привела к повреждению WAL/checkpoint. Восстановление из логического архива выполнено в новом томе `orvano-rd08_postgres-recovered-20261204`, старый том сохранён. Диагностика 05.12: общий `user-997.slice` имеет `pids.max=512`, `memory.max=3 GiB`, `pids.events max=192`, `memory.events oom_kill=0`. Точная причина перезапуска dockerd не подтверждена; журнал системного уровня недоступен. Не путать отсутствие OOM kill с отсутствием давления на память.

`resource_guard.py` проверяет общий user slice, user service, user.slice и host available memory. Для полного/интеграционного запуска начальный бюджет — 392 PID и 2656 MiB дополнительного headroom (включая запас 96 PID / 512 MiB для Docker и staging). Для controlled — 288 PID и 2048 MiB. Это консервативные инженерные пределы до измерения на выделенном executor, не гарантия достаточности для всех сценариев. Runner: 192 PID, 1536 MiB, 2 CPU; PostgreSQL 48 PID/256 MiB, S3 32 PID/256 MiB, Mailpit 24 PID/96 MiB. Скрипты сверяют фактические cgroup-ограничения. Не обходить resource guard увеличением лимитов без отдельной оценки.

На существующем VPS guard намеренно отказывает тяжёлому runner при текущих лимитах. Для полного VPS-тестирования необходим отдельный исполнитель с ресурсным бюджетом вне staging user slice (либо отдельный хост); административное создание такого пользователя/сервиса не входит в доступные MCP-профили. До этого полный независимый CI остаётся безопасным вариантом. Не запускать цикл попыток, если blocker инфраструктурный.

## Команды

В чистом checkout выделенного executor:

```bash
bash scripts/devtools/build.sh
bash scripts/devtools/test.sh "orvano-devtools:test-$(git rev-parse HEAD)" all
```

Допустимые выборочные режимы test.sh: `orders`, `auth`, `controlled`, `integration`, `http`. `all` запускает реальные integration/client/stack, HTTP auth compatibility, controlled browser и real auth browser. Проверки unit/lint/typecheck/API generation/licenses/audit сохраняются по существующим package scripts/CI. Receipt в `~/.orvano-devtools/results/<sha>.receipt` появляется только после успешного `all` и cleanup, привязан к image ID и revision; это локальное доказательство, не замена GitHub `quality`. Режимы не снижают assertions. Защитный отказ — не пройденный тест.

На staging:

```bash
bash scripts/devtools/staging-health.sh
bash scripts/devtools/staging-backup.sh
bash scripts/devtools/staging-restore-check.sh /srv/devtools/workspace/orvano-rd08-runtime/backups/<backup-id>
bash scripts/devtools/staging-deploy.sh plan
```

Backup: pg_dump custom-format, `pg_restore --list`, SHA-256, COMPLETE marker. Restore-check: отдельный `--network none` PostgreSQL с tmpfs 192 MiB, 384 MiB memory и 48 PID, транзакционное восстановление без owner/ACL, сверка числа миграций и доступности ключевых таблиц. Никаких staging mounts или запуска приложения с восстановленными персональными данными. Для больших БД измерить объём и подготовить другой изолированный restore budget, а не отключать лимиты. Это DB-only backup; файлы SeaweedFS, внешние секреты, роли/ACL и полное disaster recovery требуют отдельных проверок. Архивы private, не загружать в Git/CI/чат. Retention и off-host копии отдельно согласовать.

`staging-deploy.sh apply` предназначен только для schema-preserving release: clean HEAD, app image с revision label, совпадающий all receipt, успешный независимый GitHub quality для exact SHA, точное совпадение applied migration name/checksum, новый проверенный DB backup. Без этих доказательств команда блокируется. Обновляет только API/Web/Admin/Worker/Bot, не инфраструктуру. Проверяет готовность, trusted/anonymous ingress и HTTPS; сохраняет предыдущие image IDs и release overlays. При неуспехе допускается только image-only rollback при неизменном daemon/томе; автоматический restore БД запрещён. Для новых/изменённых миграций требуется отдельный rehearsal и проверенный forward-fix/rollback план. После первого успешного релиза `compose.release.yml` в runtime — обязательный последний overlay всех последующих управленческих команд (после recovery). Не считать plan испытанным deploy.

## Recovery при аварии Docker

1. Остановить запуск новых тестов/релизов. Проверить daemon, cgroup, процессы, контейнеры, реальные порты и volume mappings. Не запускать второй экземпляр БД/объектного хранилища поверх живых orphan-процессов. Системные журналы запрашивать у администратора только в нужном объёме без секретов.
2. Сохранить логический дамп, если БД ещё отвечает и это безопасно; проверить архив и checksum. При повреждении WAL не использовать `pg_resetwal` как обычный способ восстановления. Сохранять исходный том без записи. Сначала доказать отсутствие старого процесса и владельца тома, затем восстановить в новый пустой том после изолированной проверки архива; перенос данных или повторный запуск после сомнительного состояния требуют отдельной оценки.
3. Проверить миграции, ключевые таблицы, storage readiness и конфигурацию runtime. Проверить все app services, trusted proxy, HTTPS и bot polling. Зафиксировать время и ограничения восстановления. Не объявлять восстановленные данные полными без доказательства.

## Подтверждённый срез 05.12.2026

- Guard unit: 4/4; live guard отклонил запуск при недостаточном PID/memory headroom до создания тестовых контейнеров. Малый rootless probe подтвердил memory/pids/cpu limits. Проверка private namespace: два тестовых контейнера обменялись локальным HTTP, staging не смог подключиться к этому порту.
- Создан новый логический архив staging; SHA-256 проверены, `pg_restore --exit-on-error --single-transaction` прошёл в отдельном контейнере; 65 миграций и чтение ключевых таблиц подтверждены. Действующий том не менялся, API readiness 200. Исходный повреждённый том сохранён.
- Staging deploy plan проверен без изменения контейнеров; кандидат с маркировкой точного SHA отсутствует. Реальный apply/rollback нового скрипта, полный новый test runner, полный browser/quality на новом SHA пока не проверены. Предыдущий экспериментальный образ Chromium/Storybook не является release artifact. RD-08.10 E2E остаётся открытым.

Официальные источники: [Docker rootless resource limits](https://docs.docker.com/engine/security/rootless/tips/), [Compose services](https://docs.docker.com/reference/compose-file/services/), [PostgreSQL 17 pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html), [PostgreSQL 17 pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html). Реальные версии DevTools VPS: Docker 29.10.1, Compose 5.8.1, PostgreSQL 17; Chromium 148.0.7778.96 / Playwright 1.60.0 в ранее собранном тестовом образе.
