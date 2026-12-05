#!/usr/bin/env bash
# Schema-preserving releases only. Pending/changed migrations require a separate rehearsal.
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
[[ "$(git remote get-url origin)" == https://github.com/Designersss/-Freight-transport.git ]]
mode=${1:-plan}
[[ "$mode" == plan || "$mode" == apply ]]
runtime=$(realpath ../orvano-rd08-runtime)
[[ "$runtime" == /srv/devtools/workspace/orvano-rd08-runtime && "$(stat -c '%u:%a' "$runtime")" == "$(id -u):700" ]]
revision=$(git rev-parse HEAD)
image="orvano-devtools:app-$revision"
services=(api web admin worker bot)
base_args=(--env-file "$runtime/staging.env" -p orvano-rd08 -f docker-compose.yml -f compose.preview.yml -f "$runtime/compose.isolated.yml" -f "$runtime/compose.https-staging.yml" -f "$runtime/compose.telegram.yml" -f "$runtime/compose.smtp.yml" -f "$runtime/compose.recovery.yml")
host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
[[ "$host" == unix://* ]]
export DOCKER_HOST="$host"
unset DOCKER_CONTEXT
dc() { env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST="$host" docker compose "${base_args[@]}" "$@"; }
current_args=()
if [[ -f "$runtime/compose.release.yml" ]]; then current_args=(-f "$runtime/compose.release.yml"); fi
dc "${current_args[@]}" --profile local-mail config --quiet
bash scripts/devtools/staging-health.sh
printf 'Target revision=%s image=%s (only app services; preserve database and object volumes)\n' "$revision" "$image"
if [[ "$mode" == plan ]]; then
  if docker image inspect "$image" >/dev/null 2>&1; then echo 'Candidate image present'; else echo 'DEPLOY_BLOCKED: candidate image not present'; fi
  echo 'Plan only; no changes made.'
  exit 0
fi
[[ -z "$(git status --porcelain)" ]]
[[ "$(docker info --format '{{json .SecurityOptions}} {{.CgroupDriver}} {{.CgroupVersion}}')" == *rootless*' systemd 2' ]]
image_id=$(docker image inspect --format '{{.Id}}' "$image")
[[ "$image_id" =~ ^sha256:[0-9a-f]{64}$ ]]
[[ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.orvano.kind"}}' "$image")" == "$revision app" ]]
receipt="$HOME/.orvano-devtools/results/$revision.receipt"
[[ -f "$receipt" && ! -L "$receipt" && "$(stat -c '%u:%a' "$receipt")" == "$(id -u):600" ]]
grep -Fxq "revision=$revision" "$receipt"
grep -Fxq "app_image=$image_id" "$receipt"
grep -Fxq 'mode=all' "$receipt"
grep -Fxq 'result=PASS' "$receipt"
# Independent GitHub quality gate; no token or secrets in the request.
curl --fail --silent --show-error --max-time 15 "https://api.github.com/repos/Designersss/-Freight-transport/commits/$revision/check-runs?per_page=100" | REVISION="$revision" node -e 'let s="";process.stdin.on("data",x=>s+=x);process.stdin.on("end",()=>{const r=JSON.parse(s);if(!r.check_runs?.some(c=>c.name==="quality"&&c.app?.slug==="github-actions"&&c.head_sha===process.env.REVISION&&c.status==="completed"&&c.conclusion==="success"))process.exitCode=1;else console.log("GitHub quality PASS")})'
# No live schema mutation. Compare every applied migration checksum with the candidate.
python3 scripts/devtools/resource_guard.py restore
work=$(mktemp -d "$runtime/release-$revision-XXXXXX")
[[ "$(docker exec orvano-rd08-postgres-1 psql -X -U orvano_rd08 -d orvano_rd08 -Atc 'select count(*) from _prisma_migrations where finished_at is null and rolled_back_at is null')" == 0 ]]
docker exec orvano-rd08-postgres-1 psql -X -U orvano_rd08 -d orvano_rd08 -At -F ' ' -c 'select migration_name, checksum from _prisma_migrations where finished_at is not null and rolled_back_at is null order by migration_name' > "$work/database.migrations"
docker run --rm --network none --memory 128m --memory-swap 128m --pids-limit 16 --cpus .25 --cap-drop ALL --security-opt no-new-privileges:true --entrypoint node "$image_id" -e 'const fs=require("node:fs"),crypto=require("node:crypto"),p="/app/packages/database/prisma/migrations";for(const d of fs.readdirSync(p,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>x.name).sort()){const sql=fs.readFileSync(`${p}/${d}/migration.sql`);console.log(d,crypto.createHash("sha256").update(sql).digest("hex"))}' > "$work/candidate.migrations"
if ! cmp -s "$work/database.migrations" "$work/candidate.migrations"; then echo 'DEPLOY_BLOCKED: migration set or checksum changed' >&2; exit 1; fi
backup_output=$(bash scripts/devtools/staging-backup.sh)
backup=$(printf '%s\n' "$backup_output" | sed -n 's/^BACKUP_DIR=//p')
bash scripts/devtools/staging-restore-check.sh "$backup"
exec 9>"$runtime/staging-operation.lock"
flock -n 9
exec 8>"$HOME/.orvano-devtools-test.lock"
flock -n 8
bash scripts/devtools/staging-health.sh
[[ "$(docker image inspect --format '{{.Id}}' "$image")" == "$image_id" ]]
daemon_identity() { ps -u "$(id -u)" -o pid=,lstart=,comm= | awk '$NF=="dockerd"{print;n++}END{if(n!=1)exit 1}'; }
initial_daemon=$(daemon_identity)
volume=$(docker inspect orvano-rd08-postgres-1 --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')
[[ "$(sed -n 's/^volume=//p' "$backup/manifest.txt")" == "$volume" ]]
docker exec orvano-rd08-postgres-1 psql -X -U orvano_rd08 -d orvano_rd08 -At -F ' ' -c 'select migration_name, checksum from _prisma_migrations where finished_at is not null and rolled_back_at is null order by migration_name' > "$work/database.recheck"
cmp -s "$work/database.recheck" "$work/candidate.migrations"
[[ "$(docker exec orvano-rd08-postgres-1 psql -X -U orvano_rd08 -d orvano_rd08 -Atc 'select count(*) from _prisma_migrations where finished_at is null and rolled_back_at is null')" == 0 ]]
printf 'services:\n' > "$work/candidate.yml"
printf 'services:\n' > "$work/previous.yml"
for service in "${services[@]}"; do
  old=$(docker inspect "orvano-rd08-$service-1" --format '{{.Config.Image}}')
  old_id=$(docker inspect "orvano-rd08-$service-1" --format '{{.Image}}')
  [[ "$old" =~ ^orvano[-a-z0-9]*:[a-zA-Z0-9_.-]+$ && "$(docker image inspect --format '{{.Id}}' "$old")" == "$old_id" ]]
  printf '  %s:\n    image: "%s"\n    pull_policy: never\n' "$service" "$image" >> "$work/candidate.yml"
  printf '  %s:\n    image: "%s"\n    pull_policy: never\n' "$service" "$old" >> "$work/previous.yml"
  printf '%s %s\n' "$service" "$old_id" >> "$work/previous.ids"
done
for overlay in candidate previous; do
  dc -f "$work/$overlay.yml" --profile local-mail config --quiet
done
printf 'backup=%s\nrevision=%s\nvolume=%s\n' "$backup" "$revision" "$volume" > "$work/PENDING"
rollout() {
  local overlay=$1
  [[ "$(daemon_identity)" == "$initial_daemon" ]] || return 1
  [[ "$(docker inspect orvano-rd08-postgres-1 --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')" == "$volume" ]] || return 1
  dc -f "$overlay" --profile local-mail up -d --no-deps --no-build --wait --wait-timeout 180 api &&
    dc -f "$overlay" --profile local-mail up -d --no-deps --no-build --wait --wait-timeout 180 web admin worker bot &&
    bash scripts/devtools/staging-health.sh
}
verify_images() {
  for service in "${services[@]}"; do
    [[ "$(docker inspect "orvano-rd08-$service-1" --format '{{.Image}}')" == "$image_id" ]] || return 1
  done
}
if rollout "$work/candidate.yml" && verify_images; then
  install -m 600 "$work/candidate.yml" "$runtime/compose.release.yml"
  mv "$work/PENDING" "$work/DEPLOYED"
  echo "DEPLOY_OK $revision"
else
  echo 'Deployment failed; checking safe image-only rollback.' >&2
  if [[ "$(daemon_identity)" == "$initial_daemon" ]]; then
    while read -r service old_id; do
      old=$(awk -v svc="$service:" '$1==svc{getline;gsub(/"/,"",$2);print $2}' "$work/previous.yml")
      [[ "$(docker image inspect --format '{{.Id}}' "$old")" == "$old_id" ]] || exit 1
    done < "$work/previous.ids"
    if rollout "$work/previous.yml"; then
      while read -r service old_id; do
        [[ "$(docker inspect "orvano-rd08-$service-1" --format '{{.Image}}')" == "$old_id" ]] || exit 1
      done < "$work/previous.ids"
      install -m 600 "$work/previous.yml" "$runtime/compose.release.yml"
      mv "$work/PENDING" "$work/ROLLED_BACK"
      echo 'Image-only rollback completed; no database restore performed.' >&2
    fi
  fi
  exit 1
fi
