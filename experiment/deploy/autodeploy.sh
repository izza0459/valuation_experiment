#!/bin/sh
# Runs on the EC2 every minute (axia-autodeploy.timer): when `main` on GitHub
# has a new commit, deploy it. Pull-based, so GitHub needs no way in: the
# server reads the repo with a read-only deploy key (ssh host "github-axia").
#
# A failed build or a site that doesn't come up healthy puts the previous
# code back. A `main` without experiment/deploy/ is never deployed.
#
# Staging runs this same script from its own folder and branch, with its own
# compose file and services (axia-staging-autodeploy.service sets the
# variables below; README "Staging"). Without them it deploys live as before.
set -eu

AXIA=${AXIA_DIR:-/home/ubuntu/axia}
REPO=$AXIA/repo
BRANCH=${AXIA_BRANCH:-main}
DEPLOYED=$AXIA/deployed-sha
# Staging: docker-compose.staging.yml, its two services, no Caddy of its own
# (live's Caddy routes to it), and its health checked through that cookie.
export COMPOSE_FILE="${AXIA_COMPOSE_FILE:-docker-compose.yml}"
SERVICES=${AXIA_SERVICES:-backend celery web}
RELOAD_CADDY=${AXIA_RELOAD_CADDY:-1}
COOKIE=${AXIA_HEALTH_COOKIE:-}
FILES="docker-compose.yml docker-compose.staging.yml Caddyfile backend-start.sh web.Dockerfile autodeploy.sh"
log() { echo "$(date -u +%FT%TZ) $*"; }

exec 9>"$AXIA/.autodeploy.lock"
flock -n 9 || exit 0  # the previous run is still deploying

if [ ! -d "$REPO" ]; then
  git clone -q --branch "$BRANCH" github-axia:bayutuae/bayut-axia.git "$REPO"
fi
git -C "$REPO" fetch -q origin "$BRANCH"
SHA=$(git -C "$REPO" rev-parse "origin/$BRANCH")
[ "$SHA" = "$(cat "$DEPLOYED" 2>/dev/null || true)" ] && exit 0

if ! git -C "$REPO" cat-file -e "$SHA:experiment/deploy/$COMPOSE_FILE" 2>/dev/null; then
  log "skip $SHA: no experiment/deploy/$COMPOSE_FILE on $BRANCH"
  exit 0
fi

log "deploying $SHA ($(git -C "$REPO" log -1 --format=%s "$SHA"))"
cd "$AXIA"
rm -rf app.new && mkdir app.new
git -C "$REPO" archive "$SHA:experiment" backend web | tar x -C app.new
for f in $FILES; do
  git -C "$REPO" show "$SHA:experiment/deploy/$f" > "$f.new" 2>/dev/null || rm -f "$f.new"
done
chmod +x autodeploy.sh.new
# A first deploy has no previous code to keep.
rm -rf app.prev
if [ -d app ]; then mv app app.prev; fi
mv app.new app
mkdir -p prev
for f in $FILES; do
  if [ -f "$f" ] && [ "$f" != autodeploy.sh ]; then cp "$f" prev/; fi
done
for f in $FILES; do
  if [ -f "$f.new" ]; then mv "$f.new" "$f"; fi
done

healthy() {
  for _ in $(seq 1 60); do
    curl -fsS -o /dev/null -H "Host: app.bayutaxia.com" -H "Cookie: $COOKIE" http://127.0.0.1/api/health/ \
      && curl -fsS -o /dev/null -H "Host: app.bayutaxia.com" -H "Cookie: $COOKIE" http://127.0.0.1/login && return 0
    sleep 5
  done
  return 1
}

reload_caddy() {
  [ "$RELOAD_CADDY" = 1 ] || return 0
  # The Caddyfile is mounted as a single file, and a new one is a new file
  # the running container can't see: a changed one needs a fresh container
  # (a second or two); an unchanged one only a reload.
  if cmp -s Caddyfile prev/Caddyfile; then
    docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
  else
    docker compose up -d --force-recreate --no-deps caddy
  fi
}

# shellcheck disable=SC2086 # SERVICES is a list
if docker compose up -d --build --no-deps $SERVICES && reload_caddy && healthy; then
  echo "$SHA" > "$DEPLOYED"
  docker image prune -f >/dev/null
  log "deployed $SHA"
else
  log "deploy of $SHA FAILED; rolling back"
  rm -rf app.failed && mv app app.failed
  if [ -d app.prev ]; then mv app.prev app; fi
  cp prev/* . 2>/dev/null || true
  # shellcheck disable=SC2086
  docker compose up -d --build --no-deps $SERVICES
  reload_caddy || true
  # Marked as handled so it isn't retried every minute; the previous code
  # stays live until the next commit to the branch.
  echo "$SHA" > "$DEPLOYED"
  exit 1
fi
