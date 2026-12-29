#!/usr/bin/env bash
# Applies every migration to a new, temporary Postgres and runs the pgTAP tests in it.
# Needs Postgres 15 or newer with pgTAP (Debian: postgresql-16 postgresql-16-pgtap). It listens on a
# socket in a temporary folder only, so it can't reach or be mistaken for a real database.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
bin=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
work=$(mktemp -d)
as() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
[ "$(id -u)" = 0 ] && chown postgres "$work"
trap 'as "$bin/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
as "$bin/initdb" -D "$work/data" -U postgres -A trust >/dev/null
as "$bin/pg_ctl" -D "$work/data" -w -l "$work/log" \
  -o "-c listen_addresses='' -c unix_socket_directories='$work'" start >/dev/null
sql() { "$bin/psql" -X -q -h "$work" -U postgres -v ON_ERROR_STOP=1 "$@"; }
sql -f "$root/supabase/tests/local/supabase-stand-in.sql"
state() {
  "$bin/pg_dump" -h "$work" -U postgres --schema-only --no-privileges postgres | grep -v '^\\\(un\)\?restrict'
}
failed=0
for file in "$root"/supabase/migrations/*.sql; do
  undo="$root/supabase/rollback/$(basename "$file")"
  if [ -f "$undo" ]; then
    state >"$work/before"
    sql -1 -f "$file"
    sql -1 -f "$undo"
    if state | diff "$work/before" - >"$work/diff"; then
      echo "$(basename "$file"): undone without a trace"
    else
      failed=1
      echo "$(basename "$file"): the rollback leaves differences"
      cat "$work/diff"
    fi
  fi
  sql -1 -f "$file"
done
sql -c "create extension pgtap with schema extensions; alter database postgres set search_path = public, extensions;"
for file in "$root"/supabase/tests/database/*.sql; do
  output=$(sql -At -f "$file" 2>&1) || failed=1
  passed=$(grep -c '^ok ' <<<"$output" || true)
  planned=$(sed -n 's/^1\.\.\([0-9]*\)$/\1/p' <<<"$output" | head -1)
  echo "$(basename "$file"): $passed of ${planned:-?} passed"
  if [ "$passed" != "$planned" ]; then
    failed=1
    grep -vE '^(ok |1\.\.)' <<<"$output" | head -40
  fi
done
exit $failed
