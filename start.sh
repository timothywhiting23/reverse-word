#!/usr/bin/env bash
# Start Reverse It (:8972) detached, only if nothing is listening on the port yet.
# Writes data/server.pid (the node PID itself) so a deliberate restart can verify
# the PID it kills via /proc/<pid>/cwd.
set -u
PORT=8972
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && exec 3<&- && return 0; return 1; }

if port_open "$PORT"; then
  echo "[reverse-it] already listening on :$PORT"
  exit 0
fi

mkdir -p "$APP_DIR/data"
cd "$APP_DIR" || exit 1
setsid nohup env REVERSE_PORT="$PORT" node server.mjs </dev/null >>"$APP_DIR/data/server.log" 2>&1 &
NODE_PID=$!
echo "$NODE_PID" > "$APP_DIR/data/server.pid"

for _ in $(seq 1 40); do
  sleep 0.25
  if port_open "$PORT"; then
    echo "[reverse-it] started on :$PORT (pid $NODE_PID)"
    exit 0
  fi
done

echo "[reverse-it] ERROR: did not start on :$PORT (see $APP_DIR/data/server.log)"
exit 1
