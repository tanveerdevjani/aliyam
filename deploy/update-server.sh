#!/usr/bin/env bash
# Deploy the latest code to the Oracle VM (Ubuntu 24.04, Caddy serves HTTPS).
#   Usage: bash deploy/update-server.sh
# One-time setup is listed in deploy/caddy/aliyamtechnologies.Caddyfile and below.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/pos}"
API_PORT="${API_PORT:-4000}"
cd "$APP_DIR"

echo "==> Pulling latest code"
git pull --ff-only

echo "==> Installing dependencies"
npm ci

echo "==> Building shared packages, cloud-api and web POS"
npm run build --workspace=@yam/domain-core
npm run build --workspace=@yam/database-schema
npm run build --workspace=@yam/cloud-api
npm run build --workspace=@yam/web-pos

echo "==> Restarting cloud-api on 127.0.0.1:${API_PORT}"
if ! command -v pm2 >/dev/null 2>&1; then
  # One-time: sudo npm i -g pm2 && pm2 startup systemd -u ubuntu --hp /home/ubuntu  (run the printed command)
  sudo npm i -g pm2
fi
export PORT="$API_PORT"
export HOST="127.0.0.1"
export YAM_DATA_DIR="${YAM_DATA_DIR:-$APP_DIR/data}"
mkdir -p "$YAM_DATA_DIR"
if pm2 describe yam-cloud-api >/dev/null 2>&1; then
  pm2 restart yam-cloud-api --update-env
else
  pm2 start apps/cloud-api/dist/server.js --name yam-cloud-api --update-env
fi
pm2 save

echo "==> Validating and reloading Caddy (also serves frutara.in, so validate first)"
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy

echo "==> Done. Check on the VM: curl -s http://127.0.0.1:${API_PORT}/health"
echo "    Then open https://aliyamtechnologies.in and https://aliyamtechnologies.in/pos/superadmin"
