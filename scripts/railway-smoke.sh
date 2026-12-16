#!/bin/bash
# Build is separate: docker build -f railway/Dockerfile -t opengym-railway .
# Starts that image, checks /api/health, and creates a routine with COACH_API_TOKEN.
set -eu
set -o pipefail
IMAGE="${IMAGE:-opengym-railway}"
TOKEN="${TOKEN:-smoke-coach-token-0123456789abcdef}"
PORT="${PORT:-18080}"
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
DATA=$(mktemp -d)
cleanup() {
  docker rm -f opengym-railway-smoke >/dev/null 2>&1 || true
  rm -rf "$DATA"
}
trap cleanup EXIT

mkdir -p "$DATA"
cat > "$DATA/db.json" <<'EOF'
{"users":[{"id":"u1","name":"Smoke","created":"2026-01-01T00:00:00.000Z"}],"creds":[],"subs":[],"invites":[]}
EOF
cat > "$DATA/state-u1.json" <<'EOF'
{"unit":"kg","routines":[],"workouts":[],"week":{},"customEx":[],"_rev":1,"_wid":"w-smoke","_ts":1}
EOF

docker rm -f opengym-railway-smoke >/dev/null 2>&1 || true
docker run -d --name opengym-railway-smoke \
  -p "$PORT:8080" \
  -e PORT=8080 \
  -e DATA_DIR=/data \
  -e RP_ID=localhost \
  -e ORIGIN=http://localhost:8080 \
  -e COACH_API_TOKEN="$TOKEN" \
  -e CLOSED_SIGNUP=1 \
  -v "$DATA:/data" \
  "$IMAGE"

echo "waiting for /api/health"
ok=0
i=0
while [ "$i" -lt 40 ]; do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/tmp/opengym-health.json 2>/dev/null; then
    ok=1
    break
  fi
  i=$((i + 1))
  sleep 1
done
if [ "$ok" -ne 1 ]; then
  echo "health check failed" >&2
  docker logs opengym-railway-smoke >&2 || true
  exit 1
fi
echo "health: $(cat /tmp/opengym-health.json)"

echo "creating a routine"
curl -fsS -X POST "http://127.0.0.1:$PORT/api/coach/routines" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Smoke Push","exercises":[{"exercise":"0025","sets":3,"reps":8,"weight":60,"rest_sec":90,"note":"smoke"}]}' \
  | tee /tmp/opengym-routine.json
echo
grep -q '"saved":true' /tmp/opengym-routine.json
echo "routine created"
# The token must not show up in the container log.
if docker logs opengym-railway-smoke 2>&1 | grep -F "$TOKEN" >/dev/null; then
  echo "token was logged" >&2
  exit 1
fi
echo "token not in logs"
