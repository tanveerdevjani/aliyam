#!/usr/bin/env bash
# Deploy the latest code to the Oracle VM (Ubuntu 24.04, Caddy serves HTTPS).
#   Usage: bash deploy/update-server.sh
# One-time setup is listed in deploy/caddy/aliyamtechnologies.Caddyfile and below.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/pos}"
API_PORT="${API_PORT:-4000}"
cd "$APP_DIR"

# Customer data lives in $YAM_DATA_DIR, which git ignores. Copy it outside the project before every deploy.
export YAM_DATA_DIR="${YAM_DATA_DIR:-$APP_DIR/data}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/pos-backups}"
mkdir -p "$YAM_DATA_DIR" "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
if [ -n "$(ls -A "$YAM_DATA_DIR")" ]; then
  BACKUP_FILE="$BACKUP_DIR/data-$(date +%Y%m%d-%H%M%S).tar.gz"
  echo "==> Backing up data to $BACKUP_FILE"
  tar -czf "$BACKUP_FILE" -C "$YAM_DATA_DIR" .
  # Keep the 30 newest backups
  ls -1t "$BACKUP_DIR"/data-*.tar.gz | tail -n +31 | xargs -r rm --
else
  echo "==> No data to back up yet"
fi

echo "==> Pulling latest code"
git pull --ff-only

echo "==> Installing dependencies"
npm ci

echo "==> Building shared packages, cloud-api and web POS"
npm run build --workspace=@yam/domain-core
npm run build --workspace=@yam/database-schema
npm run build --workspace=@yam/cloud-api
npm run build --workspace=@yam/web-pos
npm run build --workspace=@yam/anf-industries

echo "==> Restarting cloud-api on 127.0.0.1:${API_PORT}"
if ! command -v pm2 >/dev/null 2>&1; then
  # One-time: sudo npm i -g pm2 && pm2 startup systemd -u ubuntu --hp /home/ubuntu  (run the printed command)
  sudo npm i -g pm2
fi
export PORT="$API_PORT"
export HOST="127.0.0.1"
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
echo "    ANF Industries: https://aliyamtechnologies.in/apps/anfindustries/"
