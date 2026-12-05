#!/usr/bin/env bash
# Restore into an ephemeral, disconnected database only. Never write to staging.
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
[[ "$(git remote get-url origin)" == https://github.com/Designersss/-Freight-transport.git ]]
[[ "$(docker info --format '{{json .SecurityOptions}} {{.CgroupDriver}} {{.CgroupVersion}}')" == *rootless*' systemd 2' ]]
runtime=$(realpath ../orvano-rd08-runtime)
[[ "$runtime" == /srv/devtools/workspace/orvano-rd08-runtime ]]
backup=$(realpath "${1:?Usage: bash scripts/devtools/staging-restore-check.sh BACKUP_DIR}")
[[ "$backup" == "$runtime/backups/"* && "$(dirname "$backup")" == "$runtime/backups" && -f "$backup/COMPLETE" ]]
[[ "$(stat -c '%u:%a' "$backup")" == "$(id -u):700" ]]
exec 9>"$runtime/staging-operation.lock"
flock -n 9
exec 8>"$HOME/.orvano-devtools-test.lock"
flock -n 8
(cd "$backup" && sha256sum -c SHA256SUMS)
python3 scripts/devtools/resource_guard.py restore
container="orvano-restore-check-$(openssl rand -hex 6)"
[[ "$container" =~ ^orvano-restore-check-[0-9a-f]{12}$ ]]
image=$(docker inspect orvano-rd08-postgres-1 --format '{{.Image}}')
[[ "$image" == sha256:* ]]
secret=$(mktemp)
trap 'rm -f -- "$secret"' EXIT
printf 'POSTGRES_USER=freight_restore\nPOSTGRES_DB=freight_restore\nPOSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" > "$secret"
cleanup() {
  local result=$?
  trap - EXIT
  rm -f -- "$secret"
  if docker container inspect "$container" >/dev/null 2>&1; then
    docker rm -f "$container" >/dev/null || result=1
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
docker run -d --rm --name "$container" --network none --memory 384m --memory-swap 384m --pids-limit 48 --cpus .75 \
  --security-opt no-new-privileges:true --tmpfs /var/lib/postgresql/data:rw,size=192m \
  --env-file "$secret" "$image" -c shared_buffers=32MB -c max_connections=12 >/dev/null
rm -f -- "$secret"
ready=0
for _ in $(seq 1 30); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U freight_restore -d freight_restore >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]]
docker exec "$container" sh -ec 'test "$(cat /sys/fs/cgroup/pids.max)" = 48; test "$(cat /sys/fs/cgroup/memory.max)" = 402653184'
docker exec -i "$container" pg_restore --exit-on-error --single-transaction --no-owner --no-acl -U freight_restore -d freight_restore < "$backup/database.dump"
expected=$(sed -n 's/^migrations=//p' "$backup/manifest.txt")
[[ "$expected" =~ ^[0-9]+$ ]]
actual=$(docker exec "$container" psql -X -U freight_restore -d freight_restore -Atc 'select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null')
[[ "$actual" == "$expected" ]]
docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U freight_restore -d freight_restore -Atc 'select count(*) from user_profiles; select count(*) from service_orders;' >/dev/null
printf 'RESTORE_CHECK_OK: %s migrations; archive restored in isolated database\n' "$actual"
printf 'utc=%s\nmigrations=%s\narchive_sha256=%s\n' "$(date -u +%FT%TZ)" "$actual" "$(sha256sum "$backup/database.dump" | cut -d' ' -f1)" > "$backup/RESTORE_CHECK_OK"
