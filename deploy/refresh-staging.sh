#!/bin/sh
# Staging only (ADR 0035): replaces staging's database with the newest copy of production's, taken
# from production's R2 bucket with a READ-ONLY key. For trying a release, above all a migration, on
# real data before it reaches production.
#   ./refresh-staging.sh
# Staging's own database is deleted (it is a copy anyway). Production is never written to: the
# PROD_R2_* key only reads, and staging's Litestream copies to staging's own bucket (R2_BUCKET).
# Recordings are not copied: the boards keep working, the old lesson videos are missing on staging.
set -eu

cd "$(dirname "$0")"

die() { echo "refresh-staging: $*" >&2; exit 1; }
# One key of .env. Not sourced: .env is Docker's format, not shell (a value with a space would run).
env_get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/^["'\'']//; s/["'\'']$//'; }
INKROOM_ENV=$(env_get INKROOM_ENV)
R2_BUCKET=$(env_get R2_BUCKET)
R2_ENDPOINT=$(env_get R2_ENDPOINT)
R2_ACCOUNT_ID=$(env_get R2_ACCOUNT_ID)
PROD_R2_BUCKET=$(env_get PROD_R2_BUCKET)
PROD_R2_ENDPOINT=$(env_get PROD_R2_ENDPOINT)
PROD_R2_ACCESS_KEY_ID=$(env_get PROD_R2_ACCESS_KEY_ID)
PROD_R2_SECRET_ACCESS_KEY=$(env_get PROD_R2_SECRET_ACCESS_KEY)

# The guards: this must never run on production, nor copy staging over production's backups.
[ "${INKROOM_ENV:-}" = "staging" ] || die "INKROOM_ENV=staging is not in .env: this is not staging, refusing"
[ -n "${PROD_R2_BUCKET:-}" ] && [ -n "${PROD_R2_ACCESS_KEY_ID:-}" ] && [ -n "${PROD_R2_SECRET_ACCESS_KEY:-}" ] ||
	die "set PROD_R2_BUCKET, PROD_R2_ACCESS_KEY_ID and PROD_R2_SECRET_ACCESS_KEY (read-only) in .env"
[ "${PROD_R2_BUCKET}" != "${R2_BUCKET:-}" ] || die "R2_BUCKET is production's bucket: staging would overwrite its backups"

[ -n "$PROD_R2_ENDPOINT" ] || PROD_R2_ENDPOINT=$R2_ENDPOINT
[ -n "$PROD_R2_ENDPOINT" ] || { [ -n "$R2_ACCOUNT_ID" ] || die "set R2_ACCOUNT_ID in .env"; PROD_R2_ENDPOINT=https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com; }

# Hold update.sh's lock to the end: a timer run in between would start the app on a half-swapped
# database (staging updates every 5 minutes).
exec 9>.update.lock
flock 9

echo "stopping the app and the copying on staging"
docker compose stop app litestream renderer 2>/dev/null || docker compose stop app litestream

docker compose run --rm shell sh -c '
	set -e
	rm -rf /data/inkroom.db /data/inkroom.db-wal /data/inkroom.db-shm /data/inkroom.db-litestream /data/inkroom.db.from-prod
'

echo "restoring the newest copy of production from $PROD_R2_BUCKET"
docker compose run --rm \
	-e R2_BUCKET="$PROD_R2_BUCKET" \
	-e R2_ENDPOINT="$PROD_R2_ENDPOINT" \
	-e R2_ACCESS_KEY_ID="$PROD_R2_ACCESS_KEY_ID" \
	-e R2_SECRET_ACCESS_KEY="$PROD_R2_SECRET_ACCESS_KEY" \
	litestream restore -config /etc/litestream.yml -o /data/inkroom.db.from-prod /data/inkroom.db

docker compose run --rm shell sh -c 'mv /data/inkroom.db.from-prod /data/inkroom.db'

# Litestream copies the new database to staging's own bucket; read its logs after the first refresh.
docker compose up -d
echo "staging now runs on production's data of $(date -u +%Y-%m-%dT%H:%MZ); check: docker compose logs --tail 20 app litestream"
