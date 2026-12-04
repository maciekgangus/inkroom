#!/bin/sh
# Runs the iPad tests in WebKit. Playwright's WebKit does not run on Fedora, so the tests run in
# Playwright's own container (podman) against a server started here (ADR 0012).
set -eu
cd "$(dirname "$0")/.."
PORT=8199
IMAGE=mcr.microsoft.com/playwright:v$(node -p "require('@playwright/test/package.json').version")-noble

npm run build --silent
DATA_DIR=$(mktemp -d)
(cd ../server && go build -o "$DATA_DIR/server" ./cmd/server)
DATA_DIR="$DATA_DIR" PORT=$PORT BIND_ADDR=127.0.0.1:$PORT STATIC_DIR=../web/dist \
	ADMIN_DEV_OPEN=1 IMAGE_UPLOADS_PER_IP=100000 WS_CONNS_PER_IP=100000 BOARDS_PER_ACCOUNT=100000 SEED_USER_EMAIL=e2e@example.test SEED_USER_PASSWORD=e2e-pass-12345 "$DATA_DIR/server" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; rm -rf "$DATA_DIR"' EXIT
for _ in $(seq 1 60); do
	curl -fs "http://localhost:$PORT/healthz" >/dev/null && break
	sleep 1
done

if docker info >/dev/null 2>&1; then
	RUNNER=docker
	MOUNT="$PWD:/work"
elif command -v podman >/dev/null 2>&1; then
	RUNNER=podman
	MOUNT="$PWD:/work:Z"
else
	echo "neither docker nor podman is available" >&2
	exit 1
fi

"$RUNNER" run --rm --network host --ipc host -v "$MOUNT" -w /work \
	-e E2E_ENGINE=webkit -e E2E_BASE_URL="http://localhost:$PORT" \
	"$IMAGE" npx playwright test -c e2e/playwright.config.ts "$@"
