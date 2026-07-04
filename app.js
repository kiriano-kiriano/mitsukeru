/* ============================================================
   ミツケル — 探し物プラットフォーム (モック版)
   バックエンド不要・データはlocalStorageに保存
   ============================================================ */
"use strict";

const CATEGORIES = ["財布・カード","鍵","スマホ・電子機器","電子機器","アクセサリー","傘","ぬいぐるみ・玩具","衣類・バッグ","書類・手帳","文房具","水筒・食器","その他"];
const STATUS_LABEL = { posted:"現地に有り", kept:"保管中", police:"警察届出済", returned:"返却済み ✅" };
const STATUS_BADGE = { posted:"badge-amber", kept:"badge-blue", police:"badge-green", returned:"badge-gray" };
const TOKYO = [35.6812, 139.7671];

/* ============================================================
   AIマッチング スコアリング
   (テキスト類似 + カテゴリ + 距離 + 日付近接の複合スコア)
   ============================================================ */
function bigramSim(a, b) {
  const grams = (s) => {
    const t = (s || "").toLowerCase().replace(/\s/g, "");
    const set = new Set();
    for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
    return set;
  };
  const A = grams(a), B = grams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach((g) => { if (B.has(g)) inter++; });
  return inter / (A.size + B.size - inter);
}
function scoreMatch(found, wanted) {
  let s = bigramSim(found.title + " " + (found.description || ""),
                    wanted.title + " " + (wanted.description || "")) * 40;
  if (found.category === wanted.category) s += 25;
  if (found.lat == null || wanted.lat == null) { s += 8; }
  else {
    const km = 111 * Math.sqrt(
      (found.lat - wanted.lat) ** 2 +
      ((found.lng - wanted.lng) * Math.cos(wanted.lat * Math.PI / 180)) ** 2);
    s += Math.max(0, 20 - km * 4);
  }
  const days = Math.abs((new Date(found.found_at) - new Date(wanted.lost_at)) / 86400000);
  s += Math.max(0, 15 - days * 1.5);
  return Math.round(s * 10) / 10;
}
/* 簡易AI物品判定 (ファイル名・テキストからカテゴリ推定) */
function aiGuessCategory(text) {
  const rules = [
    [/財布|wallet|カード|card/i, "財布・カード"], [/鍵|キー|key/i, "鍵"],
    [/iphone|スマホ|phone|イヤホン|airpods|充電/i, "電子機器"],
    [/指輪|リング|ネックレス|ピアス|ring/i, "アクセサリー"], [/傘|umbrella/i, "傘"],
    [/ぬいぐるみ|人形|おもちゃ|toy/i, "ぬいぐるみ・玩具"],
    [/バッグ|かばん|服|帽子|マフラー|手袋/i, "衣類・バッグ"],
    [/手帳|書類|ノート|パスポート/i, "書類・手帳"], [/ペン|万年筆|筆箱/i, "文房具"],
    [/水筒|ボトル|マグ/i, "水筒・食器"],
  ];
  for (const [re, cat] of rules) if (re.test(text)) return cat;
  return "その他";
}

/* ============================================================
   データ層
   ============================================================ */
let api;

/* ---------- データストア (localStorage) ---------- */
function demoData() {
  const d = (n) => { const x = new Date(); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };
  return {
    found: [
      { id:"f1", title:"黒い折りたたみ傘", description:"骨が1本曲がっています。持ち手に猫のシール", category:"傘", lat:35.6595, lng:139.7005, location_text:"渋谷駅ハチ公口", found_at:d(2), status:"posted", emoji:"☂️" },
      { id:"f2", title:"うさぎのぬいぐるみ", description:"ピンクのリボン付き。少し汚れあり。ベンチの上にありました", category:"ぬいぐるみ・玩具", lat:35.6702, lng:139.7027, location_text:"明治神宮前 歩道橋下", found_at:d(1), status:"kept", emoji:"🐰" },
      { id:"f3", title:"シルバーの指輪", description:"内側に「K&M 2019.5.12」の刻印", category:"アクセサリー", lat:35.6580, lng:139.7016, location_text:"渋谷スクランブル交差点付近", found_at:d(4), status:"police", emoji:"💍" },
      { id:"f4", title:"青い水筒 (サーモス)", description:"ステッカー多数。小学生のものかも", category:"水筒・食器", lat:35.6467, lng:139.7101, location_text:"恵比寿ガーデンプレイス", found_at:d(3), status:"kept", emoji:"🍼" },
      { id:"f5", title:"手帳 (茶色レザー)", description:"2026年のスケジュール帳。名前記載なし", category:"書類・手帳", lat:35.6812, lng:139.7671, location_text:"東京駅 丸の内北口", found_at:d(5), status:"police", emoji:"📔" },
      { id:"f6", title:"ワイヤレスイヤホン片耳 (白)", description:"右耳のみ。AirPods Proと思われます", category:"電子機器", lat:35.6896, lng:139.7006, location_text:"新宿駅南口 バスタ前", found_at:d(1), status:"posted", emoji:"🎧" },
    ],
    wanted: [
      { id:"w1", title:"娘のうさぎのぬいぐるみ", description:"娘が生まれた時から一緒の白いうさぎ。ピンクのリボン。原宿周辺で紛失", category:"ぬいぐるみ・玩具", reward_amount:10000, finder_bonus:5000, boost:true, lat:35.6690, lng:139.7040, location_text:"原宿〜表参道", lost_at:d(1), status:"open", emoji:"🐰" },
      { id:"w2", title:"結婚指輪を落としました", description:"シルバーの指輪。内側にイニシャルと日付の刻印あり", category:"アクセサリー", reward_amount:30000, finder_bonus:10000, boost:true, lat:35.6590, lng:139.7010, location_text:"渋谷駅周辺", lost_at:d(4), status:"open", emoji:"💍" },
      { id:"w3", title:"祖父の形見の万年筆", description:"黒×金のモンブラン。キャップに小さな傷", category:"文房具", reward_amount:20000, finder_bonus:0, boost:false, lat:35.6810, lng:139.7660, location_text:"東京駅構内", lost_at:d(6), status:"open", emoji:"🖋️" },
    ],
    orgItems: [
      { id:"o1", title:"キッズ用スニーカー (16cm)", category:"衣類・バッグ", storage_location:"棚A-3", found_at:d(0), status:"kept", location_text:"3F フードコート" },
      { id:"o2", title:"老眼鏡 (黒縁)", category:"その他", storage_location:"棚A-7", found_at:d(1), status:"kept", location_text:"1F 総合案内前" },
      { id:"o3", title:"エコバッグ (食品入り)", category:"衣類・バッグ", storage_location:"冷蔵庫", found_at:d(0), status:"kept", location_text:"B1 スーパー" },
    ],
  };
}

const DemoAPI = {
  user: null,
  _load() {
    try { const s = localStorage.getItem("mitsukeru-demo"); if (s) return JSON.parse(s); } catch (e) {}
    return demoData();
  },
  _save() { try { localStorage.setItem("mitsukeru-demo", JSON.stringify(this.db)); } catch (e) {} },
  async init() { this.db = this._load(); this.user = JSON.parse(localStorage.getItem("mitsukeru-user") || "null"); },
  async signIn(email) {
    this.user = { email, display_name: email.split("@")[0], karma: 12 };
    localStorage.setItem("mitsukeru-user", JSON.stringify(this.user));
    return this.user;
  },
  async signOut() { this.user = null; localStorage.removeItem("mitsukeru-user"); },
  getUser() { return this.user; },
  async listFound() { return [...this.db.found].sort((a, b) => b.found_at < a.found_at ? -1 : 1); },
  async listWanted() { return [...this.db.wanted].filter(w => w.status === "open").sort((a, b) => b.reward_amount - a.reward_amount); },
  async createFound(item, file) {
    item.id = "f" + Date.now();
    if (file) item.photo_url = URL.createObjectURL(file);
    this.db.found.unshift(item); this._save(); return item;
  },
  async createWanted(item, file) {
    item.id = "w" + Date.now(); item.status = "open";
    if (file) item.photo_url = URL.createObjectURL(file);
    this.db.wanted.unshift(item); this._save(); return item;
  },
  async matchCandidates(wanted) {
    return (await this.listFound())
      .filter(f => f.status !== "returned")
      .map(f => ({ ...f, found_item_id: f.id, score: scoreMatch(f, wanted) }))
      .sort((a, b) => b.score - a.score).slice(0, 10);
  },
  async confirmMatch(wantedId, foundId) {
    const w = this.db.wanted.find(x => x.id === wantedId);
    const f = this.db.found.find(x => x.id === foundId);
    if (w) w.status = "resolved";
    if (f) f.status = "returned";
    this._save();
  },
  async listOrgItems() { return this.db.orgItems; },
  async createOrgItem(item) { item.id = "o" + Date.now(); this.db.orgItems.unshift(item); this._save(); return item; },
};

/* ============================================================
   UI ヘルパー
   ============================================================ */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const yen = (n) => "¥" + Number(n || 0).toLocaleString();

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(t._tm); t._tm = setTimeout(() => (t.hidden = true), 3000);
}
function openModal(html) { $("#modalBody").innerHTML = html; $("#modal").hidden = false; }
function closeModal() { $("#modal").hidden = true; }

function photoHtml(item, cls = "card-photo") {
  if (item.photo_url) return `<img class="${cls}" src="${esc(item.photo_url)}" alt="">`;
  return `<div class="${cls}">${item.emoji || "📦"}</div>`;
}

/* ============================================================
   ルーティング
   ============================================================ */
const views = ["home", "found", "wanted", "post", "post-wanted", "match", "org"];
function navigate(view) {
  views.forEach(v => { const el = $("#view-" + v); if (el) el.hidden = v !== view; });
  document.querySelectorAll(".nav a").forEach(a => a.classList.toggle("active", a.dataset.nav === view));
  window.scrollTo(0, 0);
  if (view === "home") renderHome();
  if (view === "found") renderFoundView();
  if (view === "wanted") renderWantedView();
  if (view === "post") initPostMap();
  if (view === "post-wanted") initWantedMap();
  if (view === "org") renderOrg();
}
document.addEventListener("click", (e) => {
  const nav = e.target.closest("[data-nav]");
  if (nav) { e.preventDefault(); navigate(nav.dataset.nav); }
});

/* ============================================================
   認証UI
   ============================================================ */
function renderAuth() {
  const u = api.getUser();
  const el = $("#authArea");
  if (u) {
    el.innerHTML = `<span>👤 ${esc(u.display_name)} ${u.karma != null ? `<span class="karma">✨徳${u.karma}</span>` : ""}</span>
      <button class="btn btn-ghost btn-sm" id="logoutBtn">ログアウト</button>`;
    $("#logoutBtn").onclick = async () => { await api.signOut(); renderAuth(); toast("ログアウトしました"); };
  } else {
    el.innerHTML = `<button class="btn btn-outline btn-sm" id="loginBtn">ログイン</button>`;
    $("#loginBtn").onclick = () => {
      openModal(`<h2>ログイン</h2>
        <p class="muted">モック版: メールアドレスを入れるだけでログインできます。</p>
        <form id="loginForm" class="form" style="box-shadow:none;border:none;padding:0">
          <label>メールアドレス <input type="email" id="loginEmail" required placeholder="you@example.com"></label>
          <button class="btn btn-primary">送信</button>
        </form>`);
      $("#loginForm").onsubmit = async (ev) => {
        ev.preventDefault();
        try {
          const u = await api.signIn($("#loginEmail").value.trim());
          closeModal();
          if (u) { renderAuth(); toast(`ようこそ、${u.display_name}さん！`); }
          else toast("ログインリンクをメールで送信しました 📧");
        } catch (err) { toast("エラー: " + err.message); }
      };
    };
  }
}

/* ============================================================
   カード描画
   ============================================================ */
function foundCard(f) {
  return `<div class="card" data-found="${esc(f.id)}">
    ${photoHtml(f)}
    <div class="card-body">
      <p class="card-title">${esc(f.title)}</p>
      <div><span class="badge ${STATUS_BADGE[f.status] || "badge-gray"}">${STATUS_LABEL[f.status] || f.status}</span>
        <span class="badge badge-gray">${esc(f.category)}</span></div>
      <p class="card-meta">📍 ${esc(f.location_text || "場所不明")} ・ ${esc(f.found_at)}</p>
      <p class="card-desc">${esc(f.description || "")}</p>
    </div>
  </div>`;
}
function wantedCard(w) {
  return `<div class="card" data-wanted="${esc(w.id)}">
    ${photoHtml(w)}
    <div class="card-body">
      <p class="card-title">${esc(w.title)} ${w.boost ? "🚀" : ""}</p>
      <div><span class="reward-tag">謝礼 ${yen(w.reward_amount)}</span>
        ${w.finder_bonus ? `<span class="badge badge-amber">発見ボーナス ${yen(w.finder_bonus)}</span>` : ""}</div>
      <p class="card-meta">📍 ${esc(w.location_text || "")} ・ ${esc(w.lost_at)} 紛失</p>
      <p class="card-desc">${esc(w.description || "")}</p>
    </div>
  </div>`;
}

document.addEventListener("click", async (e) => {
  const fc = e.target.closest("[data-found]");
  if (fc) { showFoundDetail(fc.dataset.found); return; }
  const wc = e.target.closest("[data-wanted]");
  if (wc) { showWantedDetail(wc.dataset.wanted); return; }
});

async function showFoundDetail(id) {
  const f = (await api.listFound()).find(x => String(x.id) === String(id));
  if (!f) return;
  openModal(`
    ${f.photo_url ? `<img class="modal-photo" src="${esc(f.photo_url)}">` : `<div style="font-size:3rem;text-align:center">${f.emoji || "📦"}</div>`}
    <h2>${esc(f.title)}</h2>
    <p><span class="badge ${STATUS_BADGE[f.status]}">${STATUS_LABEL[f.status]}</span> <span class="badge badge-gray">${esc(f.category)}</span></p>
    <p>${esc(f.description || "")}</p>
    <p class="muted">📍 ${esc(f.location_text || "")} ／ 発見日: ${esc(f.found_at)}</p>
    <p class="muted">💬 これは私のものです → 投稿者と連絡を取るには、WANTEDを作成してマッチング申請してください（本人確認のため、写真にない特徴を伝えてもらいます）。</p>
    <button class="btn btn-primary" data-nav="post-wanted">この落とし物のWANTEDを作る</button>`);
}
async function showWantedDetail(id) {
  const w = (await api.listWanted()).find(x => String(x.id) === String(id));
  if (!w) return;
  openModal(`
    ${w.photo_url ? `<img class="modal-photo" src="${esc(w.photo_url)}">` : `<div style="font-size:3rem;text-align:center">${w.emoji || "🔍"}</div>`}
    <h2>WANTED: ${esc(w.title)}</h2>
    <p><span class="reward-tag">謝礼 ${yen(w.reward_amount)}</span>
      ${w.finder_bonus ? `<span class="badge badge-amber">発見ボーナス ${yen(w.finder_bonus)}</span>` : ""}
      ${w.boost ? `<span class="badge badge-blue">🚀 拡散対象</span>` : ""}</p>
    <p>${esc(w.description || "")}</p>
    <p class="muted">📍 ${esc(w.location_text || "")} ／ 紛失日: ${esc(w.lost_at)}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn btn-primary" id="runMatchBtn">🤖 AIマッチングを実行</button>
      <button class="btn btn-accent" id="shareBtn">🚀 拡散して謝礼をもらう</button>
    </div>`);
  $("#runMatchBtn").onclick = () => { closeModal(); runMatch(w); };
  $("#shareBtn").onclick = () => {
    const text = `【拡散希望】${w.title}を探しています！謝礼${yen(w.reward_amount)} #ミツケル #探し物`;
    if (navigator.share) navigator.share({ text, url: location.href }).catch(() => {});
    else { navigator.clipboard?.writeText(text + " " + location.href); toast("拡散用テキストをコピーしました！SNSに貼り付けてください"); }
  };
}

/* ============================================================
   ホーム
   ============================================================ */
async function renderHome() {
  const [found, wanted] = await Promise.all([api.listFound(), api.listWanted()]);
  const returned = found.filter(f => f.status === "returned").length;
  const totalReward = wanted.reduce((s, w) => s + (w.reward_amount || 0), 0);
  $("#statsRow").innerHTML = `
    <div class="stat"><b>${found.length}</b><span>登録された落とし物</span></div>
    <div class="stat"><b>${wanted.length}</b><span>捜索中のWANTED</span></div>
    <div class="stat"><b>${returned}</b><span>持ち主に戻った数</span></div>
    <div class="stat"><b>${yen(totalReward)}</b><span>謝礼金総額</span></div>`;
  $("#homeFoundList").innerHTML = found.slice(0, 4).map(foundCard).join("") || `<p class="empty">まだ投稿がありません</p>`;
  $("#homeWantedList").innerHTML = wanted.slice(0, 4).map(wantedCard).join("") || `<p class="empty">まだ依頼がありません</p>`;
}

/* ============================================================
   落とし物マップ
   ============================================================ */
let foundMap, foundMarkers = [];
async function renderFoundView() {
  const sel = $("#foundCategory");
  if (!sel.options.length) {
    sel.innerHTML = `<option value="">すべてのカテゴリ</option>` + CATEGORIES.map(c => `<option>${c}</option>`).join("");
    sel.onchange = renderFoundView;
    $("#foundSearch").oninput = () => { clearTimeout(window._ft); window._ft = setTimeout(renderFoundView, 250); };
  }
  const all = await api.listFound();
  const q = $("#foundSearch").value.trim();
  const cat = sel.value;
  const list = all.filter(f =>
    (!cat || f.category === cat) &&
    (!q || (f.title + (f.description || "") + (f.location_text || "")).includes(q)));
  $("#foundList").innerHTML = list.map(foundCard).join("") || `<p class="empty">該当する落とし物がありません</p>`;

  if (!foundMap) {
    foundMap = L.map("foundMap").setView(TOKYO, 12);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap" }).addTo(foundMap);
  }
  setTimeout(() => foundMap.invalidateSize(), 50);
  foundMarkers.forEach(m => m.remove()); foundMarkers = [];
  list.forEach(f => {
    if (f.lat == null) return;
    const m = L.marker([f.lat, f.lng]).addTo(foundMap)
      .bindPopup(`<b>${esc(f.title)}</b><br>${esc(f.location_text || "")}<br><a href="#" onclick="showFoundDetail('${esc(f.id)}');return false">詳細を見る</a>`);
    foundMarkers.push(m);
  });
}
window.showFoundDetail = showFoundDetail;

/* ============================================================
   WANTED一覧
   ============================================================ */
async function renderWantedView() {
  const list = await api.listWanted();
  $("#wantedList").innerHTML = list.map(wantedCard).join("") || `<p class="empty">現在、捜索依頼はありません</p>`;
}

/* ============================================================
   投稿フォーム (落とし物)
   ============================================================ */
let postMap, postMarker, postLatLng = null;
function initPostMap() {
  $("#foundDate").value ||= new Date().toISOString().slice(0, 10);
  const sel = $("#foundCatSel");
  if (!sel.options.length) sel.innerHTML = CATEGORIES.map(c => `<option>${c}</option>`).join("");
  if (!postMap) {
    postMap = L.map("postMap").setView(TOKYO, 12);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap" }).addTo(postMap);
    postMap.on("click", (e) => {
      postLatLng = e.latlng;
      if (postMarker) postMarker.setLatLng(e.latlng);
      else postMarker = L.marker(e.latlng).addTo(postMap);
    });
  }
  setTimeout(() => postMap.invalidateSize(), 50);
}
$("#foundPhoto").addEventListener("change", (e) => {
  const f = e.target.files[0];
  $("#foundPhotoPreview").innerHTML = f ? `<img src="${URL.createObjectURL(f)}">` : "";
  if (f) {
    const guess = aiGuessCategory(f.name + " " + $("#foundTitle").value);
    if (guess !== "その他") { $("#foundCatSel").value = guess; toast(`🤖 AI判定: カテゴリ「${guess}」をセットしました`); }
  }
});
$("#foundForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!api.getUser()) { toast("投稿にはログインが必要です"); $("#loginBtn")?.click(); return; }
  const item = {
    title: $("#foundTitle").value.trim(),
    description: $("#foundDesc").value.trim(),
    category: $("#foundCatSel").value,
    found_at: $("#foundDate").value,
    location_text: $("#foundLocText").value.trim(),
    status: $("#foundStatus").value,
    lat: postLatLng?.lat ?? null, lng: postLatLng?.lng ?? null,
  };
  try {
    await api.createFound(item, $("#foundPhoto").files[0]);
    e.target.reset(); $("#foundPhotoPreview").innerHTML = "";
    toast("投稿しました！あなたの善意に ✨徳+1");
    navigate("found");
  } catch (err) { toast("エラー: " + err.message); }
});

/* ============================================================
   投稿フォーム (WANTED)
   ============================================================ */
let wantedMapObj, wantedMarker, wantedLatLng = null;
function initWantedMap() {
  $("#wantedDate").value ||= new Date().toISOString().slice(0, 10);
  const sel = $("#wantedCatSel");
  if (!sel.options.length) sel.innerHTML = CATEGORIES.map(c => `<option>${c}</option>`).join("");
  if (!wantedMapObj) {
    wantedMapObj = L.map("wantedMap").setView(TOKYO, 12);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap" }).addTo(wantedMapObj);
    wantedMapObj.on("click", (e) => {
      wantedLatLng = e.latlng;
      if (wantedMarker) wantedMarker.setLatLng(e.latlng);
      else wantedMarker = L.marker(e.latlng).addTo(wantedMapObj);
    });
  }
  setTimeout(() => wantedMapObj.invalidateSize(), 50);
}
$("#wantedPhoto").addEventListener("change", (e) => {
  const f = e.target.files[0];
  $("#wantedPhotoPreview").innerHTML = f ? `<img src="${URL.createObjectURL(f)}">` : "";
});
$("#wantedForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!api.getUser()) { toast("依頼にはログインが必要です"); $("#loginBtn")?.click(); return; }
  const item = {
    title: $("#wantedTitle").value.trim(),
    description: $("#wantedDesc").value.trim(),
    category: $("#wantedCatSel").value,
    lost_at: $("#wantedDate").value,
    location_text: $("#wantedLocText").value.trim(),
    reward_amount: Number($("#wantedReward").value || 0),
    finder_bonus: Number($("#wantedBonus").value || 0),
    boost: $("#wantedBoost").checked,
    lat: wantedLatLng?.lat ?? null, lng: wantedLatLng?.lng ?? null,
  };
  try {
    const created = await api.createWanted(item, $("#wantedPhoto").files[0]);
    e.target.reset(); $("#wantedPhotoPreview").innerHTML = "";
    toast("WANTEDを掲載しました！AIマッチングを実行します…");
    runMatch(created || item);
  } catch (err) { toast("エラー: " + err.message); }
});

/* ============================================================
   AIマッチング
   ============================================================ */
let currentMatchWanted = null;
async function runMatch(wanted) {
  currentMatchWanted = wanted;
  navigate("match");
  $("#matchTarget").innerHTML = `<div class="card" style="cursor:default">${photoHtml(wanted)}
    <div class="card-body"><p class="card-title">🔍 ${esc(wanted.title)}</p>
    <p class="card-meta">📍 ${esc(wanted.location_text || "")} ・ ${esc(wanted.lost_at)} 紛失 ・ 謝礼 ${yen(wanted.reward_amount)}</p></div></div>`;
  $("#matchResults").innerHTML = `<p class="empty">🤖 照合中…</p>`;
  try {
    const results = await api.matchCandidates(wanted);
    if (!results.length) { $("#matchResults").innerHTML = `<p class="empty">候補が見つかりませんでした。新着の落とし物が登録されると自動で再照合されます。</p>`; return; }
    $("#matchResults").innerHTML = results.map(r => `
      <div class="card" style="cursor:default">
        ${photoHtml(r)}
        <div class="card-body">
          <p class="card-title">${esc(r.title)}</p>
          <div><span class="badge ${STATUS_BADGE[r.status] || "badge-gray"}">${STATUS_LABEL[r.status] || r.status}</span>
            <span class="badge badge-gray">${esc(r.category)}</span></div>
          <p class="card-meta">📍 ${esc(r.location_text || "")} ・ ${esc(r.found_at)}</p>
          <p class="card-desc">${esc(r.description || "")}</p>
          <button class="btn btn-primary btn-sm" data-confirm="${esc(r.id)}" ${r.status === "returned" ? "disabled" : ""}>これです！マッチング確定</button>
        </div>
        <div class="match-score"><b>${Number(r.score).toFixed(0)}</b><span>マッチ度</span></div>
      </div>`).join("");
    document.querySelectorAll("[data-confirm]").forEach(btn => {
      btn.onclick = async () => {
        if (!api.getUser()) { toast("確定にはログインが必要です"); return; }
        try {
          await api.confirmMatch(currentMatchWanted.id, btn.dataset.confirm);
          toast("🎉 マッチング成立！拾い主に✨徳+10、謝礼のお手続きへ進みます");
          navigate("home");
        } catch (err) { toast("エラー: " + err.message); }
      };
    });
  } catch (err) { $("#matchResults").innerHTML = `<p class="empty">エラー: ${esc(err.message)}</p>`; }
}

/* ============================================================
   企業向けダッシュボード
   ============================================================ */
async function renderOrg() {
  const el = $("#orgDashboard");
  let items = [];
  try { items = await api.listOrgItems(); } catch (e) {}
  const kept = items.filter(i => i.status === "kept").length;
  el.innerHTML = `
    <div class="org-kpis">
      <div class="stat"><b>${items.length}</b><span>今月の登録数</span></div>
      <div class="stat"><b>${kept}</b><span>保管中</span></div>
      <div class="stat"><b>82%</b><span>AI自動登録率</span></div>
      <div class="stat"><b>-63%</b><span>問い合わせ対応時間</span></div>
    </div>
    <div class="org-panel">
      <h2>📸 AI自動登録</h2>
      <p class="muted">落とし物を撮影するだけ。AIが物品を判定し、カテゴリ・特徴を自動入力します。</p>
      <div class="ai-scan">
        <input type="file" id="orgPhoto" accept="image/*"><br><br>
        <input type="text" id="orgTitle" placeholder="品名（AI判定結果を修正可）" style="max-width:320px">
        <input type="text" id="orgShelf" placeholder="保管場所 (例: 棚A-1)" style="max-width:160px">
        <br><br><button class="btn btn-primary" id="orgAddBtn">AI判定して登録</button>
      </div>
      <h2>保管中の落とし物</h2>
      <table class="org-table">
        <thead><tr><th>品名</th><th>カテゴリ</th><th>発見場所</th><th>保管場所</th><th>日付</th><th>状態</th></tr></thead>
        <tbody>${items.map(i => `<tr>
          <td>${esc(i.title)}</td><td>${esc(i.category)}</td>
          <td>${esc(i.location_text || "")}</td><td>${esc(i.storage_location || "-")}</td>
          <td>${esc(i.found_at)}</td>
          <td><span class="badge ${STATUS_BADGE[i.status] || "badge-gray"}">${STATUS_LABEL[i.status] || i.status}</span></td>
        </tr>`).join("") || `<tr><td colspan="6" class="empty">登録なし</td></tr>`}</tbody>
      </table>
      <p class="muted" style="margin-top:14px">💼 SaaSプラン: スタンダード 月額10万円〜（登録数テーブル制・大規模モール向けアッパーあり）。導入のご相談は info@mitsukeru.example まで。</p>
    </div>`;
  $("#orgAddBtn").onclick = async () => {
    const file = $("#orgPhoto").files[0];
    const nameSrc = ($("#orgTitle").value || "") + " " + (file?.name || "");
    if (!$("#orgTitle").value && !file) { toast("写真か品名を入力してください"); return; }
    const cat = aiGuessCategory(nameSrc);
    const item = {
      title: $("#orgTitle").value || `AI判定: ${cat}`,
      category: cat,
      storage_location: $("#orgShelf").value || "未設定",
      found_at: new Date().toISOString().slice(0, 10),
      status: "kept",
      location_text: "施設内",
    };
    try {
      await api.createOrgItem(item);
      toast(`🤖 AIがカテゴリ「${cat}」と判定して登録しました`);
      renderOrg();
    } catch (err) { toast("エラー: " + err.message); }
  };
}

/* ============================================================
   起動
   ============================================================ */
$("#modalClose").onclick = closeModal;
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

(async function main() {
  api = DemoAPI;
  await api.init();
  renderAuth();
  navigate("home");
})();
