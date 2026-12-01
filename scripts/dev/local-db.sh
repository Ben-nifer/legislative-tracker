#!/usr/bin/env bash
# Local Supabase harness (docs/engineering/LOCAL_DEV.md).
#
#   scripts/dev/local-db.sh reset            wipe public, apply drift.sql + every migration in order
#   scripts/dev/local-db.sh verify FILE...   apply FILEs inside BEGIN … ROLLBACK (proves they apply; changes nothing)
#   scripts/dev/local-db.sh seed             load supabase/seed/*.sql (real live-data sample, no user data)
#   scripts/dev/local-db.sh env              print .env lines for the local stack
#   scripts/dev/local-db.sh psql [ARGS]      open psql on the local DB
#   scripts/dev/local-db.sh status           migrations applied + row counts of the main tables
#
# Talks to the DB with the host `psql` when LOCAL_DB_URL is reachable, else
# through `docker exec` into $LOCAL_DB_CONTAINER. Never points at the live DB:
# it refuses any URL whose host isn't 127.0.0.1/localhost.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIGRATIONS_DIR="$ROOT/supabase/migrations"
SEED_DIR="$ROOT/supabase/seed"
DRIFT_SQL="$ROOT/scripts/dev/drift.sql"
# Data migrations newer than the seed's live slice (2026-12-01): re-applied after every seed,
# in order. The seed deletes and reloads legislatures/legislators/sources, which would
# otherwise drop 028's state + federal representatives and 029's sources.
SEED_REAPPLY="028_state_federal_representatives.sql 029_state_federal_sources.sql 031_topic_list_2026_12.sql"

LOCAL_DB_URL="${LOCAL_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
LOCAL_DB_CONTAINER="${LOCAL_DB_CONTAINER:-supabase_db_sbstack}"
LOCAL_API_URL="${LOCAL_API_URL:-http://127.0.0.1:54321}"
# Directory where `supabase start` was run (for `supabase status`); optional
LOCAL_STACK_DIR="${LOCAL_STACK_DIR:-}"

case "$LOCAL_DB_URL" in
  *@127.0.0.1:*|*@localhost:*) ;;
  *) echo "Refusing: LOCAL_DB_URL must point at 127.0.0.1/localhost (got a remote host)" >&2; exit 2 ;;
esac

# psql as a role: postgres (what migrations run as on hosted Supabase) or supabase_admin (drift: extensions)
run_psql() {
  local role="$1"; shift
  if command -v psql >/dev/null 2>&1 && PGCONNECT_TIMEOUT=3 psql "$LOCAL_DB_URL" -Atqc 'select 1' >/dev/null 2>&1; then
    local url="$LOCAL_DB_URL"
    if [ "$role" = "supabase_admin" ]; then url="${LOCAL_DB_URL/postgres:postgres@/supabase_admin:postgres@}"; fi
    PGOPTIONS='-c client_min_messages=warning' psql "$url" -X -q -v ON_ERROR_STOP=1 "$@"
  else
    docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$LOCAL_DB_CONTAINER" psql -U "$role" -d postgres -X -q -v ON_ERROR_STOP=1 "$@"
  fi
}

cmd_reset() {
  echo "▸ Wiping schema public (keeps the schema, its grants and default privileges)"
  run_psql supabase_admin <<'SQL'
do $$
declare r record;
begin
  -- Triggers on auth.users that call public functions go with the functions (cascade)
  for r in select format('drop view if exists public.%I cascade', viewname) s from pg_views where schemaname = 'public' loop execute r.s; end loop;
  for r in select format('drop materialized view if exists public.%I cascade', matviewname) s from pg_matviews where schemaname = 'public' loop execute r.s; end loop;
  for r in select format('drop table if exists public.%I cascade', tablename) s from pg_tables where schemaname = 'public' loop execute r.s; end loop;
  for r in select format('drop function if exists %s cascade', p.oid::regprocedure) s
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           left join pg_depend d on d.objid = p.oid and d.deptype = 'e'
           where n.nspname = 'public' and d.objid is null loop execute r.s; end loop;
  for r in select format('drop type if exists public.%I cascade', t.typname) s
           from pg_type t join pg_namespace n on n.oid = t.typnamespace
           left join pg_depend d on d.objid = t.oid and d.deptype = 'e'
           where n.nspname = 'public' and t.typtype in ('e', 'c', 'd') and d.objid is null
             and not exists (select 1 from pg_class c where c.reltype = t.oid) loop execute r.s; end loop;
  for r in select format('drop sequence if exists public.%I cascade', sequencename) s from pg_sequences where schemaname = 'public' loop execute r.s; end loop;
end $$;
-- PostGIS installed anywhere but `extensions` (an earlier attempt) is dropped and recreated by drift.sql
do $$ begin
  if exists (select 1 from pg_extension where extname = 'postgis' and extnamespace <> 'extensions'::regnamespace) then
    drop extension postgis cascade;
  end if;
end $$;
truncate auth.users cascade;
-- Storage objects that migrations create (010 feedback bucket + its policies)
do $$
declare r record;
begin
  for r in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' loop
    execute format('drop policy if exists %I on storage.objects', r.policyname);
  end loop;
end $$;
set storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'feedback-media';
delete from storage.buckets where id = 'feedback-media';
SQL
  echo "▸ Drift objects (scripts/dev/drift.sql)"
  run_psql supabase_admin < "$DRIFT_SQL"
  apply_migrations
  echo "▸ Post-migration drift (scripts/dev/drift-post.sql)"
  run_psql postgres < "$ROOT/scripts/dev/drift-post.sql"
  run_psql postgres -c "notify pgrst, 'reload schema'" >/dev/null
}

# A migration as applied locally. One known rewrite: 002 uses `create policy if not
# exists`, which Postgres has never accepted (live got the policy by hand). It
# becomes drop-if-exists + create. Everything else is applied verbatim.
migration_sql() {
  perl -0pe 's/create policy if not exists ("[^"]+")\s+on\s+(\S+)/drop policy if exists $1 on $2;\ncreate policy $1 on $2/gi' "$1"
}

apply_migrations() {
  local n=0 f
  for f in $(ls "$MIGRATIONS_DIR"/*.sql | sort); do
    if migration_sql "$f" | run_psql postgres --single-transaction >/dev/null 2>"$ROOT/.local-db-error.log"; then
      printf '  ✓ %s\n' "$(basename "$f")"
      n=$((n + 1))
    else
      printf '  ✗ %s\n' "$(basename "$f")"
      sed 's/^/      /' "$ROOT/.local-db-error.log" >&2
      rm -f "$ROOT/.local-db-error.log"
      echo "Stopped: fix the migration (or add missing live drift to scripts/dev/drift.sql) and re-run reset." >&2
      exit 1
    fi
  done
  rm -f "$ROOT/.local-db-error.log"
  run_psql postgres -c "notify pgrst, 'reload schema'" >/dev/null
  echo "▸ $n migrations applied"
}

cmd_verify() {
  [ "$#" -gt 0 ] || { echo "usage: local-db.sh verify FILE..." >&2; exit 2; }
  local f status=0
  for f in "$@"; do
    [ -f "$f" ] || { echo "No such file: $f" >&2; exit 2; }
    # Everything in one transaction that is always rolled back
    if { echo 'begin;'; cat "$f"; echo; echo 'rollback;'; } | run_psql postgres >/dev/null 2>"$ROOT/.local-db-error.log"; then
      printf '  ✓ %s applies (rolled back)\n' "$(basename "$f")"
    else
      printf '  ✗ %s\n' "$(basename "$f")"
      sed 's/^/      /' "$ROOT/.local-db-error.log" >&2
      status=1
    fi
  done
  rm -f "$ROOT/.local-db-error.log"
  return $status
}

cmd_seed() {
  # Seed files replace their tables' rows (delete-then-insert), so re-running is safe.
  # They run as supabase_admin: session_replication_role = replica needs superuser.
  local f
  for f in $(ls "$SEED_DIR"/*.sql "$SEED_DIR"/*.sql.gz 2>/dev/null | sort); do
    case "$f" in
      *.gz) gunzip -c "$f" | run_psql supabase_admin --single-transaction >/dev/null ;;
      *) run_psql supabase_admin --single-transaction < "$f" >/dev/null ;;
    esac
    printf '  ✓ %s\n' "$(basename "$f")"
  done
  # The seed is a live slice taken before these data migrations; re-apply them (they're re-runnable)
  for f in $SEED_REAPPLY; do
    if [ -f "$MIGRATIONS_DIR/$f" ]; then
      migration_sql "$MIGRATIONS_DIR/$f" | run_psql postgres --single-transaction >/dev/null
      printf '  ✓ re-applied %s\n' "$f"
    fi
  done
  run_psql postgres -c "notify pgrst, 'reload schema'" >/dev/null
  echo "▸ Seeded. Next: npm run rank:local (fills item_importance + widget_cache)"
}

local_keys() {
  # Prefer the CLI (exact keys for this stack); fall back to the well-known local demo keys
  if [ -n "$LOCAL_STACK_DIR" ] && (cd "$LOCAL_STACK_DIR" && timeout 60 npx --yes supabase@2 status -o env >/tmp/.sb-status.$$ 2>/dev/null); then
    ANON_KEY=$(sed -n 's/^ANON_KEY="\(.*\)"$/\1/p' /tmp/.sb-status.$$)
    SERVICE_ROLE_KEY=$(sed -n 's/^SERVICE_ROLE_KEY="\(.*\)"$/\1/p' /tmp/.sb-status.$$)
    rm -f /tmp/.sb-status.$$
  fi
  # Supabase CLI demo keys (public, identical on every local stack; NOT secrets)
  ANON_KEY="${ANON_KEY:-eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0}"
  SERVICE_ROLE_KEY="${SERVICE_ROLE_KEY:-eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU}"
}

cmd_env() {
  local_keys
  cat <<ENV
# Local Supabase stack (scripts/dev/local-db.sh env). Demo keys, not secrets. Never commit .env files.
NEXT_PUBLIC_SUPABASE_URL=$LOCAL_API_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
DATABASE_URL=$LOCAL_DB_URL
NEXT_PUBLIC_FLAG_NEW_ONBOARDING=true
NEXT_PUBLIC_FLAG_STEP_POLITICIANS=true
NEXT_PUBLIC_FLAG_STEP_INTERESTS=true
CRON_SECRET=local-cron-secret
ENV
}

cmd_status() {
  run_psql postgres -c "
    select relname as table, n_live_tup as rows from pg_stat_user_tables
    where schemaname = 'public' and relname in ('content_items','content_embeddings','topic_embeddings','interest_phrases',
      'item_importance','widget_cache','legislation','legislators','places','neighborhoods','topics','ranking_config')
    order by relname" -P pager=off
}

sub="${1:-}"; shift || true
case "$sub" in
  reset) cmd_reset ;;
  verify) cmd_verify "$@" ;;
  seed) cmd_seed ;;
  env) cmd_env ;;
  status) cmd_status ;;
  psql) run_psql postgres "$@" ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
