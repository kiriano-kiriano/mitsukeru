-- ============================================================
-- 探し物プラットフォーム「ミツケル」 Supabase スキーマ
-- Supabase SQL Editor にそのまま貼り付けて実行してください
-- ============================================================

-- 拡張 (Supabaseで有効化可能・無料)
create extension if not exists pg_trgm;

-- ----------------------------------------------------------
-- プロフィール (auth.users と1:1)
-- ----------------------------------------------------------
create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '名無しさん',
  karma int not null default 0,          -- 徳ポイント (善意の可視化)
  is_org boolean not null default false, -- 企業アカウント
  created_at timestamptz not null default now()
);

-- 新規ユーザー登録時に自動でプロフィール作成
create or replace function handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)));
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- ----------------------------------------------------------
-- 企業 (SaaS契約店舗・施設)
-- ----------------------------------------------------------
create table if not exists organizations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  plan text not null default 'free',     -- free / standard / mall
  address text,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------
-- 落とし物 (拾った人・企業が登録)
-- ----------------------------------------------------------
create table if not exists found_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id) on delete set null,
  org_id uuid references organizations(id) on delete set null, -- 企業登録の場合
  title text not null,
  description text,
  category text not null default 'その他',
  photo_url text,
  lat double precision,
  lng double precision,
  location_text text,
  found_at date not null default current_date,
  -- posted: 現地に置いたまま / kept: 手元・店舗保管 / police: 警察届出済 / returned: 返却済
  status text not null default 'posted'
    check (status in ('posted','kept','police','returned')),
  storage_location text,                 -- 企業向け: 保管棚番号など
  created_at timestamptz not null default now()
);
create index if not exists idx_found_items_trgm
  on found_items using gin ((title || ' ' || coalesce(description,'')) gin_trgm_ops);
create index if not exists idx_found_items_org on found_items(org_id);

-- ----------------------------------------------------------
-- WANTED (探して欲しい人の捜索依頼)
-- ----------------------------------------------------------
create table if not exists wanted_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  title text not null,
  description text,
  category text not null default 'その他',
  photo_url text,
  reward_amount int not null default 0,      -- 謝礼金 (円)
  finder_bonus int not null default 0,       -- 発見時追加インセンティブ
  boost boolean not null default false,      -- SNS拡散オプション購入
  lat double precision,
  lng double precision,
  location_text text,
  lost_at date not null default current_date,
  status text not null default 'open'
    check (status in ('open','matched','resolved','closed')),
  created_at timestamptz not null default now()
);
create index if not exists idx_wanted_trgm
  on wanted_posts using gin ((title || ' ' || coalesce(description,'')) gin_trgm_ops);

-- ----------------------------------------------------------
-- マッチング (AI候補と確定)
-- ----------------------------------------------------------
create table if not exists matches (
  id uuid primary key default gen_random_uuid(),
  wanted_id uuid not null references wanted_posts(id) on delete cascade,
  found_item_id uuid not null references found_items(id) on delete cascade,
  score double precision not null,
  status text not null default 'candidate'
    check (status in ('candidate','confirmed','rejected')),
  created_at timestamptz not null default now(),
  unique (wanted_id, found_item_id)
);

-- ----------------------------------------------------------
-- AIマッチング RPC
-- テキスト類似 (pg_trgm) + カテゴリ + 距離 + 日付近接 の複合スコア
-- ----------------------------------------------------------
create or replace function match_candidates(p_wanted_id uuid, p_limit int default 10)
returns table (
  found_item_id uuid,
  title text,
  description text,
  category text,
  photo_url text,
  location_text text,
  found_at date,
  status text,
  score double precision
) language sql stable as $$
  with w as (select * from wanted_posts where id = p_wanted_id)
  select
    f.id,
    f.title,
    f.description,
    f.category,
    f.photo_url,
    f.location_text,
    f.found_at,
    f.status,
    round((
      -- テキスト類似 (0-40点)
      similarity(f.title || ' ' || coalesce(f.description,''),
                 w.title || ' ' || coalesce(w.description,'')) * 40
      -- カテゴリ一致 (25点)
      + case when f.category = w.category then 25 else 0 end
      -- 距離スコア (0-20点, 5km以内で満点近く)
      + case
          when f.lat is null or w.lat is null then 8
          else greatest(0, 20 - (
            111.0 * sqrt(power(f.lat - w.lat, 2)
              + power((f.lng - w.lng) * cos(radians(w.lat)), 2))
          ) * 4)
        end
      -- 日付近接 (0-15点, 前後7日で満点近く)
      + greatest(0, 15 - abs(f.found_at - w.lost_at) * 1.5)
    )::numeric, 1)::double precision as score
  from found_items f, w
  where f.status <> 'returned'
  order by score desc
  limit p_limit;
$$;

-- ----------------------------------------------------------
-- RLS (Row Level Security)
-- ----------------------------------------------------------
alter table profiles enable row level security;
alter table organizations enable row level security;
alter table found_items enable row level security;
alter table wanted_posts enable row level security;
alter table matches enable row level security;

-- profiles: 全員閲覧可 / 本人のみ更新
create policy "profiles_select" on profiles for select using (true);
create policy "profiles_update" on profiles for update using (auth.uid() = id);

-- organizations: 全員閲覧可 / 本人のみ作成・更新
create policy "orgs_select" on organizations for select using (true);
create policy "orgs_insert" on organizations for insert with check (auth.uid() = owner_id);
create policy "orgs_update" on organizations for update using (auth.uid() = owner_id);

-- found_items: 全員閲覧可 / ログインユーザー投稿可 / 投稿者・企業オーナー更新可
create policy "found_select" on found_items for select using (true);
create policy "found_insert" on found_items for insert with check (auth.uid() = user_id);
create policy "found_update" on found_items for update using (
  auth.uid() = user_id
  or exists (select 1 from organizations o where o.id = found_items.org_id and o.owner_id = auth.uid())
);

-- wanted_posts: 全員閲覧可 / 本人のみ作成・更新
create policy "wanted_select" on wanted_posts for select using (true);
create policy "wanted_insert" on wanted_posts for insert with check (auth.uid() = user_id);
create policy "wanted_update" on wanted_posts for update using (auth.uid() = user_id);

-- matches: 全員閲覧可 / ログインユーザー作成可 / WANTED主のみ更新可
create policy "matches_select" on matches for select using (true);
create policy "matches_insert" on matches for insert with check (auth.uid() is not null);
create policy "matches_update" on matches for update using (
  exists (select 1 from wanted_posts w where w.id = matches.wanted_id and w.user_id = auth.uid())
);

-- ----------------------------------------------------------
-- 徳ポイント加算 RPC (返却確定時に拾い主へ +10)
-- ----------------------------------------------------------
create or replace function confirm_match(p_match_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_finder uuid;
begin
  update matches set status = 'confirmed' where id = p_match_id;
  update wanted_posts w set status = 'resolved'
    from matches m where m.id = p_match_id and w.id = m.wanted_id;
  update found_items f set status = 'returned'
    from matches m where m.id = p_match_id and f.id = m.found_item_id
    returning f.user_id into v_finder;
  if v_finder is not null then
    update profiles set karma = karma + 10 where id = v_finder;
  end if;
end; $$;

-- ----------------------------------------------------------
-- ストレージ: Supabaseダッシュボードで public バケット「item-photos」を
-- 作成してください (README参照)
-- ----------------------------------------------------------
