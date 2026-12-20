-- ============================================================================
-- LINE 連携: LINE の 1:1 トークから支出を追加する
-- ============================================================================
-- 流れ:
--   1. 設定画面で issue_line_link_code() を呼び、連携コード（8文字・10分有効）を発行
--   2. LINE で「連携 XXXXXXXX」と送る → webhook が link_line_account() で紐付け
--   3. 以降「1200 ランチ」と送ると add_expense_from_line() で支出を追加
--
-- link_line_account / add_expense_from_line / delete_expense_from_line は
-- LINE の webhook（サーバー）専用。service_role でのみ実行できる。
-- ============================================================================

-- ============= LINE アカウントとの紐付け =============
create table public.line_accounts (
  line_user_id text primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  linked_at timestamptz not null default now()
);

-- ============= 連携コード（使い捨て） =============
create table public.line_link_codes (
  code text primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);

alter table public.line_accounts enable row level security;
alter table public.line_link_codes enable row level security;

-- line_accounts: 自分の紐付けのみ閲覧・解除可
create policy "line_accounts_select_own" on public.line_accounts for select
  using (user_id = auth.uid());
create policy "line_accounts_delete_own" on public.line_accounts for delete
  using (user_id = auth.uid());

-- line_link_codes: ポリシーなし（RPC 経由でのみ操作する）

-- ============================================================================
-- 連携コード発行 RPC（ログイン中のユーザーが設定画面から呼ぶ）
-- ============================================================================
create or replace function public.issue_line_link_code()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  -- 読み間違えやすい 0/O/1/I を除いた 32 文字
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  -- gen_random_uuid() の完全にランダムなバイト位置（version/variant ビットを避ける）
  v_positions constant int[] := array[0, 1, 2, 3, 4, 5, 10, 11];
  v_bytes bytea;
  v_code text;
  v_pos int;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if public.user_couple_id() is null then
    raise exception 'Not in a couple';
  end if;

  delete from public.line_link_codes
    where user_id = auth.uid() or expires_at < now();

  loop
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    foreach v_pos in array v_positions loop
      v_code := v_code || substr(v_alphabet, 1 + get_byte(v_bytes, v_pos) % 32, 1);
    end loop;

    begin
      insert into public.line_link_codes (code, user_id, expires_at)
        values (v_code, auth.uid(), now() + interval '10 minutes');
      exit;
    exception when unique_violation then
      -- コードが衝突したら作り直す
    end;
  end loop;

  return v_code;
end;
$$;

-- ============================================================================
-- LINE アカウント紐付け RPC（webhook 専用）
-- コードが正しく期限内なら true。コードは一度使うと消える。
-- ============================================================================
create or replace function public.link_line_account(p_line_user_id text, p_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  delete from public.line_link_codes
    where code = upper(p_code) and expires_at > now()
    returning user_id into v_user_id;

  if v_user_id is null then
    return false;
  end if;

  -- 1 つの LINE アカウント ⇔ 1 人のユーザー。古い紐付けは置き換える。
  delete from public.line_accounts
    where line_user_id = p_line_user_id or user_id = v_user_id;

  insert into public.line_accounts (line_user_id, user_id)
    values (p_line_user_id, v_user_id);

  return true;
end;
$$;

-- ============================================================================
-- LINE からの支出追加 RPC（webhook 専用）
-- 日付は日本時間の今日。比率はデフォルト。
-- カテゴリ: メモに含まれるカテゴリ名（長い名前優先）→ p_category_hint → その他 → 先頭
-- ============================================================================
create or replace function public.add_expense_from_line(
  p_line_user_id text,
  p_amount integer,
  p_note text,
  p_category_hint text,
  p_by_partner boolean
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_couple_id uuid;
  v_payer_id uuid;
  v_payer_name text;
  v_category_id uuid;
  v_category_name text;
  v_expense_id uuid;
begin
  select user_id into v_user_id
    from public.line_accounts where line_user_id = p_line_user_id;
  if v_user_id is null then
    return json_build_object('status', 'not_linked');
  end if;

  select couple_id into v_couple_id
    from public.couple_members where user_id = v_user_id;
  if v_couple_id is null then
    return json_build_object('status', 'no_couple');
  end if;

  select user_id, display_name into v_payer_id, v_payer_name
    from public.couple_members
    where couple_id = v_couple_id
      and (user_id <> v_user_id) = p_by_partner;
  if v_payer_id is null then
    return json_build_object('status', 'no_partner');
  end if;

  select id, name into v_category_id, v_category_name
    from public.categories
    where couple_id = v_couple_id and not archived
    order by
      case
        when length(name) > 0 and strpos(p_note, name) > 0 then 0
        when name = p_category_hint then 1
        when name = 'その他' then 2
        else 3
      end,
      case when length(name) > 0 and strpos(p_note, name) > 0 then -length(name) else 0 end,
      sort_order
    limit 1;
  if v_category_id is null then
    return json_build_object('status', 'no_category');
  end if;

  insert into public.expenses
    (couple_id, date, category_id, amount, payer_user_id, note, created_by)
  values
    (v_couple_id, (now() at time zone 'Asia/Tokyo')::date, v_category_id,
     p_amount, v_payer_id, nullif(btrim(p_note), ''), v_user_id)
  returning id into v_expense_id;

  return json_build_object(
    'status', 'ok',
    'expense_id', v_expense_id,
    'category', v_category_name,
    'payer', v_payer_name
  );
end;
$$;

-- ============================================================================
-- LINE からの取り消し RPC（webhook 専用）
-- 自分が追加した支出だけ消せる。
-- ============================================================================
create or replace function public.delete_expense_from_line(
  p_line_user_id text,
  p_expense_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.expenses e
    using public.line_accounts la
    where la.line_user_id = p_line_user_id
      and e.id = p_expense_id
      and e.created_by = la.user_id;
  return found;
end;
$$;

-- webhook 専用の RPC は service_role 以外から実行させない
revoke execute on function public.link_line_account(text, text)
  from public, anon, authenticated;
revoke execute on function public.add_expense_from_line(text, integer, text, text, boolean)
  from public, anon, authenticated;
revoke execute on function public.delete_expense_from_line(text, uuid)
  from public, anon, authenticated;
grant execute on function public.link_line_account(text, text) to service_role;
grant execute on function public.add_expense_from_line(text, integer, text, text, boolean) to service_role;
grant execute on function public.delete_expense_from_line(text, uuid) to service_role;

-- PostgREST にスキーマ再読込を通知
notify pgrst, 'reload schema';
