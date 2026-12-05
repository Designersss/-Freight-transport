#!/usr/bin/env bash
# Read-only logical backup; never stop or recreate the staging DB.
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
[[ "$(git remote get-url origin)" == https://github.com/Designersss/-Freight-transport.git ]]
[[ "$(docker info --format '{{json .SecurityOptions}}')" == *rootless* ]]
runtime=$(realpath ../orvano-rd08-runtime)
[[ "$runtime" == /srv/devtools/workspace/orvano-rd08-runtime ]]
[[ "$(stat -c '%u:%a' "$runtime")" == "$(id -u):700" ]]
exec 9>"$runtime/staging-operation.lock"
flock -n 9
container=orvano-rd08-postgres-1
expected=$(awk '$1 == "name:" {print $2}' "$runtime/compose.recovery.yml")
[[ "$expected" =~ ^orvano-rd08_postgres-recovered-[0-9]{8}$ ]]
[[ "$(docker inspect "$container" --format '{{index .Config.Labels "com.docker.compose.project"}}:{{index .Config.Labels "com.docker.compose.service"}}')" == orvano-rd08:postgres ]]
[[ "$(docker inspect "$container" --format '{{.State.Health.Status}}')" == healthy ]]
[[ "$(docker inspect "$container" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')" == "$expected" ]]
[[ "$(docker exec "$container" psql -X -U orvano_rd08 -d orvano_rd08 -Atc 'select current_database()')" == orvano_rd08 ]]
mkdir -p -m 700 "$runtime/backups"
[[ ! -L "$runtime/backups" && "$(stat -c '%u:%a' "$runtime/backups")" == "$(id -u):700" ]]
backup=$(mktemp -d "$runtime/backups/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
# A missing COMPLETE marker means the backup was interrupted or not validated.
docker exec "$container" pg_dump -U orvano_rd08 -d orvano_rd08 -Fc > "$backup/database.dump"
test -s "$backup/database.dump"
docker exec -i "$container" pg_restore --list < "$backup/database.dump" > "$backup/catalog.txt"
count=$(docker exec "$container" psql -X -U orvano_rd08 -d orvano_rd08 -Atc 'select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null')
[[ "$count" =~ ^[0-9]+$ ]]
printf 'utc=%s\nvolume=%s\nmigrations=%s\napi_image_id=%s\ncheckout=%s\n' "$(date -u +%FT%TZ)" "$expected" "$count" "$(docker inspect orvano-rd08-api-1 --format '{{.Image}}')" "$(git rev-parse HEAD)" > "$backup/manifest.txt"
(cd "$backup" && sha256sum database.dump catalog.txt manifest.txt > SHA256SUMS && sha256sum -c SHA256SUMS)
touch "$backup/COMPLETE"
printf 'BACKUP_DIR=%s\n' "$backup"
