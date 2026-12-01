-- ============================================================
-- Live-DB drift applied AFTER the migrations (local-db.sh reset).
-- Columns/constraints that differ live from what supabase/migrations builds,
-- found by diffing information_schema.columns (2026-12-01). Only what the app
-- or the seed needs is mirrored here; the full list is in docs/engineering/LOCAL_DEV.md.
-- ============================================================

-- legislatures.level is 'municipal' for NYC Council live (001's check says 'city')
alter table legislatures drop constraint if exists legislatures_level_check;
alter table legislatures add constraint legislatures_level_check
  check (level in ('city', 'municipal', 'state', 'federal'));

-- legislation.type is a nullable enum live (Land Use items have no type)
alter table legislation alter column type drop not null;

-- committees carry slug + legistar_body_id live (001 has legistar_id)
alter table committees add column if not exists slug text;
alter table committees add column if not exists legistar_body_id integer;

-- topics.created_at exists live
alter table topics add column if not exists created_at timestamptz default now();
create unique index if not exists committees_legistar_body_id_key on committees (legistar_body_id);
