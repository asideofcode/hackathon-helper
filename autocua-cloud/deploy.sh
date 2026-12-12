#!/bin/bash
# Copy the task API and MCP server onto the instance and (re)start them as systemd services.
# Usage: ./deploy.sh <public-ip>
set -euo pipefail
HOST="$1"
KEY="${AUTOCUA_SSH_KEY:-$HOME/.ssh/autocua-computer.pem}"
TOKEN_FILE="$HOME/.autocua-cloud-token"
VIEW_TOKEN_FILE="$HOME/.autocua-cloud-view-token"
DIR="$(cd "$(dirname "$0")" && pwd)"
SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "ubuntu@$HOST")

[ -f "$TOKEN_FILE" ] || (umask 077; openssl rand -hex 24 > "$TOKEN_FILE")
[ -f "$VIEW_TOKEN_FILE" ] || (umask 077; openssl rand -hex 16 > "$VIEW_TOKEN_FILE")

PUBLIC_URL="${AUTOCUA_PUBLIC_URL:-http://$HOST:8080}"
scp -i "$KEY" -o StrictHostKeyChecking=accept-new \
  "$DIR/server.py" "$DIR/runner.py" "$DIR/cdp.py" "$DIR/mcp_server.py" "ubuntu@$HOST:/tmp/"
"${SSH[@]}" "sudo bash -s" <<EOF
set -euo pipefail
test -f /var/lib/cloud/instance/autocua-ready || { echo "first-boot setup not finished yet"; exit 1; }
install -o autocua -g autocua -m 644 /tmp/server.py /tmp/runner.py /tmp/cdp.py /tmp/mcp_server.py /home/autocua/
sudo -u autocua -H bash -c 'cd /home/autocua && HOME=/home/autocua /home/autocua/.local/bin/uv pip install -q --python /home/autocua/venv/bin/python "mcp>=1.10,<2" httpx websockets Pillow'
umask 077
cat > /etc/autocua-server.env <<ENV
AUTOCUA_SERVER_TOKEN=$(cat "$TOKEN_FILE")
AUTOCUA_VIEW_TOKEN=$(cat "$VIEW_TOKEN_FILE")
AUTOCUA_PUBLIC_URL=$PUBLIC_URL
AUTOCUA_MCP_HOST=0.0.0.0
AUTOCUA_MCP_PORT=8081
AWS_BEDROCK_REGION=eu-west-2
AWS_REGION=eu-west-2
ENV
cat > /etc/systemd/system/autocua-server.service <<UNIT
[Unit]
Description=AutoCua task API
After=network-online.target

[Service]
User=autocua
WorkingDirectory=/home/autocua
EnvironmentFile=/etc/autocua-server.env
ExecStart=/home/autocua/venv/bin/uvicorn server:app --host 0.0.0.0 --port 8080
Restart=on-failure

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/autocua-mcp.service <<UNIT
[Unit]
Description=AutoCua MCP server
After=autocua-server.service

[Service]
User=autocua
WorkingDirectory=/home/autocua
EnvironmentFile=/etc/autocua-server.env
ExecStart=/home/autocua/venv/bin/python mcp_server.py
Restart=on-failure

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q autocua-server autocua-mcp
systemctl restart autocua-server autocua-mcp
sleep 3
curl -fsS http://127.0.0.1:8080/health; echo
systemctl is-active autocua-mcp
EOF
