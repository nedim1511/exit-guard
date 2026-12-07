#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/exitguards}"
BRANCH="${DEPLOY_BRANCH:-main}"
PM2_APP="${PM2_APP:-exitguards-backend}"
LOCK_FILE="/tmp/exitguards-deploy.lock"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "Another deployment is already in progress. Waiting..."
  flock 9
fi

install_if_changed() {
  local dir="$1"
  local stamp="$dir/node_modules/.deploy-lock.sha256"
  local current_hash
  current_hash="$(sha256sum "$dir/package-lock.json" | awk '{print $1}')"
  if [ ! -d "$dir/node_modules" ] || [ ! -f "$stamp" ] || [ "$(cat "$stamp")" != "$current_hash" ]; then
    echo "==> Installing dependencies in $dir..."
    (cd "$dir" && npm ci)
    echo "$current_hash" > "$stamp"
  else
    echo "==> Dependencies unchanged in $dir, skipping npm ci."
  fi
}

cd "$APP_DIR"

echo "==> Fetching latest $BRANCH from origin..."
git fetch origin "$BRANCH"
git reset --hard "origin/$BRANCH"
echo "==> Now at $(git rev-parse --short HEAD) ($(git log -1 --pretty=%s))"

# Backend install & build
echo "==> Building backend..."
install_if_changed "$APP_DIR/backend"
(cd "$APP_DIR/backend" && npm run build)

mkdir -p /var/log/pm2

if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
  echo "==> Reloading PM2 process $PM2_APP..."
  pm2 reload "$PM2_APP" --update-env
else
  echo "==> Starting PM2 process $PM2_APP..."
  pm2 start "$APP_DIR/deploy/ecosystem.config.cjs"
fi

# Verify backend health endpoint
echo "==> Verifying backend health..."
for i in 1 2 3 4 5; do
  if curl -fsS http://127.0.0.1:3101/health >/dev/null; then
    echo "==> Deploy succeeded and health check passed."
    exit 0
  fi
  sleep 1
done

echo "ERROR: Backend health check failed after deploy!" >&2
exit 1
