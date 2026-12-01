#!/bin/sh
# Seeds a realistic month of demo lesson-calendar data on a TEST server (R-130), e.g. the one from
# .claude/skills/test-server: 4 weekly series, a few one-off lessons (one done, one cancelled)
# and a weekend unavailability, plus the student as a saved contact (R-123 suggestions).
# Run once against a fresh test database — it only adds data:
#   sh scripts/seed-calendar-demo.sh [base-url]
# Defaults: http://192.168.0.51:8099 with the seeded test accounts (test / test-user-1234, uczen / uczen-pass-1234).
set -eu

BASE=${1:-http://192.168.0.51:8099}
TEACHER_LOGIN=${TEACHER_LOGIN:-test@example.test}
TEACHER_PASS=${TEACHER_PASS:-test-user-1234}
STUDENT=${STUDENT:-uczen}
ZONE=Europe/Warsaw

JAR=$(mktemp)
trap 'rm -f "$JAR"' EXIT

api() { # api METHOD PATH [JSON]
	m=$1; p=$2; body=${3:-}
	if [ -n "$body" ]; then
		curl -sf -X "$m" "$BASE$p" -b "$JAR" -H 'Content-Type: application/json' -d "$body"
	else
		curl -sf -X "$m" "$BASE$p" -b "$JAR"
	fi
}

# Warsaw-local wall clock → UTC ISO for the one-off lessons.
iso() { TZ=$ZONE date -u -d "$1" +%Y-%m-%dT%H:%M:%SZ; }

curl -sf -X POST "$BASE/api/login" -H 'Content-Type: application/json' \
	-d "{\"login\":\"$TEACHER_LOGIN\",\"password\":\"$TEACHER_PASS\"}" -c "$JAR" > /dev/null
echo "logged in as $TEACHER_LOGIN on $BASE"

api POST /api/contacts "{\"login\":\"$STUDENT\"}" > /dev/null 2>&1 || echo "(contact $STUDENT already saved)"

MONDAY=$(TZ=$ZONE date -d "$(TZ=$ZONE date +%F) -$(( $(TZ=$ZONE date +%u) - 1 )) days" +%F)

series() { # series TITLE DAY(0=Mon) TIME MINUTES COUNT
	api POST /api/series "{\"title\":\"$1\",\"student\":\"$STUDENT\",\"start\":\"$MONDAY\",\"intervalWeeks\":1,\"slots\":[{\"day\":$2,\"time\":\"$3\",\"minutes\":$4}],\"count\":$5,\"zone\":\"$ZONE\"}" > /dev/null
	echo "series: $1 (day $2, $3, ${4}min x$5) from $MONDAY"
}

series "Matematyka" 0 "16:00" 60 8
series "Fizyka" 1 "17:30" 90 8
series "Angielski" 3 "18:00" 45 10
series "Chemia" 4 "15:00" 60 6

lesson() { # lesson TITLE "warsaw datetime start" "warsaw datetime end"
	api POST /api/lessons "{\"title\":\"$1\",\"student\":\"$STUDENT\",\"start\":\"$(iso "$2")\",\"end\":\"$(iso "$3")\"}"
}

lesson "Konsultacje online" "today 19:00" "today 19:30" > /dev/null && echo "one-off: Konsultacje online (today 19:00)"
lesson "Powtórka przed sprawdzianem" "tomorrow 12:00" "tomorrow 12:45" > /dev/null && echo "one-off: Powtórka (tomorrow 12:00)"
lesson "Omówienie zadania" "+2 days 17:00" "+2 days 17:45" > /dev/null && echo "one-off: Omówienie zadania (+2 days 17:00)"

# A past lesson marked done and one cancelled, so statuses are visible in the UI.
PAST=$(lesson "Zajęcia w zeszłym tygodniu" "-3 days 16:00" "-3 days 17:00")
PID=$(printf '%s' "$PAST" | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2)
api PATCH "/api/lessons/$PID" '{"status":"done"}' > /dev/null && echo "past lesson $PID marked done"
CANC=$(lesson "Odwołane zajęcia" "-1 days 18:00" "-1 days 19:00")
CID=$(printf '%s' "$CANC" | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2)
api PATCH "/api/lessons/$CID" '{"status":"cancelled"}' > /dev/null && echo "lesson $CID cancelled"

SAT=$(TZ=$ZONE date -d "saturday" +%F)
api POST /api/unavailability "{\"start\":\"$(iso "$SAT 10:00")\",\"end\":\"$(iso "$SAT 20:00")\",\"note\":\"weekend\"}" > /dev/null && echo "unavailability: $SAT 10:00–20:00 (weekend)"

echo "done — open $BASE/calendar"
