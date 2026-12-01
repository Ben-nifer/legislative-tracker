-- ============================================================
-- Live-DB drift: objects that exist in the live Supabase project but that no
-- migration creates. `scripts/dev/local-db.sh reset` runs this (as
-- supabase_admin) BEFORE applying supabase/migrations/*.sql, so a fresh local
-- stack matches live. Do not "fix" old migrations for these; add them here.
-- Checked against live on 2026-12-01 (pg_extension, pg_type).
-- ============================================================

-- PostGIS lives in `extensions` live (026/027 call extensions.geometry and
-- unqualified ST_* through search_path).
create extension if not exists postgis with schema extensions;

-- notifications.type is an enum live; 018 does `alter type notification_type add value`.
-- Created with the base values; 018 adds the proposal_* ones.
do $$ begin
  create type public.notification_type as enum (
    'legislation_update', 'hearing_alert', 'bill_amendment',
    'comment_reply', 'comment_upvote', 'new_follower'
  );
exception when duplicate_object then null; end $$;
alter type public.notification_type owner to postgres;

-- Make extensions.* (vector, geometry, ST_*) resolvable for migrations that
-- rely on the hosted default search_path ("$user", public, extensions).
alter role postgres set search_path = "$user", public, extensions;
alter role authenticator set search_path = "$user", public, extensions;
alter role service_role set search_path = "$user", public, extensions;
alter role anon set search_path = "$user", public, extensions;
alter role authenticated set search_path = "$user", public, extensions;
