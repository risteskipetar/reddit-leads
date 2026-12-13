#!/bin/zsh
# Opens the leads dashboard, starting its server first if it isn't running.
#   ./open.sh            start if needed, open the browser
#   ./open.sh restart    stop the running server, start it again, open the browser
#   ./open.sh stop       stop the server
set -u
DIR=${0:A:h}
PORT=${LEADS_PORT:-43917}
URL="http://localhost:$PORT"

running() { curl -fs --max-time 1 "$URL/api/health" 2>/dev/null | grep -q '"app":"leads"'; }
stop() {
  local pids=$(lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null)
  [[ -n "$pids" ]] && kill $=pids && echo "Stopped the server on port $PORT."
}

case "${1:-}" in
  stop) stop; exit 0 ;;
  restart) stop; for i in {1..20}; do lsof -ti "tcp:$PORT" -sTCP:LISTEN >/dev/null 2>&1 || break; perl -e 'select(undef,undef,undef,0.25)'; done ;;
esac

if ! running; then
  if lsof -ti "tcp:$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $PORT is taken by another app. Start with LEADS_PORT=<free port> $0" >&2
    exit 1
  fi
  cd "$DIR"
  nohup node server.mjs >> "$DIR/server.log" 2>&1 &!
  for i in {1..40}; do running && break; perl -e 'select(undef,undef,undef,0.25)'; done
  if ! running; then
    echo "The server didn't start. Last lines of $DIR/server.log:" >&2
    tail -n 20 "$DIR/server.log" >&2
    exit 1
  fi
  echo "Started the server on $URL (log: $DIR/server.log)."
else
  echo "The server is already running on $URL."
fi

open "$URL"
