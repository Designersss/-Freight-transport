#!/usr/bin/env bash
# Build only on a dedicated executor. Do not start BuildKit on the staging daemon.
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
[[ "$(git remote get-url origin)" == https://github.com/Designersss/-Freight-transport.git ]]
[[ -z "$(git status --porcelain)" ]]
[[ "$(docker info --format '{{json .SecurityOptions}} {{.CgroupDriver}} {{.CgroupVersion}}')" == *rootless*' systemd 2' ]]
[[ -z "$(docker ps -aq --filter label=com.docker.compose.project=orvano-rd08)" ]] || { echo 'BUILD_BLOCKED: dedicated build daemon required' >&2; exit 1; }
[[ -z "$(docker ps -q)" ]] || { echo 'BUILD_BLOCKED: other containers running' >&2; exit 1; }
exec 9>"$HOME/.orvano-devtools-test.lock"
flock -n 9
python3 scripts/devtools/resource_guard.py build
revision=$(git rev-parse HEAD)
app="orvano-devtools:app-$revision"
test_image="orvano-devtools:test-$revision"
if ! docker image inspect "$app" >/dev/null 2>&1; then
  docker build --label "org.opencontainers.image.revision=$revision" --label org.orvano.kind=app -t "$app" -f infra/preview.Dockerfile .
fi
base_id=$(docker image inspect --format '{{.Id}}' "$app")
[[ "$base_id" =~ ^sha256:[0-9a-f]{64}$ ]]
[[ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.orvano.kind"}}' "$base_id")" == "$revision app" ]]
if ! docker image inspect "$test_image" >/dev/null 2>&1; then
  docker build --build-arg "ORVANO_BASE_IMAGE=$app" --label "org.opencontainers.image.revision=$revision" --label org.orvano.kind=test --label "org.orvano.base-image=$base_id" -t "$test_image" -f infra/devtools/test.Dockerfile .
fi
[[ "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.orvano.base-image"}} {{index .Config.Labels "org.orvano.kind"}}' "$test_image")" == "$revision $base_id test" ]]
printf 'BUILD_OK revision=%s app=%s test=%s\n' "$revision" "$base_id" "$(docker image inspect --format '{{.Id}}' "$test_image")"
