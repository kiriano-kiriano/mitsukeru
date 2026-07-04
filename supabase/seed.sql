-- ============================================================
-- サンプルデータ (任意)。schema.sql 実行後に流してください。
-- 注意: user_id は NULL で投入します (匿名投稿扱い)。
-- RLSの insert ポリシーを通さないよう SQL Editor (service role) で実行すること。
-- ============================================================

insert into found_items (title, description, category, lat, lng, location_text, found_at, status) values
('黒い折りたたみ傘', '骨が1本曲がっています。持ち手に猫のシール', '傘', 35.6595, 139.7005, '渋谷駅ハチ公口', current_date - 2, 'posted'),
('うさぎのぬいぐるみ', 'ピンクのリボン付き。少し汚れあり。ベンチの上にありました', 'ぬいぐるみ・玩具', 35.6702, 139.7027, '明治神宮前 歩道橋下', current_date - 1, 'kept'),
('シルバーの指輪', '内側に「K&M 2019.5.12」の刻印', 'アクセサリー', 35.6580, 139.7016, '渋谷スクランブル交差点付近', current_date - 4, 'police'),
('青い水筒 (サーモス)', 'ステッカー多数。小学生のものかも', '水筒・食器', 35.6467, 139.7101, '恵比寿ガーデンプレイス', current_date - 3, 'kept'),
('手帳 (茶色レザー)', '2026年のスケジュール帳。名前記載なし', '書類・手帳', 35.6812, 139.7671, '東京駅 丸の内北口', current_date - 5, 'police'),
('ワイヤレスイヤホン片耳 (白)', '右耳のみ。AirPods Proと思われます', '電子機器', 35.6896, 139.7006, '新宿駅南口 バスタ前', current_date - 1, 'posted');

insert into wanted_posts (user_id, title, description, category, reward_amount, finder_bonus, boost, lat, lng, location_text, lost_at, status)
select p.id, t.* from (values
  ('娘のうさぎのぬいぐるみ', '娘が生まれた時から一緒の白いうさぎ。ピンクのリボン。原宿周辺で紛失', 'ぬいぐるみ・玩具', 10000, 5000, true, 35.6690, 139.7040, '原宿〜表参道', current_date - 1, 'open'),
  ('結婚指輪を落としました', 'シルバーの指輪。内側にイニシャルと日付の刻印あり', 'アクセサリー', 30000, 10000, true, 35.6590, 139.7010, '渋谷駅周辺', current_date - 4, 'open'),
  ('祖父の形見の万年筆', '黒×金のモンブラン。キャップに小さな傷', '文房具', 20000, 0, false, 35.6810, 139.7660, '東京駅構内', current_date - 6, 'open')
) as t(title, description, category, reward_amount, finder_bonus, boost, lat, lng, location_text, lost_at, status)
cross join lateral (select id from profiles limit 1) p;
