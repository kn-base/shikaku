/* 資格 — どの資格試験でも、進み具合を「見るだけ」で確かめるPWA
 * 資格の一覧：非公開リポジトリの study/shikaku-app/exams.json（資格ごとの記録ファイルの場所）
 * 記録データ：資格ごとの progress.json（分野・項目・合格ライン・試験日も、このファイルに持たせる）
 *   - 出題と記録は Duet が担当し、このファイルに書き込む。アプリは主に読むだけ
 *   - アプリから書くのは「復習のやり直し」と「質問メモ」だけ（トークンに書き込み権限があるとき）
 * 認証：GitHubのアクセストークン（端末のブラウザ内だけに保存。コードには書かない）
 * 形式の説明：study/shikaku-app/format.md
 */
(() => {
  'use strict';

  // 見本用の分野（本物の分野・項目は、資格ごとの progress.json の fields に書く）
  const SAMPLE_FIELDS = [
    { key: 'theory', name: '基礎理論', en: 'Basic Theory', topics: ['n進数・基数変換', '数値表現（補数・浮動小数点）', 'シフト演算', '論理演算', '誤差', '確率・統計', '情報理論・符号化', 'オートマトン・形式言語', '計測・制御', 'AI・機械学習', 'データ構造', 'アルゴリズム（探索・整列）'] },
    { key: 'hardware', name: 'ハードウェア', en: 'Hardware', topics: ['五大装置・ノイマン型', 'CPUの構成・性能', '命令実行・アドレス指定', '高速化技術', 'メモリ・キャッシュ', '補助記憶装置', '入出力・インタフェース', '論理回路', 'システム構成・冗長化', '性能・信頼性（稼働率）'] },
    { key: 'software', name: 'ソフトウェア', en: 'Software', topics: ['OSの役割', 'タスク管理', '記憶管理（仮想記憶）', 'ファイル管理', '言語処理・開発ツール', 'OSS', 'ヒューマンインタフェース', 'マルチメディア'] },
    { key: 'database', name: 'データベース', en: 'Database', topics: ['データベース方式', 'E-R図・データモデル', '正規化', 'SQL', '関係演算', 'トランザクション・排他制御', '障害回復', 'データ活用（DWH・NoSQL）'] },
    { key: 'network', name: 'ネットワーク', en: 'Network', topics: ['OSI参照モデル・TCP/IP', 'LAN・ネットワーク機器', 'IPアドレス・サブネット', '主なプロトコル', '伝送・誤り制御', 'インターネット技術', '無線・移動体通信'] },
    { key: 'security', name: 'セキュリティ', en: 'Security', topics: ['脅威・攻撃手法', '暗号技術', '認証・デジタル署名', 'マルウェア対策', 'セキュリティ管理', 'ネットワークセキュリティ', 'セキュアな開発', '法規・基準'] },
    { key: 'management', name: 'マネジメント系', en: 'Management', topics: ['開発プロセス・手法', 'テスト・レビュー', 'プロジェクトマネジメント', '見積り・日程管理', 'サービスマネジメント', 'システム監査'] },
    { key: 'strategy', name: 'ストラテジ系', en: 'Strategy', topics: ['経営戦略', 'マーケティング', '技術戦略', 'ビジネスインダストリ', '企業活動・会計', 'OR・IE', '法務・知的財産', 'システム戦略・企画'] },
    { key: 'kamokuB', name: '科目B', en: 'Subject B', topics: ['擬似言語の読み方', '変数・配列', '条件分岐・繰り返し', '関数・再帰', '探索', '整列', 'リスト・木構造', 'セキュリティの事例'] },
  ];
  const MILESTONES = [1, 3, 7, 10, 20, 30, 40, 50, 60, 75, 100, 150, 200];
  const LS_SETTINGS = 'shikaku.settings';
  const LS_CACHE = 'shikaku.cache';
  const DEFAULT_PATH = 'study/shikaku-app/exams.json';
  const EMPTY = () => ({ version: 1, name: '', short: '', passRate: 0.6, exam: { date: null, from: null, to: null }, fields: [], videosTitle: '', videos: [], next: {}, answers: [], notes: [] });

  // ---------- 状態 ----------
  let settings = readLS(LS_SETTINGS) || { repo: '', path: DEFAULT_PATH, token: '' };
  const cache = readLS(LS_CACHE) || {};
  let exams = Array.isArray(cache.exams) ? cache.exams : [];   // [{ key, name, short, path }]
  let cur = readLS(LS_SETTINGS + '.cur') || cache.cur || null;  // いま見ている資格の key
  let data = normalize(cache.data) || EMPTY();
  let sha = cache.sha || null;
  let panel = null;        // null | { kind: 'field'|'review'|'notes'|'videos', key }
  let panelPushed = false;
  let saveChain = Promise.resolve();
  let sample = null;
  let calMonth = null;     // カレンダーで見ている月（YYYY-MM。null＝今月）
  const tried = {};        // 復習でいま選んだ答え { 問題id: 選んだ番号 }

  const $ = (s, el = document) => el.querySelector(s);
  const panelEl = $('#panel');

  // ---------- 小物 ----------
  function readLS(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
  function writeLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 保存できない環境では無視 */ } }
  function saveCache() { writeLS(LS_CACHE, { exams, cur, data, sha }); }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function uid() {
    return (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(16).slice(2) + Date.now().toString(16)).replace(/-/g, '').slice(0, 10);
  }
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
  function dayNum(s) { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; }
  function fromDayNum(n) { return new Date(n * 864e5).toISOString().slice(0, 10); }
  function fmtDate(s) { return isDate(s) ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : ''; }
  function fmtDateY(s) { return isDate(s) ? `${s.slice(0, 4)}.${Number(s.slice(5, 7))}.${Number(s.slice(8, 10))}` : ''; }
  function pct(p) { return Number.isFinite(p) ? Math.round(p * 100) : null; }
  // 合格ライン（資格ごと。なければ6割）以上なら黄緑
  function toneOf(rate) { return rate == null ? 'none' : rate >= (Number(view().passRate) || 0.6) ? 'good' : 'weak'; }
  const LETTERS = ['ア', 'イ', 'ウ', 'エ', 'オ', 'カ'];

  function normalize(d) {
    if (!d || typeof d !== 'object') return null;
    const e = EMPTY();
    d.exam = { ...e.exam, ...(d.exam || {}) };
    d.fields = (Array.isArray(d.fields) ? d.fields : []).filter(f => f && f.key).map(f => ({ key: String(f.key), name: f.name || f.key, en: f.en || '', topics: Array.isArray(f.topics) ? f.topics : [] }));
    if (!Number.isFinite(Number(d.passRate))) d.passRate = 0.6;
    d.videos = Array.isArray(d.videos) ? d.videos : [];
    d.next = d.next && typeof d.next === 'object' ? d.next : {};
    d.answers = Array.isArray(d.answers) ? d.answers : [];
    d.notes = Array.isArray(d.notes) ? d.notes : [];
    d.answers.forEach(a => {
      if (!a.id) a.id = uid();
      a.correct = !!a.correct;
      if (!Array.isArray(a.retries)) a.retries = [];
    });
    d.notes.forEach(n => { if (!n.id) n.id = uid(); n.done = !!n.done; });
    return d;
  }

  // ---------- いま見ているデータ（見本 or 本物） ----------
  function connected() { return !!(settings.repo && settings.path && settings.token); }
  function view() { return connected() ? data : (sample ||= makeSample()); }

  function fieldOf(key) { return view().fields.find(f => f.key === key) || null; }
  function fieldName(key) { return fieldOf(key)?.name || ''; }
  function title() { const d = view(); return d.short || d.name || '資格'; }
  // 試験日（決まっていればその日、なければ受験時期の始まり。どちらもなければ null）
  function examDay(d) { return isDate(d.exam.date) ? d.exam.date : isDate(d.exam.from) ? d.exam.from : null; }
  function daysLeft(d) { const e = examDay(d); return e ? Math.max(0, dayNum(e) - dayNum(today())) : null; }

  // 勉強した日：問題を解いた日・動画を見た日・復習した日・質問した日。日ごとの量も数える
  function studyDays(d) {
    const m = new Map();
    const add = (s, n = 1) => { if (isDate(s)) m.set(s, (m.get(s) || 0) + n); };
    d.answers.forEach(a => { add(a.date); a.retries.forEach(r => add(r.date)); });
    d.videos.forEach(v => add(v.date, 2));
    d.notes.forEach(n => add(n.date));
    return m;
  }
  // 節目：通算日数が節目に届いた日
  function milestoneHits(days) {
    const sorted = [...days.keys()].sort();
    const hits = [];
    sorted.forEach((s, i) => { if (MILESTONES.includes(i + 1)) hits.push({ n: i + 1, date: s }); });
    return hits;
  }

  function fieldStats(d, key) {
    const list = d.answers.filter(a => a.field === key);
    const correct = list.filter(a => a.correct).length;
    const f = fieldOf(key);
    const byTopic = Object.fromEntries(f.topics.map(t => [t, { n: 0, c: 0 }]));
    const extra = {};
    list.forEach(a => {
      const t = a.topic && byTopic[a.topic] ? byTopic[a.topic] : a.topic ? (extra[a.topic] ||= { n: 0, c: 0 }) : null;
      if (t) { t.n++; if (a.correct) t.c++; }
    });
    const covered = f.topics.filter(t => byTopic[t].n > 0).length;
    // 理解度：分野のすべての項目の正答率の平均（まだ解いていない項目は0として数える）。
    // 1問だけ解いて100%、のように実際より高く見えないようにするため
    const mastery = !list.length ? null : f.topics.length
      ? f.topics.reduce((t, k) => t + (byTopic[k].n ? byTopic[k].c / byTopic[k].n : 0), 0) / f.topics.length
      : correct / list.length;
    return { n: list.length, correct, rate: list.length ? correct / list.length : null, mastery, covered, cover: f.topics.length ? covered / f.topics.length : 0, byTopic, extra, list };
  }
  function pending(d) {
    const t = today();
    return d.answers.filter(a => !a.correct && a.review !== 'done')
      .map(a => ({ a, due: !a.date || a.date < t }))
      .sort((x, y) => (x.due !== y.due ? (x.due ? -1 : 1) : (x.a.date || '') < (y.a.date || '') ? -1 : 1));
  }

  // ---------- 見本（つなぐ前に雰囲気を見るため） ----------
  function makeSample() {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const end = dayNum(today());
    const d = EMPTY();
    Object.assign(d, { name: '見本の資格', short: '見本', passRate: 0.6, fields: SAMPLE_FIELDS, videosTitle: '動画', exam: { date: fromDayNum(end + 75), from: null, to: null } });
    const plan = { theory: .72, hardware: .55, software: .8, database: .4, network: 0, security: .66, management: 0, strategy: 0, kamokuB: .3 };
    const amount = { theory: 18, hardware: 12, software: 5, database: 6, network: 0, security: 4, management: 0, strategy: 0, kamokuB: 3 };
    for (const f of SAMPLE_FIELDS) {
      for (let i = 0; i < amount[f.key]; i++) {
        const date = fromDayNum(end - Math.floor(rnd() * 30));
        if (rnd() < .3) continue;
        const ok = rnd() < plan[f.key];
        d.answers.push({ id: uid(), date, field: f.key, topic: f.topics[Math.floor(rnd() * Math.min(f.topics.length, 5))], correct: ok,
          question: '（見本）ここに Duet が出した問題文が入ります。', choices: ['選択肢ア', '選択肢イ', '選択肢ウ', '選択肢エ'], answer: 2, chosen: ok ? 2 : 0,
          explanation: '（見本）ここに解説が入ります。', retries: [] });
      }
    }
    d.videos = [
      { date: fromDayNum(end - 20), field: 'theory', no: 3, title: '2進数の足し算・引き算、2の補数' },
      { date: fromDayNum(end - 6), field: 'hardware', no: 2, title: 'CPUの構成' },
    ];
    d.next = { weekday: 'ハードウェア 03', holiday: '基礎理論 05' };
    d.notes = [{ id: 'n1', date: fromDayNum(end - 2), field: 'theory', text: '（見本）2の補数で、なぜ「反転して1を足す」と負の数になるの？', answer: '', done: false }];
    return normalize(d);
  }

  // ---------- GitHub ----------
  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  }
  const repoApi = () => `https://api.github.com/repos/${settings.repo.trim()}`;
  // 安全対策：「..」や空の区切りを含む場所は受け付けない（GitHubの別の操作を呼ばせないため）
  function safePath(path) {
    const segs = String(path || '').trim().split('/');
    if (!segs.length || segs.some(x => !x || x === '.' || x === '..' || /[\\?#%]/.test(x))) throw new Error(`ファイルの場所「${path}」が正しくありません`);
    return segs;
  }
  function contentsUrl(path) { return `${repoApi()}/contents/${safePath(path).map(encodeURIComponent).join('/')}`; }
  function headers(extra = {}) {
    return { Authorization: `Bearer ${settings.token.trim()}`, Accept: 'application/vnd.github+json', ...extra };
  }

  async function getJson(path) {
    const res = await fetch(`${contentsUrl(path)}?_=${Date.now()}`, { cache: 'no-store', headers: headers() });
    if (res.status === 404) {
      const r = await fetch(repoApi(), { cache: 'no-store', headers: headers() });
      if (!r.ok) throw new Error(`リポジトリ「${settings.repo.trim()}」が見つからないか、トークンにこのリポジトリの権限がありません`);
      return null;
    }
    if (res.status === 401 || res.status === 403) throw new Error('トークンが無効か、権限が足りません');
    if (!res.ok) throw new Error(`読み込みに失敗しました（${res.status}）`);
    const j = await res.json();
    try { return { json: JSON.parse(b64decode(j.content)), sha: j.sha }; } catch { throw new Error(`「${path}」の形式が正しくありません`); }
  }
  function curExam() { return exams.find(e => e.key === cur) || exams[0] || null; }
  // 資格の一覧を読み、いま選んでいる資格の記録を読む
  async function loadData() {
    const idx = await getJson(settings.path.trim());
    if (!idx) { exams = []; data = EMPTY(); sha = null; return 'missing'; }
    exams = (Array.isArray(idx.json.exams) ? idx.json.exams : []).filter(e => e && e.key && e.path);
    const ex = curExam();
    if (!ex) { data = EMPTY(); sha = null; return 'noexam'; }
    cur = ex.key;
    const got = await getJson(ex.path);
    if (!got) { data = normalize({ name: ex.name, short: ex.short }); sha = null; return 'nofile'; }
    const parsed = normalize(got.json);
    if (!parsed) throw new Error('記録データの形式が正しくありません');
    if (!parsed.name) parsed.name = ex.name || '';
    if (!parsed.short) parsed.short = ex.short || '';
    data = parsed; sha = got.sha;
    return 'ok';
  }
  async function putData(d, message) {
    const ex = curExam();
    if (!ex) throw new Error('資格が選ばれていません');
    const res = await fetch(contentsUrl(ex.path), {
      method: 'PUT', cache: 'no-store', headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ message, content: b64encode(JSON.stringify(d, null, 2) + '\n'), ...(sha ? { sha } : {}) }),
    });
    if (res.status === 409 || res.status === 422) throw Object.assign(new Error('conflict'), { conflict: true });
    if (res.status === 403 || res.status === 404) throw new Error('保存できませんでした。トークンに書き込みの権限（Contents：Read and write）があるか確認してください');
    if (!res.ok) throw new Error(`保存に失敗しました（${res.status}）`);
    sha = (await res.json()).content.sha;
  }

  // 変更をその場で反映し、裏でGitHubに保存する（1回の変更＝1コミット）
  function commit(message, mutate) {
    if (!connected()) { toast('見本は保存できません。先に設定でGitHubとつないでください', 3000); openSettings(); return; }
    const before = JSON.stringify(data);
    mutate(data);
    saveCache();
    render();
    saveChain = saveChain.then(async () => {
      toast('保存しています…', 10000);
      try {
        try {
          await putData(data, message);
        } catch (e) {
          if (!e.conflict) throw e;
          // Duet や他の端末が先に書いていた：最新を読み直して、同じ変更をやり直す
          await loadData();
          mutate(data);
          await putData(data, message);
        }
        saveCache();
        render();
        toast('保存しました');
        return true;
      } catch (e) {
        data = normalize(JSON.parse(before));
        saveCache();
        render();
        toast(e.message === 'conflict' ? '他の変更とぶつかりました。読み込み直してください' : e.message, 5000);
        return false;
      }
    });
    return saveChain;
  }

  function toast(msg, ms = 1800) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ---------- 一覧 ----------
  function renderTop() {
    const d = view();
    const t = $('#exam-title');
    t.textContent = title();
    t.classList.toggle('can-switch', connected() && exams.length > 1);
    document.title = title();
    $('#stats').textContent = !connected() ? '見本を表示しています'
      : `${d.answers.length}問 · ${d.fields.filter(f => d.answers.some(a => a.field === f.key)).length}/${d.fields.length}分野`;
  }

  // 月めくりのカレンダー：勉強した日に色、今日に枠、試験日に金色
  function calHtml(d, days) {
    const t = today();
    const exam = examDay(d);
    const ym = calMonth || t.slice(0, 7);
    const [y, m] = ym.split('-').map(Number);
    const first = dayNum(`${ym}-01`);
    const last = dayNum(fromDayNum(Date.UTC(y, m, 1) / 864e5 - 1));
    const lead = (new Date(first * 864e5).getUTCDay() + 6) % 7; // 月曜はじまり
    const max = Math.max(1, ...days.values());
    let studied = 0;
    let cells = '<span class="cal-blank"></span>'.repeat(lead);
    for (let n = first; n <= last; n++) {
      const s = fromDayNum(n);
      const v = days.get(s) || 0;
      if (v) studied++;
      const cls = ['cal-day'];
      if (s === exam) cls.push('exam');
      else if (v) cls.push(v / max > .5 ? 'l2' : 'l1');
      else if (s > t) cls.push('future');
      if (s === t) cls.push('today');
      const wd = (lead + n - first) % 7;
      if (wd === 5) cls.push('sat');
      if (wd === 6) cls.push('sun');
      cells += `<span class="${cls.join(' ')}">${n - first + 1}</span>`;
    }
    // 前後の月：最初に勉強した月〜試験の月の範囲だけ動ける
    const firstStudy = [...days.keys()].sort()[0] || t;
    const minYm = (firstStudy < t ? firstStudy : t).slice(0, 7);
    const maxYm = (exam && exam > t ? exam : t).slice(0, 7);
    const shift = k => { const dt = new Date(Date.UTC(y, m - 1 + k, 1)); return dt.toISOString().slice(0, 7); };
    return `<div class="cal">
      <div class="cal-head">
        <button type="button" class="cal-nav" data-cal="${shift(-1)}" ${ym <= minYm ? 'disabled' : ''} aria-label="前の月">‹</button>
        <p class="cal-title">${y}年${m}月<small>${studied}日 勉強${ym !== t.slice(0, 7) ? ' · <button type="button" class="cal-today" data-cal="">今月へ</button>' : ''}</small></p>
        <button type="button" class="cal-nav" data-cal="${shift(1)}" ${ym >= maxYm ? 'disabled' : ''} aria-label="次の月">›</button>
      </div>
      <div class="cal-week">${['月', '火', '水', '木', '金', '土', '日'].map((w, i) => `<span class="${i === 5 ? 'sat' : i === 6 ? 'sun' : ''}">${w}</span>`).join('')}</div>
      <div class="cal-grid">${cells}</div>
      <div class="road-legend"><span class="dots"><i style="background:#d6e5a0"></i>少し <i style="background:var(--green)"></i>たくさん <i style="background:var(--orange)"></i>試験日</span></div>
    </div>`;
  }

  function milestoneHtml(days) {
    const t = today();
    const total = days.size;
    const hits = milestoneHits(days);
    const last = hits[hits.length - 1];
    if (last && dayNum(t) - dayNum(last.date) <= 2) {
      return `<p class="milestone">${last.date === t ? '今日' : fmtDate(last.date)}で、通算 <b>${last.n}日目</b>。${last.n === 1 ? '最初の一歩です。' : 'ここまで続いています。'}</p>`;
    }
    const nx = MILESTONES.find(m => m > total);
    return nx ? `<p class="milestone">次の節目「通算${nx}日」まで、あと <b>${nx - total}日</b>。</p>` : '';
  }

  function renderList(animate) {
    const d = view();
    const days = studyDays(d);
    const pend = pending(d);
    const dueN = pend.filter(p => p.due).length;
    const openNotes = d.notes.filter(n => !n.done).length;
    let i = 0;
    const delay = () => (animate ? `style="--d:${Math.min(i++, 12) * 45}ms"` : 'style="animation:none"');
    let html = '';
    if (!connected()) html += '<p class="sample-note">見本のデータです。右上の歯車からGitHubとつなぐと、自分の記録が表示されます。</p>';

    html += `<ul class="summary">
      <li data-exam-date><span class="big">${daysLeft(d) ?? '—'}${daysLeft(d) == null ? '' : '<i>日</i>'}</span><small>試験まで</small></li>
      <li><span class="big">${days.size}<i>日</i></span><small>通算で勉強</small></li>
      <li data-open="review"><span class="big${dueN ? ' weak' : ''}">${pend.length}<i>問</i></span><small>復習待ち</small></li>
    </ul>`;

    html += `<h2 class="sec-title">Calendar<small>${examDay(d) ? fmtDateY(examDay(d)) + ' まで' : '試験日は未定'}</small></h2>${calHtml(d, days)}${milestoneHtml(days)}`;

    html += `<h2 class="sec-title">Fields<small>分野別の理解度</small></h2>${d.fields.length ? '' : '<p class="empty">分野がまだ決まっていません。記録ファイルの fields に分野を書くと、ここに並びます。</p>'}<ul class="rows">${d.fields.map(f => {
      const s = fieldStats(d, f.key);
      const tn = toneOf(s.mastery);
      return `<li class="row" data-open="field" data-key="${esc(f.key)}" ${delay()}>
        <div><p class="row-name">${esc(f.name)}</p></div>
        <div class="row-fig">${s.mastery == null ? '<span class="pct none">未着手</span>' : `<span class="pct ${tn}">${pct(s.mastery)}<i>%</i></span>`}</div>
      </li>`;
    }).join('')}</ul>`;

    const nx = d.next || {};
    const lastV = [...d.videos].filter(v => isDate(v.date)).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    if (d.videos.length || nx.weekday || nx.holiday) html += `<h2 class="sec-title">Videos<small>${esc(d.videosTitle || '動画')}</small></h2>
      <dl class="mini-row" data-open="videos" style="cursor:pointer"><dt>見た動画</dt><dd>${d.videos.length}本${lastV ? `<span class="row-sub" style="margin-left:8px">最後 ${fmtDate(lastV.date)}</span>` : ''}</dd></dl>
      ${nx.weekday ? `<dl class="mini-row"><dt>次（平日）</dt><dd>${esc(nx.weekday)}</dd></dl>` : ''}
      ${nx.holiday ? `<dl class="mini-row"><dt>次（休日）</dt><dd>${esc(nx.holiday)}</dd></dl>` : ''}`;

    html += `<h2 class="sec-title">Notes<small>質問メモ</small></h2>
      <dl class="mini-row" data-open="notes" style="cursor:pointer"><dt>未解決</dt><dd>${openNotes}件<span class="row-sub" style="margin-left:8px">全${d.notes.length}件</span></dd></dl>`;

    $('#list').innerHTML = html;
  }

  // ---------- 詳細 ----------
  function renderPanel() {
    if (!panel) return;
    const d = view();
    let body = '<button class="back" data-act="back" type="button">← 一覧</button>';
    if (panel.kind === 'field') body += fieldPanel(d, panel.key);
    if (panel.kind === 'review') body += reviewPanel(d);
    if (panel.kind === 'notes') body += notesPanel(d);
    if (panel.kind === 'videos') body += videosPanel(d);
    $('#panel-body').innerHTML = body;
  }

  function fieldPanel(d, key) {
    const f = fieldOf(key);
    if (!f) return '';
    const s = fieldStats(d, key);
    const tn = toneOf(s.mastery);
    const topicRow = (name, t) => {
      const r = t.n ? t.c / t.n : null;
      return `<li class="topic"><span class="dot ${toneOf(r)}"></span><span class="t">${esc(name)}</span>
        <span class="f ${toneOf(r)}">${t.n ? `${pct(r)}% · ${t.n}問` : '未着手'}</span></li>`;
    };
    const wrong = s.list.filter(a => !a.correct && a.review !== 'done');
    return `
      <div class="hero">
        <p class="hero-kicker">${esc(f.en)}</p>
        <h2 class="hero-name">${esc(f.name)}</h2>
        <p class="hero-pl ${tn}">${s.mastery == null ? '—' : pct(s.mastery) + '<small>% 理解度</small>'}</p>
        <p class="hero-sub">${s.n ? `正答率 ${pct(s.rate)}%（${s.correct} / ${s.n}問）` : 'まだ解いていません'}<span class="arrow">·</span>カバー率 ${Math.round(s.cover * 100)}%（${s.covered}/${f.topics.length}）</p>
        <p class="panel-lead">理解度は、すべての項目の正答率の平均です（まだ解いていない項目は0%として数えます）。</p>
      </div>
      <h3 class="buys-title">Topics</h3>
      <ul class="topics">${f.topics.map(t => topicRow(t, s.byTopic[t])).join('')}${Object.entries(s.extra).map(([t, v]) => topicRow(t, v)).join('')}</ul>
      ${wrong.length ? `<h3 class="buys-title">Review · 復習待ち</h3><ul class="qcards">${wrong.map(a => qcardHtml(a, true)).join('')}</ul>` : ''}`;
  }

  function reviewPanel(d) {
    const pend = pending(d);
    return `
      <div class="hero">
        <p class="hero-kicker">Review</p>
        <h2 class="hero-name">復習待ちの問題</h2>
        <p class="hero-sub">${pend.length ? `${pend.length}問（うち今日の分 ${pend.filter(p => p.due).length}問）` : 'いまはありません'}</p>
        <p class="panel-lead">選択肢を押すと、その場で答え合わせをします。正解すると復習済みになります。</p>
      </div>
      <ul class="qcards">${pend.map(p => qcardHtml(p.a, false, p.due)).join('')}</ul>`;
  }

  function qcardHtml(a, compact, due) {
    const fname = fieldName(a.field);
    const choices = Array.isArray(a.choices) ? a.choices : [];
    const picked = tried[a.id];
    const done = picked != null;
    const ok = done && picked === a.answer;
    return `<li class="qcard" data-q="${esc(a.id)}">
      <p class="qcard-meta"><span>${esc(fname)}${a.topic ? (fname ? ' · ' : '') + esc(a.topic) : ''}</span><span class="${due ? 'due' : ''}">${fmtDate(a.date)}${due ? ' · 今日の復習' : ''}</span></p>
      <p class="qcard-q">${esc(a.question || '（問題文の記録がありません）')}</p>
      ${!compact && choices.length ? `<ul class="choices">${choices.map((c, i) => {
        const cls = done ? (i === a.answer ? 'is-right' : i === picked ? 'is-wrong' : '') : '';
        return `<li><button type="button" class="choice ${cls}" data-choice="${i}" ${done ? 'disabled' : ''}><b>${LETTERS[i] || i + 1}</b><span>${esc(c)}</span></button></li>`;
      }).join('')}</ul>` : ''}
      ${!compact && !choices.length && !done ? '<div class="qcard-actions"><button type="button" class="btn" data-act="reveal">答えを見る</button></div>' : ''}
      ${done || compact ? `<div class="explain">${done && choices.length ? `<b class="${ok ? 'good' : 'weak'}">${ok ? '正解です' : '不正解'}</b>　` : ''}答え：${esc(choices.length ? `${LETTERS[a.answer] || ''} ${choices[a.answer] ?? ''}` : (a.answerText || a.answer || '—'))}${a.explanation ? '\n' + esc(a.explanation) : ''}</div>` : ''}
      ${!compact && done ? `<div class="qcard-actions">
        ${ok ? '<button type="button" class="btn btn-primary" data-act="cleared">復習済みにする</button>'
          : !choices.length ? '<button type="button" class="btn" data-act="keep">まだ不安</button><button type="button" class="btn btn-primary" data-act="cleared">わかった</button>'
          : '<button type="button" class="btn" data-act="retry">もう一度</button><button type="button" class="btn" data-act="keep">あとで</button>'}
      </div>` : ''}
    </li>`;
  }

  function notesPanel(d) {
    const notes = [...d.notes].sort((a, b) => (a.done !== b.done ? (a.done ? 1 : -1) : (a.date || '') < (b.date || '') ? 1 : -1));
    return `
      <div class="hero">
        <p class="hero-kicker">Notes</p>
        <h2 class="hero-name">質問メモ</h2>
        <p class="panel-lead">勉強中に浮かんだ疑問をその場で残しておき、あとで Claude や Duet に聞きます。答えがわかったら書き足して「解決」にします。</p>
      </div>
      ${notes.length ? `<ul class="rows">${notes.map((n, i) => `
        <li class="note${n.done ? ' is-done' : ''}" data-note="${esc(n.id)}" style="--d:${Math.min(i, 12) * 40}ms">
          <p class="note-meta">${fmtDate(n.date)}${fieldName(n.field) ? ' · ' + esc(fieldName(n.field)) : ''}${n.done ? '<span class="done">解決</span>' : ''}</p>
          <p class="note-text">${esc(n.text)}</p>
          ${n.answer ? `<p class="note-ans">${esc(n.answer)}</p>` : ''}
        </li>`).join('')}</ul>` : '<p class="empty">まだありません。下の「質問を書く」から残せます。</p>'}
      <div class="detail-actions"><button type="button" class="btn btn-primary" data-act="add-note">質問を書く</button></div>`;
  }

  function videosPanel(d) {
    const vs = [...d.videos].sort((a, b) => ((a.date || '') < (b.date || '') ? 1 : -1));
    const nx = d.next || {};
    return `
      <div class="hero">
        <p class="hero-kicker">Videos</p>
        <h2 class="hero-name">${esc(d.videosTitle || '動画')}</h2>
        <p class="hero-sub">見た動画 ${vs.length}本</p>
      </div>
      ${nx.weekday ? `<dl class="mini-row"><dt>次（平日）</dt><dd>${esc(nx.weekday)}</dd></dl>` : ''}
      ${nx.holiday ? `<dl class="mini-row"><dt>次（休日）</dt><dd>${esc(nx.holiday)}</dd></dl>` : ''}
      <h3 class="buys-title">Watched</h3>
      <ul class="buys">${vs.map(v => `
        <li class="buy-row" style="cursor:default">
          <div><span class="d">${esc(fieldName(v.field) || v.field || '')} ${v.no != null ? esc(String(v.no).padStart(2, '0')) : ''}</span><span class="q">${esc(v.title || '')}</span></div>
          <div class="r"><small style="color:var(--muted)">${isDate(v.date) ? fmtDate(v.date) : esc(v.dateNote || '日付なし')}</small></div>
        </li>`).join('')}</ul>`;
  }

  function openPanel(kind, key) {
    panel = { kind, key };
    panelEl.hidden = false;
    panelEl.classList.remove('closing');
    panelEl.scrollTop = 0;
    document.body.classList.add('panel-open', 'locked');
    renderPanel();
    try { history.pushState({ panel: true }, ''); panelPushed = true; } catch { panelPushed = false; }
  }
  function closePanel(fromHistory = false) {
    if (!panel) return;
    panel = null;
    if (panelPushed && !fromHistory) { panelPushed = false; history.back(); }
    panelPushed = false;
    panelEl.classList.add('closing');
    document.body.classList.remove('panel-open', 'locked');
    setTimeout(() => { if (!panel) { panelEl.hidden = true; panelEl.classList.remove('closing'); } }, 330);
  }
  window.addEventListener('popstate', () => { if (panel) { panelPushed = false; closePanel(true); } });

  function render(animate = false) {
    renderTop();
    renderList(animate);
    renderPanel();
  }

  // ---------- 操作 ----------
  $('#list').addEventListener('click', e => {
    if (e.target.closest('[data-exam-date]')) { openExamDateForm(); return; }
    const cal = e.target.closest('[data-cal]');
    if (cal) { calMonth = cal.dataset.cal || null; renderList(false); return; }
    const el = e.target.closest('[data-open]');
    if (el) openPanel(el.dataset.open, el.dataset.key);
  });
  $('#settings-btn').addEventListener('click', () => openSettings());
  $('#exam-title').addEventListener('click', () => { if (connected() && exams.length > 1) openExamPicker(); });
  $('#add-btn').addEventListener('click', () => openNoteForm(null));
  panelEl.addEventListener('click', e => {
    const card = e.target.closest('[data-q]');
    const ch = e.target.closest('[data-choice]');
    if (card && ch) {
      tried[card.dataset.q] = Number(ch.dataset.choice);
      renderPanel();
      return;
    }
    const note = e.target.closest('[data-note]');
    if (note) { const n = view().notes.find(x => x.id === note.dataset.note); if (n) openNoteForm(n); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'back') { closePanel(); return; }
    if (act === 'add-note') { openNoteForm(null); return; }
    if (!card) return;
    const id = card.dataset.q;
    const a = view().answers.find(x => x.id === id);
    if (!a) return;
    if (act === 'reveal') { tried[id] = -1; renderPanel(); return; }
    if (act === 'retry') { delete tried[id]; renderPanel(); return; }
    if (act === 'keep' || act === 'cleared') {
      const picked = tried[id];
      const ok = act === 'cleared';
      delete tried[id];
      commit(`${title()}：復習${ok ? 'で正解' : 'で不正解'}（${fieldName(a.field)}${a.topic ? '・' + a.topic : ''}）`, dd => {
        const t = dd.answers.find(x => x.id === id);
        if (!t) return;
        t.retries.push({ date: today(), correct: ok, ...(picked >= 0 ? { chosen: picked } : {}) });
        if (ok) { t.review = 'done'; t.reviewedOn = today(); }
      });
    }
  });
  window.addEventListener('scroll', () => document.body.classList.toggle('scrolled', window.scrollY > 4), { passive: true });

  // ---------- モーダル・フォーム ----------
  const modal = $('#modal');
  const form = $('#form');
  let formState = null;

  function openModal() {
    form.innerHTML = formState.html(formState.draft);
    form.parentElement.scrollTop = 0;
    modal.hidden = false;
    modal.classList.remove('closing');
    document.body.classList.add('locked');
  }
  function closeModal() {
    return new Promise(res => {
      modal.classList.add('closing');
      setTimeout(() => {
        modal.hidden = true; modal.classList.remove('closing');
        if (!panel) document.body.classList.remove('locked');
        res();
      }, 280);
    });
  }
  modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });

  function confirmDialog(text, yesLabel = 'はい') {
    return new Promise(res => {
      const ov = $('#confirm');
      $('#confirm-text').textContent = text;
      $('#confirm-yes').textContent = yesLabel;
      ov.hidden = false;
      const finish = v => {
        ov.classList.add('closing');
        setTimeout(() => { ov.hidden = true; ov.classList.remove('closing'); }, 280);
        $('#confirm-yes').onclick = $('#confirm-no').onclick = null;
        res(v);
      };
      $('#confirm-yes').onclick = () => finish(true);
      $('#confirm-no').onclick = () => finish(false);
    });
  }
  function actionsHtml(submitLabel = '保存', withDelete = false) {
    return `<div class="form-actions">
      ${withDelete ? '<button type="button" class="btn-text-danger" data-form="delete">削除</button>' : ''}
      <div class="right">
        <button type="button" class="btn btn-ghost" data-form="cancel">やめる</button>
        <button type="submit" class="btn btn-primary">${submitLabel}</button>
      </div>
    </div>`;
  }
  function collect() {
    const fd = new FormData(form);
    if ('done' in formState.draft) formState.draft.done = false;
    for (const [k, v] of fd.entries()) formState.draft[k] = k === 'done' ? true : v;
  }
  form.addEventListener('click', async e => {
    const b = e.target.closest('[data-form]');
    if (!b) return;
    if (b.dataset.form === 'cancel') closeModal();
    if (b.dataset.form === 'delete' && await confirmDialog(formState.deleteText, formState.deleteLabel || '削除する')) { await closeModal(); formState.onDelete(); }
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    collect();
    const err = formState.validate ? formState.validate(formState.draft) : '';
    if (err) { toast(err, 2800); return; }
    const d = formState.draft;
    await closeModal();
    formState.onSubmit(d);
  });

  // --- 質問メモ ---
  function openNoteForm(n) {
    const isNew = !n;
    formState = {
      draft: n ? { field: n.field || '', text: n.text || '', answer: n.answer || '', done: !!n.done } : { field: panel?.kind === 'field' ? panel.key : '', text: '', answer: '', done: false },
      html: d => `<h3 class="form-title">${isNew ? '質問を書く' : '質問メモ'}</h3>
        <div class="kinds">${view().fields.map(f => `
          <label class="kind"><input type="radio" name="field" value="${esc(f.key)}"${f.key === d.field ? ' checked' : ''}><span>${esc(f.name)}</span></label>`).join('')}</div>
        <label class="field"><span>わからないこと</span><textarea name="text" rows="3" placeholder="例：2の補数で、なぜ反転して1を足すの？">${esc(d.text)}</textarea></label>
        ${isNew ? '' : `<label class="field"><span>わかったこと（任意）</span><textarea name="answer" rows="3">${esc(d.answer)}</textarea></label>
        <label class="check"><input type="checkbox" name="done"${d.done ? ' checked' : ''}>解決した</label>`}
        ${actionsHtml(isNew ? '残す' : '保存', !isNew)}`,
      validate: d => !String(d.text).trim() ? 'わからないことを書いてください' : '',
      onSubmit: d => {
        if (isNew) {
          if (!panel || panel.kind !== 'notes') openPanel('notes');
          commit(`${title()}：質問メモを追加`, dd => { dd.notes.push({ id: uid(), date: today(), field: d.field || null, text: d.text.trim(), answer: '', done: false }); });
        } else {
          commit(`${title()}：質問メモを${d.done && !n.done ? '解決に' : '更新'}`, dd => {
            const t = dd.notes.find(x => x.id === n.id);
            if (!t) return;
            Object.assign(t, { field: d.field || null, text: d.text.trim(), answer: String(d.answer || '').trim(), done: !!d.done });
            if (t.done && !n.done) t.doneOn = today();
          });
        }
      },
      deleteText: 'この質問メモを削除しますか？',
      onDelete: () => commit(`${title()}：質問メモを削除`, dd => { dd.notes = dd.notes.filter(x => x.id !== n.id); }),
    };
    openModal();
  }

  // --- 試験日 ---
  function openExamDateForm() {
    const d = view();
    const range = isDate(d.exam.from) ? `受験時期の予定：${fmtDateY(d.exam.from)}${isDate(d.exam.to) ? '〜' + fmtDateY(d.exam.to) : ''}` : '';
    formState = {
      draft: { date: d.exam.date || '' },
      html: dr => `<h3 class="form-title">試験日</h3>
        <label class="field"><span>受ける日</span><input name="date" type="date" value="${esc(dr.date)}" min="${today()}"></label>
        <p class="field-hint">${esc(range)}${range ? '。' : ''}決めると「試験まで○日」とカレンダーの印がこの日になります。</p>
        ${actionsHtml('決める', !!d.exam.date)}`,
      validate: dr => !isDate(dr.date) ? '日付を選んでください' : '',
      onSubmit: dr => commit(`${title()}：試験日を${fmtDateY(dr.date)}に設定`, dd => { dd.exam.date = dr.date; }),
      deleteText: '試験日を未定に戻しますか？',
      deleteLabel: '未定に戻す',
      onDelete: () => commit(`${title()}：試験日を未定に戻す`, dd => { dd.exam.date = null; }),
    };
    openModal();
  }

  // --- 資格の切り替え ---
  function openExamPicker() {
    formState = {
      draft: { exam: cur },
      html: d => `<h3 class="form-title">資格を切り替える</h3>
        <div class="exam-list">${exams.map(e => `
          <label class="exam-opt"><input type="radio" name="exam" value="${esc(e.key)}"${e.key === d.exam ? ' checked' : ''}><span><b>${esc(e.short || e.name || e.key)}</b>${e.name && e.short ? `<small>${esc(e.name)}</small>` : ''}</span></label>`).join('')}</div>
        ${actionsHtml('切り替える')}`,
      onSubmit: async d => {
        if (d.exam === cur) return;
        cur = d.exam;
        writeLS(LS_SETTINGS + '.cur', cur);
        closePanel();
        for (const k of Object.keys(tried)) delete tried[k];
        data = EMPTY(); sha = null;
        render(true);
        await refresh(false);
        render(true);
      },
    };
    openModal();
  }

  // --- 設定 ---
  function openSettings() {
    formState = {
      draft: { ...settings },
      html: d => `<h3 class="form-title">GitHubとつなぐ</h3>
        <label class="field"><span>記録データのリポジトリ</span><input name="repo" value="${esc(d.repo)}" placeholder="持ち主名/リポジトリ名" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <label class="field"><span>資格の一覧ファイルの場所</span><input name="path" value="${esc(d.path)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <label class="field"><span>GitHubアクセストークン</span><input name="token" type="password" value="${esc(d.token)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <p class="field-hint" style="margin-top:0">トークンはこの端末のブラウザの中だけに保存され、GitHub以外には送られません。読み取りだけの権限でも見られます（復習の記録と質問メモの保存には書き込みの権限が要ります）。</p>
        <div class="form-actions">
          ${settings.token ? '<button type="button" class="btn-text-danger" data-form="delete">この端末から消す</button>' : ''}
          <div class="right">
            <button type="button" class="btn btn-ghost" data-form="cancel">やめる</button>
            <button type="submit" class="btn btn-primary">つなぐ</button>
          </div>
        </div>`,
      validate: d => !/^[\w.-]+\/[\w.-]+$/.test(String(d.repo).trim()) ? 'リポジトリは「持ち主名/リポジトリ名」の形で入れてください'
        : !String(d.token).trim() ? 'トークンを入れてください' : '',
      onSubmit: async d => {
        settings = { repo: d.repo.trim(), path: (d.path || DEFAULT_PATH).trim(), token: d.token.trim() };
        writeLS(LS_SETTINGS, settings);
        await refresh(true);
      },
      deleteText: 'この端末から、トークンと記録データの控えを消します。よろしいですか？（GitHub上のデータは消えません）',
      deleteLabel: '消す',
      onDelete: () => {
        settings = { repo: '', path: DEFAULT_PATH, token: '' };
        try { localStorage.removeItem(LS_SETTINGS); localStorage.removeItem(LS_CACHE); } catch { /* 無視 */ }
        data = EMPTY(); sha = null; exams = []; cur = null;
        closePanel();
        render(true);
        toast('この端末から消しました');
      },
    };
    openModal();
  }

  async function refresh(announce) {
    if (!connected()) { if (announce) render(true); return; }
    const before = JSON.stringify(data);
    try {
      if (announce) toast('読み込んでいます…', 10000);
      const r = await loadData();
      saveCache();
      if (r === 'missing') toast(`「${settings.path.trim()}」が見つかりません`, 5000);
      else if (r === 'noexam') toast('資格の一覧に、まだ資格がありません', 5000);
      else if (r === 'nofile') toast(`「${curExam().path}」が見つかりません`, 5000);
      else if (announce) toast('つながりました', 2500);
      if (announce || JSON.stringify(data) !== before) render(true);
    } catch (e) {
      toast(e.message, 6000);
    }
  }

  // ---------- 起動 ----------
  render(true);
  requestAnimationFrame(() => document.body.classList.add('ready'));
  refresh(false);

  // アプリに戻ってきたら最新を読み込む（入力中・復習中は除く）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !modal.hidden || Object.keys(tried).length) return;
    refresh(false);
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
