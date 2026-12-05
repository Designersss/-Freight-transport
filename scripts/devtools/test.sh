#!/usr/bin/env bash
# Disposable tests only. Never read a staging env file or share its volumes.
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
[[ "$(git remote get-url origin)" == https://github.com/Designersss/-Freight-transport.git ]]
image=${1:?Usage: bash scripts/devtools/test.sh IMAGE [all|orders|auth|controlled|integration|http]}
mode=${2:-all}
case "$mode" in all|orders|auth|controlled|integration|http) ;; *) exit 2 ;; esac
revision=$(git rev-parse HEAD)
[[ -z "$(git status --porcelain)" ]]
[[ "$image" == "orvano-devtools:test-$revision" ]]
host=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
[[ "$host" == unix://* ]]
export DOCKER_HOST="$host"
unset DOCKER_CONTEXT
[[ "$(docker info --format '{{json .SecurityOptions}}')" == *rootless* ]]
# Serialize jobs sharing the rootless daemon resource budget.
exec 9>"$HOME/.orvano-devtools-test.lock"
flock -n 9
[[ "$(docker info --format '{{.CgroupDriver}} {{.CgroupVersion}}')" == "systemd 2" ]]
python3 scripts/devtools/resource_guard.py "$mode"
daemon_identity() {
  ps -u "$(id -u)" -o pid=,lstart=,comm= | awk '$NF == "dockerd" {print; n++} END {if(n != 1) exit 1}'
}
initial_daemon=$(daemon_identity)
image_id=$(docker image inspect --format '{{.Id}}' "$image")
base_id=$(docker image inspect --format '{{index .Config.Labels "org.orvano.base-image"}}' "$image")
[[ "$image_id" =~ ^sha256:[0-9a-f]{64}$ && "$base_id" =~ ^sha256:[0-9a-f]{64}$ ]]
[[ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image_id")" == "$revision" ]]
[[ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$base_id")" == "$revision" ]]
if [[ "$mode" == all ]]; then
  results="$HOME/.orvano-devtools/results"
  install -d -m 700 "$results"
  rm -f -- "$results/$revision.receipt"
fi
work=$(mktemp -d "${TMPDIR:-/tmp}/orvano-devtools-test.XXXXXXXX")
project="orvano-devtools-test-$(openssl rand -hex 6)"
[[ "$project" =~ ^orvano-devtools-test-[a-f0-9]{12}$ ]]
password=$(openssl rand -hex 24)
cat > "$work/test.env" <<ENV
POSTGRES_USER=freight
POSTGRES_DB=freight
POSTGRES_PASSWORD=$password
POSTGRES_PORT=5432
DATABASE_URL=postgresql://freight:$password@127.0.0.1:5432/freight?connect_timeout=2&pool_timeout=2
S3_PORT=8333
S3_ENDPOINT=http://127.0.0.1:8333
S3_BUCKET=orvano-devtools-test
S3_REGION=us-east-1
S3_ACCESS_KEY=$(openssl rand -hex 12)
S3_SECRET_KEY=$(openssl rand -hex 24)
AUTH_BROWSER_PROXY_SECRET=$(openssl rand -hex 32)
AUTH_BROWSER_SMTP_PORT=1025
AUTH_BROWSER_MAILPIT_PORT=8025
AUTH_COMPAT_SMTP_PORT=1025
AUTH_COMPAT_MAILPIT_PORT=8025
ORVANO_DEVTOOLS_TEST=1
ENV
unset password
# Explicitly discard inherited compose interpolation variables and production credentials.
dc() {
  env -i PATH="$PATH" HOME="$HOME" DOCKER_HOST="$host" docker compose \
    --env-file "$work/test.env" --project-name "$project" \
    -f docker-compose.yml -f infra/devtools/compose.test.yml --profile local-mail "$@"
}
[[ -z "$(dc ps -aq)" ]]
completed_all=0
cleanup() {
  local result=$?
  trap - EXIT
  # Only the randomly generated, dedicated test project's resources are removed.
  if ! docker info >/dev/null 2>&1 || [[ "$(daemon_identity)" != "$initial_daemon" ]]; then
    printf "Docker unavailable or restarted; preserve test project %s and private configuration %s for inspection\n" "$project" "$work" >&2
    exit 1
  fi
  if docker container inspect "$project-runner" >/dev/null 2>&1; then
    docker rm -f "$project-runner" >/dev/null || exit 1
  fi
  if ! dc down --volumes; then
    printf "Test cleanup incomplete; preserve %s\n" "$work" >&2
    exit 1
  fi
  rm -f -- "$work/test.env"
  rmdir -- "$work"
  if [[ "$result" == 0 && "$completed_all" == 1 ]]; then
    results="$HOME/.orvano-devtools/results"
    install -d -m 700 "$results"
    receipt=$(mktemp "$results/$revision.XXXXXXXX")
    printf 'revision=%s\napp_image=%s\ntest_image=%s\nmode=all\nresult=PASS\n' "$revision" "$base_id" "$image_id" > "$receipt"
    mv -f -- "$receipt" "$results/$revision.receipt"
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf 'DEVTOOLS_TEST project=%s image=%s mode=%s\n' "$project" "$image_id" "$mode"
dc config --quiet
if [[ "$mode" != controlled ]]; then
  dc up -d --wait --wait-timeout 120 postgres seaweedfs mailpit
  for svc in postgres seaweedfs mailpit; do
    case "$svc" in postgres) cap_pids=48; cap_bytes=268435456 ;; seaweedfs) cap_pids=32; cap_bytes=268435456 ;; mailpit) cap_pids=24; cap_bytes=100663296 ;; esac
    dc exec -T "$svc" sh -ec 'test "$(cat /sys/fs/cgroup/pids.max)" = "$1"; test "$(cat /sys/fs/cgroup/memory.max)" = "$2"' sh "$cap_pids" "$cap_bytes"
  done
  for db in freight_auth_browser freight_auth_compat freight_auth_readiness freight_stack_smoke; do
    dc exec -T postgres createdb -U freight "$db"
  done
fi
run() {
  local network=none
  if [[ "$1" != controlled ]]; then network="container:$(dc ps -q postgres)"; fi
  docker run --rm --name "$project-runner" --network "$network" --shm-size=256m \
    --init --memory 1536m --memory-swap 1536m --pids-limit 192 --cpus 2 \
    --cap-drop ALL --security-opt no-new-privileges:true \
    --env-file "$work/test.env" --env TOKIO_WORKER_THREADS=1 --env RAYON_NUM_THREADS=1 \
    --env NODE_OPTIONS=--v8-pool-size=1 --env UV_THREADPOOL_SIZE=1 \
    "$image_id" bash scripts/devtools/test-suite.sh "$1"
}
failed=0
step() {
  printf '\n=== %s ===\n' "$1"
  [[ "$(daemon_identity)" == "$initial_daemon" ]] || return 1
  if run "$1"; then printf 'PASS %s\n' "$1"; else printf 'FAIL %s\n' "$1"; failed=1; fi
}
case "$mode" in
  all) step integration; step http; step controlled; step auth ;;
  *) step "$mode" ;;
esac
if [[ "$failed" == 0 && "$mode" == all ]]; then completed_all=1; fi
exit "$failed"
