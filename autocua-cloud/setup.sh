#!/bin/bash
# First-boot provisioning for the AutoCua cloud computer (Ubuntu 24.04, x86_64).
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y curl wget ca-certificates unzip jq fonts-liberation fonts-noto-color-emoji

wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
apt-get install -y /tmp/chrome.deb

id autocua >/dev/null 2>&1 || useradd -m -s /bin/bash autocua
sudo -u autocua -H bash -c 'curl -LsSf https://astral.sh/uv/install.sh | sh'
sudo -u autocua -H bash -c '
  ~/.local/bin/uv venv --python 3.12 ~/venv
  ~/.local/bin/uv pip install --python ~/venv/bin/python \
    AutoCua aws-bedrock-token-generator boto3 fastapi "uvicorn[standard]"
  mkdir -p ~/work ~/tasks
'

touch /var/lib/cloud/instance/autocua-ready
