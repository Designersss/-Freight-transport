#!/usr/bin/env bash
# Real stage readiness and trusted ingress smoke; never mutates business data.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[[ "$(git remote get-url origin)" == https://github.com/Designersss/-Freight-transport.git ]]
[[ "$(docker info --format '{{json .SecurityOptions}}')" == *rootless* ]]
runtime=$(realpath ../orvano-rd08-runtime)
[[ "$runtime" == /srv/devtools/workspace/orvano-rd08-runtime ]]
expected=$(awk '$1 == "name:" {print $2}' "$runtime/compose.recovery.yml")
[[ "$expected" =~ ^orvano-rd08_postgres-recovered-[0-9]{8}$ ]]
for service in postgres seaweedfs mailpit api web admin worker bot; do
  name="orvano-rd08-$service-1"
  [[ "$(docker inspect "$name" --format '{{index .Config.Labels "com.docker.compose.project"}}:{{index .Config.Labels "com.docker.compose.service"}}')" == "orvano-rd08:$service" ]]
  [[ "$(docker inspect "$name" --format '{{.State.Running}}')" == true ]]
  if [[ "$service" != worker && "$service" != bot ]]; then
    [[ "$(docker inspect "$name" --format '{{.State.Health.Status}}')" == healthy ]]
    printf '%s healthy\n' "$service"
  else
    printf '%s running (no container healthcheck)\n' "$service"
  fi
done
[[ "$(docker inspect orvano-rd08-postgres-1 --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')" == "$expected" ]]
docker exec orvano-rd08-api-1 node -e '
async function verify() {
  const ready = await fetch("http://127.0.0.1:4000/api/v1/health/ready", { signal: AbortSignal.timeout(5000) });
  if (!ready.ok) throw new Error("API readiness failed");
  for (const [port, host] of [[14300, "dev.orvano.ru"], [14301, "dev-admin.orvano.ru"]]) {
    const url = `http://127.0.0.1:${port}/api/auth/get-session`;
    const direct = await fetch(url, { headers: { host }, signal: AbortSignal.timeout(5000) });
    const trusted = await fetch(url, { headers: { host, "x-movaro-proxy-ip": "127.0.0.1", "x-movaro-proxy-secret": process.env.AUTH_PROXY_SECRET, "x-forwarded-proto": "https" }, signal: AbortSignal.timeout(5000) });
    if (![403,404].includes(direct.status) || !trusted.ok || await trusted.json() !== null) throw new Error("Ingress trust check failed");
    console.log(host, "untrusted", direct.status, "trusted", trusted.status);
  }
  console.log("API readiness PASS");
}
verify().catch(() => { console.error("STAGING_SMOKE_FAILED"); process.exitCode = 1; });'
for host in dev.orvano.ru dev-admin.orvano.ru; do
  [[ "$(curl --silent --show-error --max-time 10 -o /dev/null -w '%{http_code}' "https://$host/")" == 401 ]]
  printf '%s HTTPS Basic Auth PASS\n' "$host"
done
printf 'STAGING_HEALTH_OK\n'
