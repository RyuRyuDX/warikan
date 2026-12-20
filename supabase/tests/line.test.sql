-- ============================================================================
-- E2E test: LINE 連携 RPC
-- (issue_line_link_code / link_line_account / add_expense_from_line / delete_expense_from_line)
-- 実行方法: supabase/tests/run_tests.sh
-- ============================================================================
\set ON_ERROR_STOP on

truncate public.line_accounts, public.line_link_codes, public.couple_members,
         public.categories, public.expenses, public.settlements, public.couples
         restart identity cascade;
delete from auth.users;

-- オーナー + パートナーのペアと、ひとりだけのユーザーを用意する
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'partner@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'solo@example.com');

set app.current_user_id = '11111111-1111-1111-1111-111111111111';
select public.create_couple('オーナー') as couple_id \gset
select invite_token from public.couples where id = :'couple_id' \gset
set app.current_user_id = '22222222-2222-2222-2222-222222222222';
select public.join_couple(:'invite_token'::uuid, 'パートナー') \gset

\echo '--- Test 1: 連携コードの発行（8文字・再発行で前のコードは消える） ---'

set app.current_user_id = '11111111-1111-1111-1111-111111111111';
select public.issue_line_link_code() as old_code \gset
select public.issue_line_link_code() as owner_code \gset

do $$
declare v_count int; v_code text;
begin
  select count(*), max(code) into v_count, v_code from public.line_link_codes
    where user_id = '11111111-1111-1111-1111-111111111111';
  if v_count <> 1 then
    raise exception 'TEST FAILED: 連携コードが % 件ある（1 件のはず）', v_count;
  end if;
  if v_code !~ '^[A-HJ-NP-Z2-9]{8}$' then
    raise exception 'TEST FAILED: 連携コードの形式が不正: %', v_code;
  end if;
  raise notice 'TEST OK: 連携コード % が発行され、前のコードは消えた', v_code;
end $$;

\echo '--- Test 2: ペア未登録のユーザーは連携コードを発行できない ---'

set app.current_user_id = '33333333-3333-3333-3333-333333333333';
do $$
begin
  perform public.issue_line_link_code();
  raise exception 'TEST FAILED: ペア未登録で発行できた';
exception when others then
  if sqlerrm like '%Not in a couple%' then
    raise notice 'TEST OK: 期待通りの例外: %', sqlerrm;
  else
    raise;
  end if;
end $$;

\echo '--- Test 3: 間違ったコード・再発行前のコードでは連携できない ---'

do $$
begin
  if public.link_line_account('U_owner', 'ZZZZZZZZ') then
    raise exception 'TEST FAILED: 間違ったコードで連携できた';
  end if;
  raise notice 'TEST OK: 間違ったコードは拒否された';
end $$;

select public.link_line_account('U_owner', :'old_code') as linked_with_old \gset
\if :linked_with_old
  \echo 'TEST FAILED: 再発行前のコードで連携できた'
  select 1 / 0;
\else
  \echo 'TEST OK: 再発行前のコードは拒否された'
\endif

\echo '--- Test 4: 正しいコードで連携できる（小文字でも可）。コードは使い捨て ---'

select public.link_line_account('U_owner', lower(:'owner_code')) as linked \gset
\if :linked
  \echo 'TEST OK: 正しいコードで連携できた'
\else
  \echo 'TEST FAILED: 正しいコードで連携できない'
  select 1 / 0;
\endif

select public.link_line_account('U_other', :'owner_code') as reused \gset
\if :reused
  \echo 'TEST FAILED: 使用済みのコードで別の LINE が連携できた'
  select 1 / 0;
\else
  \echo 'TEST OK: 使用済みのコードは拒否された'
\endif

do $$
begin
  if not exists (select 1 from public.line_accounts
                 where line_user_id = 'U_owner'
                   and user_id = '11111111-1111-1111-1111-111111111111') then
    raise exception 'TEST FAILED: line_accounts に紐付けが無い';
  end if;
  raise notice 'TEST OK: line_accounts に紐付けが保存された';
end $$;

\echo '--- Test 5: 期限切れのコードでは連携できない ---'

set app.current_user_id = '22222222-2222-2222-2222-222222222222';
select public.issue_line_link_code() as expired_code \gset
update public.line_link_codes set expires_at = now() - interval '1 second'
  where code = :'expired_code';

select public.link_line_account('U_partner', :'expired_code') as linked_expired \gset
\if :linked_expired
  \echo 'TEST FAILED: 期限切れのコードで連携できた'
  select 1 / 0;
\else
  \echo 'TEST OK: 期限切れのコードは拒否された'
\endif

\echo '--- Test 6: 連携していない LINE からは追加できない ---'

do $$
begin
  if public.add_expense_from_line('U_unknown', 1200, 'ランチ', '外食', false) ->> 'status'
     <> 'not_linked' then
    raise exception 'TEST FAILED: 未連携なのに not_linked にならない';
  end if;
  raise notice 'TEST OK: 未連携は not_linked';
end $$;

\echo '--- Test 7: 送った人が払った支出として、今日の日付・ヒントのカテゴリで追加される ---'

do $$
declare v_result json; v_row public.expenses;
begin
  v_result := public.add_expense_from_line('U_owner', 1200, ' ランチ ', '外食', false);
  if v_result ->> 'status' <> 'ok' then
    raise exception 'TEST FAILED: status = %', v_result ->> 'status';
  end if;
  select * into v_row from public.expenses where id = (v_result ->> 'expense_id')::uuid;
  if v_row.amount <> 1200
     or v_row.note <> 'ランチ'
     or v_row.payer_user_id <> '11111111-1111-1111-1111-111111111111'
     or v_row.created_by <> '11111111-1111-1111-1111-111111111111'
     or v_row.date <> (now() at time zone 'Asia/Tokyo')::date
     or v_row.ratio_override is not null
     or (select name from public.categories where id = v_row.category_id) <> '外食'
     or v_result ->> 'category' <> '外食'
     or v_result ->> 'payer' <> 'オーナー' then
    raise exception 'TEST FAILED: 追加された支出が想定と違う: % / %', row_to_json(v_row), v_result;
  end if;
  raise notice 'TEST OK: %', v_result;
end $$;

\echo '--- Test 8: カテゴリの決め方（メモ内のカテゴリ名 > ヒント > その他） ---'

set app.current_user_id = '11111111-1111-1111-1111-111111111111';
insert into public.categories (couple_id, name, sort_order)
  values (:'couple_id', '食費まとめ買い', 7);

do $$
declare v_cases text[][] := array[
  -- メモ, ヒント, 期待するカテゴリ
  array['日用品 洗剤', '',     '日用品'],
  array['外食 ランチ', '食費', '外食'],
  array['食費まとめ買い', '',  '食費まとめ買い'],
  array['コンビニ', '食費',    '食費'],
  array['なにか', '',          'その他'],
  array['', '',                'その他']
];
  v_case text[];
  v_result json;
begin
  foreach v_case slice 1 in array v_cases loop
    v_result := public.add_expense_from_line(
      'U_owner', 500, nullif(v_case[1], ''), nullif(v_case[2], ''), false);
    if v_result ->> 'category' is distinct from v_case[3] then
      raise exception 'TEST FAILED: メモ「%」ヒント「%」→ % (期待: %)',
        v_case[1], v_case[2], v_result ->> 'category', v_case[3];
    end if;
  end loop;
  raise notice 'TEST OK: カテゴリの決め方 % パターン', array_length(v_cases, 1);
end $$;

\echo '--- Test 9: 「相手」払いはパートナーが払った支出になる ---'

do $$
declare v_result json; v_row public.expenses;
begin
  v_result := public.add_expense_from_line('U_owner', 3000, '映画', '娯楽', true);
  select * into v_row from public.expenses where id = (v_result ->> 'expense_id')::uuid;
  if v_row.payer_user_id <> '22222222-2222-2222-2222-222222222222'
     or v_row.created_by <> '11111111-1111-1111-1111-111111111111'
     or v_result ->> 'payer' <> 'パートナー' then
    raise exception 'TEST FAILED: 相手払いが想定と違う: %', v_result;
  end if;
  raise notice 'TEST OK: %', v_result;
end $$;

\echo '--- Test 10: パートナー未参加なら「相手」払いは no_partner ---'

set app.current_user_id = '33333333-3333-3333-3333-333333333333';
select public.create_couple('ひとり') \gset
select public.issue_line_link_code() as solo_code \gset
select public.link_line_account('U_solo', :'solo_code') \gset

do $$
begin
  if public.add_expense_from_line('U_solo', 800, 'ランチ', '外食', true) ->> 'status'
     <> 'no_partner' then
    raise exception 'TEST FAILED: パートナー未参加なのに no_partner にならない';
  end if;
  if public.add_expense_from_line('U_solo', 800, 'ランチ', '外食', false) ->> 'status'
     <> 'ok' then
    raise exception 'TEST FAILED: ひとりでも自分払いは追加できるはず';
  end if;
  raise notice 'TEST OK: パートナー未参加は no_partner、自分払いは ok';
end $$;

\echo '--- Test 11: 取り消しは自分が追加した支出だけ ---'

set app.current_user_id = '22222222-2222-2222-2222-222222222222';
select public.issue_line_link_code() as partner_code \gset
select public.link_line_account('U_partner', :'partner_code') \gset

do $$
declare v_id uuid;
begin
  v_id := (public.add_expense_from_line('U_owner', 1500, '取り消しテスト', null, false)
             ->> 'expense_id')::uuid;

  if public.delete_expense_from_line('U_partner', v_id) then
    raise exception 'TEST FAILED: パートナーの LINE からオーナーの支出を消せた';
  end if;
  if public.delete_expense_from_line('U_unknown', v_id) then
    raise exception 'TEST FAILED: 未連携の LINE から支出を消せた';
  end if;
  if not public.delete_expense_from_line('U_owner', v_id) then
    raise exception 'TEST FAILED: 自分の支出を取り消せない';
  end if;
  if public.delete_expense_from_line('U_owner', v_id) then
    raise exception 'TEST FAILED: 消した支出をもう一度消せた';
  end if;
  raise notice 'TEST OK: 取り消しは自分の支出だけ・1回だけ';
end $$;

\echo '--- Test 12: webhook 専用 RPC は anon / authenticated から実行できない ---'

do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    begin
      perform public.add_expense_from_line('U_owner', 1, 'x', null, false);
      raise exception 'TEST FAILED: % が add_expense_from_line を実行できた', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.link_line_account('U_x', 'ZZZZZZZZ');
      raise exception 'TEST FAILED: % が link_line_account を実行できた', r;
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.delete_expense_from_line('U_owner', gen_random_uuid());
      raise exception 'TEST FAILED: % が delete_expense_from_line を実行できた', r;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;

  set local role service_role;
  perform public.link_line_account('U_x', 'ZZZZZZZZ');
  reset role;
  raise notice 'TEST OK: anon / authenticated は拒否、service_role は実行できる';
end $$;

\echo ''
\echo '✓ All LINE RPC tests passed'
