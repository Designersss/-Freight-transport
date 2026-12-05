#!/usr/bin/env bash
# Container entrypoint; consumes only the dedicated test runner env.
set -euo pipefail
[[ "${ORVANO_DEVTOOLS_TEST:-}" == 1 ]]
[[ "$(cat /sys/fs/cgroup/pids.max)" == 192 ]]
[[ "$(cat /sys/fs/cgroup/memory.max)" == 1610612736 ]]
[[ "$DATABASE_URL" == postgresql://freight:*@127.0.0.1:5432/freight\?* ]]
[[ "$S3_ENDPOINT" == http://127.0.0.1:8333 && "$S3_BUCKET" == orvano-devtools-test ]]
[[ "${AUTH_BROWSER_SMTP_PORT:-}" == 1025 && "${AUTH_BROWSER_MAILPIT_PORT:-}" == 8025 ]]
[[ -z "${SMTP_PASSWORD:-}${TELEGRAM_BOT_TOKEN:-}${AUTH_SECRET:-}${AUTH_ADMIN_SECRET:-}" ]]
base_url=$DATABASE_URL
url_for() {
  DB_NAME="$1" node -e 'const u=new URL(process.env.DATABASE_URL);u.pathname="/"+process.env.DB_NAME;console.log(u.href)'
}
migrate() {
  DATABASE_URL="$(url_for "$1")" pnpm db:deploy
  DATABASE_URL="$(url_for "$1")" pnpm db:status
}
case "${1:-}" in
  controlled)
    pnpm test:e2e
    ;;
  orders|auth)
    migrate freight_auth_browser
    export AUTH_BROWSER_DATABASE_URL="$(url_for freight_auth_browser)"
    args=()
    if [[ "$1" == orders ]]; then args=(--grep 'Independent order'); fi
    pnpm --filter @freight/e2e exec playwright test --config playwright.auth.config.ts "${args[@]}"
    ;;
  integration)
    migrate freight
    export TEST_DATABASE_URL="$base_url"
    pnpm test:integration
    # The API is local to the disconnected test network namespace.
    NODE_ENV=test LOG_LEVEL=silent AUTH_ENABLED=false API_HOST=127.0.0.1 API_PORT=4410 node apps/api/dist/main.js &
    pid=$!
    trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
    node -e 'async function run(){for(let i=0;i<30;i++){try{if((await fetch("http://127.0.0.1:4410/api/v1/health/ready",{signal:AbortSignal.timeout(1000)})).ok)return}catch{}await new Promise(r=>setTimeout(r,1000))}process.exitCode=1}run()'
    TEST_API_ORIGIN=http://127.0.0.1:4410 pnpm --filter @freight/client-api test:integration
    kill "$pid"; wait "$pid" || true
    trap - EXIT
    migrate freight_stack_smoke
    STACK_SMOKE=1 TEST_DATABASE_URL="$(url_for freight_stack_smoke)" pnpm test:stack
    ;;
  http)
    migrate freight_auth_compat
    migrate freight_auth_readiness
    export AUTH_COMPAT_DATABASE_URL="$(url_for freight_auth_compat)"
    export AUTH_READINESS_DATABASE_URL="$(url_for freight_auth_readiness)"
    node --test --test-concurrency=1 scripts/auth-compat/schema-readiness.test.mjs
    files=()
    for file in scripts/auth-compat/*.test.mjs; do
      [[ "$file" == */schema-readiness.test.mjs ]] || files+=("$file")
    done
    node --test --test-concurrency=1 "${files[@]}"
    ;;
  *) exit 2 ;;
esac
