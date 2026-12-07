#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${SITES_ENV_READY:-}" != "1" ]]; then
  exec "${script_dir}/sites-env.sh" -- "$0" "$@"
fi

soil_fixture=false
if [[ "${1:-}" == "--soil-fixture" ]]; then
  soil_fixture=true
  shift
fi

if [[ "$#" -eq 0 ]]; then
  echo "usage: scripts/with-local-worker.sh [--soil-fixture] command [args...]" >&2
  exit 64
fi

worker_config="${SITES_PROJECT_ROOT}/dist/server/wrangler.json"
[[ -f "${worker_config}" ]] || {
  echo "Missing Worker configuration: dist/server/wrangler.json" >&2
  exit 66
}

port="$(node --input-type=module <<'NODE'
import { createServer } from "node:net";

const server = createServer();
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (typeof address === "string" || !address) process.exitCode = 1;
  else process.stdout.write(String(address.port));
  server.close();
});
NODE
)"

worker_url="http://127.0.0.1:${port}"
worker_state="$(mktemp -d "${TMPDIR}/smart-greenhouse-worker-state.XXXXXX")"
worker_log="${worker_state}/worker.log"
worker_pid=""

cleanup() {
  local status="$?"
  trap - EXIT INT TERM
  if [[ -n "${worker_pid}" ]] && kill -0 "${worker_pid}" 2>/dev/null; then
    kill "${worker_pid}" 2>/dev/null || true
    for _ in {1..20}; do
      kill -0 "${worker_pid}" 2>/dev/null || break
      sleep 0.1
    done
    kill -9 "${worker_pid}" 2>/dev/null || true
  fi
  rm -rf "${worker_state}"
  exit "${status}"
}
trap cleanup EXIT INT TERM

if [[ "${soil_fixture}" == "true" ]]; then
  cat "${SITES_PROJECT_ROOT}"/drizzle/*.sql "${SITES_PROJECT_ROOT}/tests/fixtures/local-soil-readings.sql" > "${worker_state}/soil-fixture.sql"
  "${SITES_PROJECT_ROOT}/node_modules/.bin/wrangler" d1 execute DB \
    --local --config "${worker_config}" --persist-to "${worker_state}" \
    --file "${worker_state}/soil-fixture.sql" > /dev/null
fi

worker_vars=()
if [[ "${SITES_READ_ONLY:-}" == "1" ]]; then
  worker_vars+=(--var GREENHOUSE_WEB_MODE:read-only --var GREENHOUSE_AUTH_MODE:cloudflare-access)
  worker_vars+=(--var CLOUDFLARE_ACCESS_TEAM_DOMAIN:https://qa.cloudflareaccess.com --var CLOUDFLARE_ACCESS_AUD:qa-local-audience)
fi

"${SITES_PROJECT_ROOT}/node_modules/.bin/wrangler" dev \
  ${worker_vars[@]+"${worker_vars[@]}"} \
  --local \
  --config "${worker_config}" \
  --cwd "${SITES_PROJECT_ROOT}/dist/server" \
  --ip 127.0.0.1 \
  --port "${port}" \
  --persist-to "${worker_state}" \
  --log-level error \
  --show-interactive-dev-session=false \
  >"${worker_log}" 2>&1 &
worker_pid="$!"

for _ in {1..120}; do
  if curl --silent --show-error --fail --output /dev/null "${worker_url}/" 2>/dev/null; then
    SITES_WORKER_URL="${worker_url}" "$@"
    exit "$?"
  fi
  if ! kill -0 "${worker_pid}" 2>/dev/null; then
    cat "${worker_log}" >&2
    echo "Local Wrangler worker exited before becoming ready." >&2
    exit 70
  fi
  sleep 0.25
done

cat "${worker_log}" >&2
echo "Timed out waiting for local Wrangler worker at ${worker_url}." >&2
exit 70
