-- ============================================================================
-- ローカル検証用スタブ: Supabase の auth スキーマを最小限模倣する。
-- 本番 Supabase では auth スキーマが既に存在するため、これは適用しない。
-- run_tests.sh からのみ使われる。
-- ============================================================================

-- gen_random_uuid() は PostgreSQL 13 以降の本体機能なので pgcrypto は不要

create schema if not exists auth;

-- Supabase の API ロール（ロールはクラスタ共通なので、無いときだけ作る）
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique
);

-- セッション変数 app.current_user_id を auth.uid() の戻り値として使う
create or replace function auth.uid()
returns uuid
language plpgsql
stable
as $$
begin
  return nullif(current_setting('app.current_user_id', true), '')::uuid;
exception when others then
  return null;
end;
$$;
