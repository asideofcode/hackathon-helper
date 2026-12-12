#!/bin/bash
# Talk to the AutoCua cloud computer through an SSH tunnel.
#   ./ac.sh run "find the top story on Hacker News"   queue a task and wait for it
#   ./ac.sh status <id> | log <id> | screens <id> | list
set -euo pipefail
HOST="${AUTOCUA_HOST:?set AUTOCUA_HOST to the instance public IP}"
KEY="${AUTOCUA_SSH_KEY:-$HOME/.ssh/autocua-computer.pem}"
PORT="${AUTOCUA_LOCAL_PORT:-18080}"
MCP_PORT="${AUTOCUA_LOCAL_MCP_PORT:-18081}"
TOKEN="$(cat "$HOME/.autocua-cloud-token")"
API="http://127.0.0.1:$PORT"

ensure_tunnel() {
  if curl -fsS "$API/health" >/dev/null 2>&1 \
     && curl -fsS -o /dev/null --max-time 1 "http://127.0.0.1:$MCP_PORT/" 2>/dev/null; then
    # MCP answers something (even 404/401) if the tunnel + service are up.
    return 0
  fi
  pkill -f "[1]8080:127.0.0.1:8080" 2>/dev/null || true
  ssh -i "$KEY" -o StrictHostKeyChecking=accept-new -o ExitOnForwardFailure=yes \
      -f -N -L "$PORT:127.0.0.1:8080" -L "$MCP_PORT:127.0.0.1:8081" "ubuntu@$HOST"
}
ensure_tunnel
call() { curl -fsS -H "Authorization: Bearer $TOKEN" "$@"; }

case "${1:-}" in
  run)
    id=$(call -X POST "$API/tasks" -H 'Content-Type: application/json' \
         -d "$(jq -n --arg t "$2" --arg m "${AUTOCUA_MODE:-browser}" --arg model "${AUTOCUA_MODEL:-claude-opus-4.7}" \
               '{task:$t, mode:$m, model:$model}')" | jq -r .id)
    echo "task $id queued" >&2
    while :; do
      state=$(call "$API/tasks/$id" | jq -r .state)
      [[ "$state" == queued || "$state" == running ]] || break
      sleep 5
    done
    call "$API/tasks/$id" | jq .
    ;;
  status)  call "$API/tasks/$2" | jq . ;;
  log)     call "$API/tasks/$2/log?tail=${3:-200}" ;;
  list)    call "$API/tasks" | jq -r '.[] | "\(.id)  \(.state)  \(.task)"' ;;
  screens)
    out="${3:-./screens-$2}"; mkdir -p "$out"
    for f in $(call "$API/tasks/$2" | jq -r '.screens[]'); do
      call "$API/tasks/$2/screens/$f" -o "$out/$f"
    done
    echo "$out" ;;
  tunnel)
    echo "API:  $API"
    echo "MCP:  http://127.0.0.1:$MCP_PORT/mcp   (header: Authorization: Bearer \$(cat ~/.autocua-cloud-token))"
    echo "Live: $API/live?token=$(cat "$HOME/.autocua-cloud-view-token")" ;;
  *) sed -n '2,4p' "$0"; exit 1 ;;
esac
