#!/bin/sh
# Tests the script of the promote workflow with a stand-in for docker: no registry is touched.
#   sh scripts/test-promote.sh
# Needs bash and jq.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir "$T/bin" "$T/reg"

# The shell script of the step, as it stands in the workflow.
awk '/- name: Move :stable to the release/ {step = 1}
	step && /^        run: \|/ {run = 1; next}
	run && /^          / {print substr($0, 11); next}
	run && !/^$/ {exit}
	run {print}' "$ROOT/.github/workflows/promote.yml" >"$T/promote.sh"

# docker: the registry is a directory with one file (the digest) per image:tag.
cat >"$T/bin/docker" <<'EOF'
#!/bin/sh
key() { echo "$1" | tr '/:' '__'; }
case "$1 $2 $3" in
"buildx imagetools inspect") [ -f "$REG/$(key "$4")" ] || exit 1; printf '{"digest":"%s"}\n' "$(cat "$REG/$(key "$4")")" ;;
"buildx imagetools create") echo "${6#*@}" >"$REG/$(key "$5")" ;;
*) echo "unexpected docker $*" >&2; exit 99 ;;
esac
EOF
chmod +x "$T/bin/docker"

APP=ghcr.io/o/inkroom
file() { echo "$T/reg/$(echo "$1" | tr '/:' '__')"; }
publish() { echo "$2" >"$(file "$1")"; }
tag() { cat "$(file "$1")" 2>/dev/null || echo none; }
promote() {
	PATH="$T/bin:$PATH" REG="$T/reg" IMAGE=$APP VERSION="$1" GITHUB_STEP_SUMMARY="$T/summary" \
		bash -e "$T/promote.sh" >"$T/out" 2>&1
}

failed=0
check() { # check <what> <expected> <got>
	if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected $2, got $3"; failed=1; fi
}

# A release from before the calculations: app and renderer, no calc image.
publish $APP:1.0.0 sha256:app1
publish $APP-renderer:1.0.0 sha256:ren1
publish $APP:stable sha256:app0
promote 1.0.0 && rc=0 || rc=$?
check "release without calc succeeds" 0 "$rc"
check "app moved" sha256:app1 "$(tag $APP:stable)"
check "old app kept" sha256:app0 "$(tag $APP:stable-previous)"
check "renderer moved" sha256:ren1 "$(tag $APP-renderer:stable)"
check "calc left alone" none "$(tag $APP-calc:stable)"

# The first release with calc: it gets :stable, and :stable-previous too, or a rollback with
# INKROOM_TAG=stable-previous could not pull the calc service of the compose file.
publish $APP:1.1.0 sha256:app2
publish $APP-renderer:1.1.0 sha256:ren2
publish $APP-calc:1.1.0 sha256:calc2
promote 1.1.0 && rc=0 || rc=$?
check "first release with calc succeeds" 0 "$rc"
check "calc moved" sha256:calc2 "$(tag $APP-calc:stable)"
check "calc has a stable-previous at once" sha256:calc2 "$(tag $APP-calc:stable-previous)"
check "old app kept" sha256:app1 "$(tag $APP:stable-previous)"

publish $APP:1.2.0 sha256:app3
publish $APP-renderer:1.2.0 sha256:ren3
publish $APP-calc:1.2.0 sha256:calc3
promote 1.2.0 && rc=0 || rc=$?
check "next release succeeds" 0 "$rc"
check "calc moved on" sha256:calc3 "$(tag $APP-calc:stable)"
check "old calc kept" sha256:calc2 "$(tag $APP-calc:stable-previous)"

promote 9.9.9 && rc=0 || rc=$?
check "unknown release fails" 1 "$rc"
check "unknown release moves nothing" sha256:app3 "$(tag $APP:stable)"

[ "$failed" = 0 ] || { echo "--- last output"; cat "$T/out"; exit 1; }
echo "all passed"
