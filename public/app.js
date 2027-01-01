import * as C from './shared/core.js';
import { ACCOUNTS, CATEGORIES, DOC_FIELDS, KESSAN_BY_CATEGORY, SCHEMES, TAX_CODES, defaultScheme } from './shared/master.js';

/* ---------- テンプレート(差込み値は必ずエスケープする) ---------- */
class Safe { constructor(s) { this.s = s; } }
const esc = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(esc).join('')
  : v == null || v === false ? '' : String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`));
const html = (parts, ...vals) => new Safe(parts.reduce((a, p, i) => a + esc(vals[i - 1]) + p));
const yen = (n) => (n == null ? '' : n.toLocaleString('ja-JP'));
const nz = (n) => (n ? yen(n) : '');
const ymd = C.showDate;
const dt = (at) => ymd(at.slice(0, 16)).replace('T', ' ');
const parseAmount = (s) => { const t = String(s).normalize('NFKC').replace(/[,\s円¥]/g, ''); return t === '' ? null : /^\d+$/.test(t) ? Number(t) : NaN; };
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

/* ---------- 状態と通信 ---------- */
const main = $('#main');
// 操作ログの指紋の控え。サーバー側の控えとは別に、このブラウザにも残す
const markKey = () => (ME.ledger === 1 ? 'logMark' : `logMark:${ME.ledger}`); // 1台を複数の利用者で使っても混ざらないよう、帳簿ごとに分ける
let ME = null, ledgers = null; // 利用者の情報と、管理者だけが読む全帳簿のバックアップの状況
let mismatch = null;
let rows = [], S = C.emptyState(), backup = null, year = null, draft = null;
const today = () => C.jstNow().slice(0, 10);

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('サーバーに接続できません。通信状態とログインの期限を確認し、画面を再読込してください。'); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error(data?.error ?? '応答が不正です。画面を再読込してください。'), { stale: data?.stale });
  return data;
}
const resetCount = () => backup?.resets?.length ?? 0;
async function saveMark() {
  if (mismatch) return;
  try { localStorage.setItem(markKey(), JSON.stringify({ seq: rows.length, hash: await C.logHash(rows), resets: resetCount() })); } catch (e) { console.warn(e); }
}
/** 控えの時点までの操作ログが変わっていないか確認し、変わっていなければ控えを進める。 */
async function verifyLog(mark) {
  mismatch = null;
  if (resetCount() > (mark?.resets ?? 0)) mark = null; // 控えた後に、管理者が原因を確認して警告を解除した
  for (const m of [backup?.mismatch, backup?.hash && backup, mark]) if (m && !await C.matchesMark(rows, m)) { mismatch = { ...m, local: m === mark }; return; } // local: このブラウザの控えだけが一致しない
  await saveMark();
}
async function load() {
  const marks = { ...localStorage }; // 他のタブの登録と前後しないよう、通信の前に読む
  const d = await api('/api/log');
  rows = d.rows; backup = d.backup; ME = d.user; S = C.buildState(rows);
  await verifyLog(JSON.parse(marks[markKey()] ?? null));
  if (ME.admin) ledgers = (await api('/api/ledgers').catch((e) => { console.warn(e); return {}; })).ledgers ?? null;
  const years = [...S.years.keys()].sort();
  if (!S.years.has(String(year))) {
    const saved = localStorage.getItem('year'), now = today().slice(0, 4);
    year = Number(years.includes(saved) ? saved : years.includes(now) ? now : years.at(-1)) || null;
  }
  $('#year').innerHTML = years.map((y) => `<option value="${y}"${Number(y) === year ? ' selected' : ''}>${y}年度</option>`).join('');
}
/** 操作をまとめて登録する。成功時は登録された行、失敗時は null。 */
async function commit(ops, message) {
  try {
    const r = await api('/api/commit', { baseSeq: S.seq, ops });
    for (const x of r.rows) { rows.push(x); C.applyRow(S, x); }
    await saveMark();
    toast(message);
    return r.rows;
  } catch (e) {
    if (e.stale) await load().catch(() => {});
    await alertBox(e.message);
    return null;
  }
}

let toastTimer;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 4000); }
function dialog(body, { ok = 'OK', cancel = true, danger = false, reason = false } = {}) {
  const d = $('#dialog');
  d.innerHTML = html`<form method="dialog">${body}
    ${reason && html`<label class="f">理由(必須)<input name="reason" required maxlength="200" autofocus></label>`}
    <div class="row">${cancel && html`<button value="" formnovalidate>やめる</button>`}<button class="${danger ? 'danger' : 'primary'}" value="ok">${ok}</button></div></form>`.s;
  d.returnValue = '';
  d.showModal();
  return new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'ok' ? (reason ? $('[name=reason]', d).value.trim() : true) : null), { once: true }));
}
const alertBox = (m) => dialog(html`<p class="pre">${m}</p>`, { cancel: false });

function download(name, content, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
/** 送信ボタンの二度押しを防ぎつつ処理する */
const onSubmit = (form, fn) => form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const b = $$('button', form).filter((x) => !x.disabled);
  b.forEach((x) => { x.disabled = true; });
  try { await fn(Object.fromEntries(new FormData(form))); } finally { b.forEach((x) => { x.disabled = false; }); }
});

/* ---------- 共通部品 ---------- */
const opts = (pairs, sel) => pairs.map(([v, t]) => html`<option value="${v}" ${new Safe(v === sel ? 'selected' : '')}>${t}</option>`);
const taxOpts = (sel) => opts(Object.entries(TAX_CODES).map(([k, t]) => [k, t.name]), sel);
const accountOpts = (sel) => Object.entries(CATEGORIES).map(([c, n]) => html`<optgroup label="${n}">${opts(C.sortedAccounts(S).filter((a) => a.category === c && (a.active || a.code === sel)).map((a) => [a.code, a.name]), sel)}</optgroup>`);
const schemeOpts = (sel) => opts(Object.entries(SCHEMES).map(([k, s]) => [k, s.name]), sel);
/**
 * 日付の入力欄。ブラウザ標準の欄は言語設定によって月/日/年になるため、年/月/日の文字入力とカレンダーを組み合わせる。
 * 送信する値は標準の欄(YYYY-MM-DD)が持ち、文字入力はそこへ写す。
 */
const dateInput = (name, value, { id, describedby, min, max, required, readonly } = {}) => html`<span class="date"><input type="text" class="ymd" ${id && new Safe(`id="${id}"`)} ${describedby && new Safe(`aria-describedby="${describedby}"`)} inputmode="text" maxlength="20" placeholder="年/月/日" value="${ymd(value)}" ${required && new Safe('required')} ${readonly && new Safe('readonly')}>
  <button type="button" class="cal" aria-label="カレンダーから選ぶ" ${readonly && new Safe('disabled')}></button><input type="date" name="${name}" value="${value}" min="${min}" max="${max}" tabindex="-1" aria-hidden="true"></span>`;
const dateParts = (el) => { const box = el.closest?.('.date'); return box && { text: $('.ymd', box), native: $('[type=date]', box) }; };
document.addEventListener('input', (ev) => {
  const p = dateParts(ev.target);
  if (!p) return;
  if (ev.target === p.native) { p.text.value = ymd(p.native.value); p.text.setCustomValidity(''); return; }
  const v = C.parseDate(p.text.value), { min, max } = p.native, out = v && ((min && v < min) || (max && v > max));
  p.text.setCustomValidity(!p.text.value.trim() || (v && !out) ? '' : v ? `${ymd(min)} から ${ymd(max)} までの日付を入力してください` : '日付は 2027/01/31 の形で入力してください');
  p.native.value = v && !out ? v : '';
}, true);
document.addEventListener('focusout', (ev) => { const p = dateParts(ev.target); if (p && ev.target === p.text && p.native.value) p.text.value = ymd(p.native.value); });
document.addEventListener('click', (ev) => {
  if (!ev.target.matches?.('button.cal')) return;
  const { native } = dateParts(ev.target);
  try { native.showPicker(); } catch { native.focus(); native.click(); }
});
const accLink = (code, y = year) => html`<a href="#/ledger/${code}/${y}">${C.accountName(S, code)}</a>`;
const entryLink = (e) => html`<a href="#/entry/${e.id}">${e.id}</a>`;
const flags = (e) => [
  C.isLate(e.createdAt, e.cur.date) && html`<span class="tag late">遅延入力</span> `,
  e.deleted ? html`<span class="tag void-tag">取消</span> ` : e.rev > 1 && html`<span class="tag">訂正あり</span> `,
  e.cur.source === 'opening' && html`<span class="tag">開始残高</span> `,
];
const warnBox = (list, cls = 'warn') => list.length > 0 && html`<div class="note ${cls}"><ul>${list.map((w) => html`<li>${w}</li>`)}</ul></div>`;
const caption = (extra = '') => html`<p class="muted small">${S.settings.businessName} / ${year}年分<span class="print-only"> / 出力 ${dt(C.jstNow())}</span>${extra}</p>`;

function journalTable(entries) {
  if (!entries.length) return html`<p class="muted">該当する仕訳はありません。</p>`;
  return html`<div class="scroll"><table class="journal"><thead><tr><th>日付</th><th>番号</th><th>借方科目</th><th class="n">借方金額</th><th>貸方科目</th><th class="n">貸方金額</th><th>摘要 / 取引先</th></tr></thead>
  ${entries.map((e) => {
    const d = e.cur.lines.filter((l) => l.side === 'D'), c = e.cur.lines.filter((l) => l.side === 'C'), n = Math.max(d.length, c.length);
    const tx = (l) => l && l.tax !== 'none' && html` <span class="muted small">${TAX_CODES[l.tax].name}</span>`;
    return html`<tbody class="g ${e.deleted ? 'void' : ''}">${Array.from({ length: n }, (_, i) => html`<tr>
      <td class="nw">${i === 0 && ymd(e.cur.date)}</td><td class="nw keep">${i === 0 && entryLink(e)}</td>
      <td>${d[i] && accLink(d[i].account, e.cur.year)}${tx(d[i])}</td><td class="n">${yen(d[i]?.amount)}</td>
      <td>${c[i] && accLink(c[i].account, e.cur.year)}${tx(c[i])}</td><td class="n">${yen(c[i]?.amount)}</td>
      <td class="${e.deleted ? 'keep' : ''}">${i === 0 && html`${e.cur.description}${e.cur.partner && html` <span class="muted">/ ${e.cur.partner}</span>`} ${flags(e)}`}</td></tr>`)}</tbody>`;
  })}</table></div>`;
}

/* ---------- 画面 ---------- */
const pages = {};

async function importFile(content) {
  let b;
  try { b = JSON.parse(content); } catch { throw new Error('書き出したファイル(JSON)ではありません'); }
  const st = await C.checkBackup(b);
  if (!st.years.size) throw new Error('ファイルに帳簿のデータがありません');
  const ok = await dialog(html`<h3>取り込みますか</h3><dl><dt>事業者名</dt><dd>${st.settings.businessName}</dd><dt>会計年度</dt><dd>${[...st.years.keys()].sort().join('、')}</dd><dt>仕訳</dt><dd>${C.entriesOf(st).length}件</dd><dt>操作ログ</dt><dd>${b.rows.length}件</dd><dt>書き出し日時</dt><dd>${b.exported_at}</dd></dl>
    <p>取り込んだ後にまとめて消すことはできません。</p>`, { ok: '取り込む' });
  if (!ok) return;
  await api('/api/import', b);
  await load();
  toast('取り込みました');
  if (location.hash.replace(/^#\/?/, '')) location.hash = '#/'; else route();
}
pages.setup = () => {
  const y = Math.max(2026, Number(today().slice(0, 4))); // 2026年分から対応している
  main.innerHTML = html`<h1>初期設定</h1>
  <p>最初に記帳する年度と事業者名を登録します。勘定科目は標準のものが用意され、後から追加や名称変更ができます。</p>
  <form class="panel"><div class="row">
    <label class="f">事業者名(屋号・氏名)<input name="businessName" required maxlength="60"></label>
    <label class="f">最初の会計年度<input name="year" class="short" inputmode="numeric" pattern="20[0-9]{2}" required value="${y}"></label>
    <label class="f">消費税の計算方法<select name="scheme">${schemeOpts(defaultScheme(y))}</select></label></div>
    <p class="actions"><button class="primary">帳簿を作成</button></p></form>
  <details><summary>書き出したデータを取り込む</summary><p>「帳簿データの控え」画面で書き出したファイルか、アプリの管理者から受け取ったバックアップを選ぶと、帳簿全体を取り込みます。</p>
  <p><label class="f">書き出したファイル(JSON)<input type="file" id="import" accept=".json,application/json"></label></p></details>${ME.admin && html`<p><a href="#/users">管理者メニューへ</a></p>`}`.s;
  const f = $('form');
  f.year.addEventListener('input', () => { f.scheme.value = defaultScheme(Number(f.year.value)); });
  onSubmit(f, async (d) => {
    const ops = [{ kind: 'settings', op: 'create', data: { businessName: d.businessName } }, { kind: 'year', op: 'create', key: d.year, data: { scheme: d.scheme } },
      ...ACCOUNTS.map((a) => ({ kind: 'account', op: 'create', key: a.code, data: a }))];
    if (await commit(ops, '帳簿を作成しました')) { await load(); location.hash = '#/years'; }
  });
  $('#import').addEventListener('change', async (ev) => {
    const input = ev.target, file = input.files[0];
    if (!file) return;
    input.disabled = true;
    try { await importFile(await file.text()); } catch (e) { await alertBox(e.message); } finally { input.disabled = false; input.value = ''; }
  });
};

function statusBox() {
  const st = C.inputStatus(S, today()), over = st.missing.filter((m) => m.over), soon = st.missing.filter((m) => !m.over);
  return html`<dl class="inline"><dt>最終入力日時</dt><dd>${st.last ? dt(st.last) : 'まだ入力がありません'}</dd><dt>最後の取引日</dt><dd>${st.lastDate ? ymd(st.lastDate) : '—'}</dd></dl>
  ${over.length > 0 && html`<div class="note bad">取引の入力がなく、1日の取引の入力期限を過ぎた月: ${over.map((m) => ymd(m.month)).slice(-12).join('、')}</div>`}
  ${soon.length > 0 && html`<div class="note warn">取引の入力がない月: ${soon.map((m) => `${ymd(m.month)}(1日の取引の入力期限は${ymd(m.deadline)})`).join('、')}</div>`}`;
}
/** 記録の異常に気づいた人への案内。管理者本人には、対応する画面を示す */
const askAdmin = () => (ME.admin ? html`入力を続けずに、管理者メニューの<a href="#/backup">バックアップ</a>で確認してください。` : '入力を続けずに、アプリの管理者へ連絡してください。');
/** 自動バックアップが3日以上止まっているか。まだ何も登録していない帳簿は対象にしない */
const isStale = (l) => (l.admin || l.count > 0) && Date.now() - Date.parse(l.backup?.checkedAt ?? l.createdAt ?? 0) > 3 * 86400000;
/** 管理者が対応する異常があるか */
const needsAdmin = () => ME.admin && (mismatch || !ledgers || ledgers.some((l) => l.backup?.mismatch || isStale(l)));

pages[''] = () => {
  const st = C.inputStatus(S, today()), open = C.openingStatus(S, year), k = C.kessan(S, year), warns = [...C.schemeCheck(S, year).warnings];
  if (open === 'stale') warns.unshift(`${year}年の開始残高が${year - 1}年の期末残高と一致していません。「年度と繰越」画面で開始残高を訂正してください。`);
  if (open === 'none') warns.unshift(`${year - 1}年からの残高繰越がまだです。「年度と繰越」画面で繰越してください。`);
  main.innerHTML = html`<div class="row between head"><h1>ホーム</h1><a class="btn primary" href="#/new">仕訳を入力</a></div>${caption()}${mismatch && !ME.admin && html`<div class="note bad">帳簿の記録が、以前の控えと一致しません。入力を続けずに、アプリの管理者へ連絡してください。</div>`}
    ${warnBox(warns)}
    <section class="overview"><div><h2>控除前の所得</h2><p class="hero">${yen(k.income)}<small>円</small></p></div>
      <dl><dt>収入</dt><dd>${yen(k.revenue)}円</dd><dt>仕入・経費</dt><dd>${yen(k.purchase + k.expenseTotal)}円</dd></dl></section>
    <h2>入力状況</h2>${statusBox()}
    <p>遅延入力(取引日から2か月を過ぎて登録)の仕訳: ${st.late ? html`<a href="#/journal?late=1&all=1">${st.late}件</a>` : '0件'}</p>
    <h2>最近入力した仕訳</h2>${journalTable(C.entriesOf(S, year).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 8))}`.s;
};

/* 仕訳入力・訂正 */
const blankLine = (side) => ({ side, account: '', amount: null, tax: 'none' });
pages.new = () => entryForm(draft ?? { date: today().startsWith(String(year)) ? today() : `${year}-12-31`, source: null, description: '', partner: '', lines: [blankLine('D'), blankLine('C')] });
pages.edit = (id) => { const e = S.entries.get(id); return e && !e.deleted ? entryForm(e.cur, e) : notFound(); };

function entryForm(src, editing = null) {
  draft = null;
  const y = editing ? editing.cur.year : year, opening = src.source === 'opening';
  let lines = structuredClone(src.lines);
  main.innerHTML = html`<h1>${editing ? `仕訳の訂正 ${editing.id}` : opening ? '開始残高の登録' : '仕訳入力'}</h1>
  ${!editing && !opening && statusBox()}
  <form autocomplete="off"><div class="row">
    <label class="f">取引日${dateInput('date', src.date, { min: `${y}-01-01`, max: `${y}-12-31`, required: true, readonly: opening })}</label>
    <label class="f grow">摘要<input name="description" class="wide" maxlength="200" value="${src.description}"></label>
    <label class="f grow">取引先<input name="partner" list="partners" maxlength="100" value="${src.partner}"></label>
    <datalist id="partners">${[...new Set(C.entriesOf(S).map((e) => e.cur.partner).filter(Boolean))].map((p) => html`<option value="${p}">`)}</datalist></div>
  <div class="slip"><div class="sides"><section data-side="D"><h2>借方</h2><div class="lines"></div><div class="sum"><span>借方合計</span><span class="t"></span></div><p><button type="button" data-add="D">行を追加</button></p></section>
  <section data-side="C"><h2>貸方</h2><div class="lines"></div><div class="sum"><span>貸方合計</span><span class="t"></span></div><p><button type="button" data-add="C">行を追加</button></p></section></div>
  ${!opening && html`<div class="row taxrow"><span class="small muted">消費税の行を自動で追加:</span><button type="button" data-tax="in">税込で入力した</button><button type="button" data-tax="ex">税抜で入力した</button></div>`}
  <div id="diff" class="note" aria-live="polite"></div></div>
  ${editing && html`<label class="f reason">訂正の理由(必須)<input name="reason" class="wide" required maxlength="200"></label>`}
  <p class="actions row"><button class="primary" name="go">${editing ? '訂正を登録' : '登録'}</button>${editing && html`<a class="btn" href="#/entry/${editing.id}">やめる</a>`}</p></form>`.s;
  const form = $('form');

  const totals = () => {
    const t = { D: 0, C: 0 };
    for (const l of lines) t[l.side] += l.amount || 0;
    for (const s of ['D', 'C']) $(`[data-side=${s}] .t`).textContent = yen(t[s]);
    const box = $('#diff'), ok = t.D > 0 && t.D === t.C;
    box.className = `note ${ok ? 'ok' : t.D === t.C ? '' : 'warn'}`;
    box.textContent = ok ? '貸借が一致しています。' : t.D === t.C ? '金額を入力してください。' : `貸借の差額: ${yen(Math.abs(t.D - t.C))}円(${t.D > t.C ? '貸方' : '借方'}が不足)`;
  };
  const draw = () => {
    for (const s of ['D', 'C']) $(`[data-side=${s}] .lines`).innerHTML = html`${lines.map((l, i) => l.side === s && html`<div class="line" data-i="${i}">
      <select data-k="account" aria-label="勘定科目"><option value="">科目を選択</option>${accountOpts(l.account)}</select>
      <input class="amt" data-k="amount" inputmode="numeric" aria-label="金額" placeholder="金額" value="${yen(l.amount)}">
      <select data-k="tax" aria-label="税区分">${taxOpts(l.tax)}</select><button type="button" class="quiet" data-del="${i}">行を削除</button></div>`)}`.s;
    totals();
  };
  form.addEventListener('input', (ev) => {
    const row = ev.target.closest('.line'), k = ev.target.dataset.k;
    if (!row) return;
    const l = lines[row.dataset.i];
    if (k === 'amount') {
      // 借方・貸方が1行ずつの単純仕訳では、反対側の金額も合わせる
      const before = l.amount, other = lines.length === 2 && lines.find((x) => x.side !== l.side);
      l.amount = parseAmount(ev.target.value);
      if (other && (other.amount === null || other.amount === before)) { other.amount = l.amount; $(`[data-i="${lines.indexOf(other)}"] .amt`).value = Number.isNaN(l.amount) ? '' : yen(l.amount); }
      totals();
    } else {
      l[k] = ev.target.value;
      if (k === 'account' && !opening) {
        const def = S.accounts.get(l.account)?.defaultTax ?? 'none';
        l.tax = S.years.get(String(y)).scheme === 'exempt' && TAX_CODES[def].type ? (TAX_CODES[def].type === 'sale' ? 'exempt_period' : 'none') : def;
        $('[data-k=tax]', row).value = l.tax;
      }
    }
  });
  form.addEventListener('focusout', (ev) => { if (ev.target.dataset.k === 'amount') { const n = parseAmount(ev.target.value); if (n) ev.target.value = yen(n); } });
  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (b?.dataset.add) lines.push(blankLine(b.dataset.add));
    else if (b?.dataset.del) lines.splice(Number(b.dataset.del), 1);
    else if (b?.dataset.tax) {
      const next = C.addTaxLines(S, lines, b.dataset.tax === 'in');
      if (next.length === lines.length) { toast('消費税の行を追加できません。税区分が「課税…」の行に金額を入力してください。消費税の行がすでにある場合は追加しません'); return; }
      lines = next;
    } else return;
    draw();
  });
  onSubmit(form, async (f) => {
    const data = { year: y, date: f.date, source: src.source, description: f.description, partner: f.partner, lines };
    const op = editing ? { kind: 'entry', op: 'update', key: editing.id, reason: f.reason, data } : { kind: 'entry', op: 'create', data };
    const { errors } = C.prepareOp(S, op);
    if (errors.length) return alertBox(errors.join('\n'));
    const w = C.entryWarnings(S, data, today(), editing?.id);
    if (w.length && !await dialog(html`<h3>登録前の確認</h3>${warnBox(w)}`, { ok: 'このまま登録', cancel: true })) return;
    const r = await commit([op], editing ? '訂正を登録しました' : '登録しました');
    if (r) location.hash = `#/entry/${r[0].key}`;
  });
  draw();
}

/* 仕訳のCSV取込 */
pages.import = () => {
  main.innerHTML = html`<h1>CSV取込</h1>
    <p>ファイルを選ぶと内容を確認できます。「登録」を押すまで帳簿には記録されません。一度に取り込めるのは${C.IMPORT_MAX}件までです。</p>
    <p class="row"><label class="f">CSVファイル<input type="file" id="file" accept=".csv,text/csv"></label><button id="sample">見本をダウンロード</button></p>
    <div id="result" aria-live="polite"></div>
    <p class="muted small">列の意味は<a href="#/docs/operation-manual">操作説明書</a>にあります。</p>`.s;
  const box = $('#result');
  $('#sample').addEventListener('click', () => download('仕訳取込_見本.csv', `\ufeff${C.IMPORT_COLUMNS.join(',')}\r\n1,${year}/01/31,売掛金,110000,対象外,売上,100000,課税売上10%,1月分,見本商事,通常\r\n1,${year}/01/31,,,,仮受消費税,10000,課税売上10%,1月分,見本商事,通常\r\n`));
  $('#file').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    box.innerHTML = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    let src;
    try { src = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { src = new TextDecoder('shift_jis').decode(buf); } // Excelの既定の文字コード
    const r = C.readImport(rows, src, today());
    if (r.errors.length) {
      box.innerHTML = html`<p>取り込めない箇所があります。ファイルを直して、もう一度選んでください。</p>${warnBox(r.errors.slice(0, 50), 'bad')}${r.errors.length > 50 && html`<p>ほか${r.errors.length - 50}件</p>`}`.s;
      return;
    }
    const lines = (d, s) => d.lines.filter((l) => l.side === s), total = r.entries.reduce((a, e) => a + C.totalOf(e.data), 0);
    box.innerHTML = html`${warnBox(r.warnings.map((w) => `${w.message}(${w.nos.length}件: 取引No ${w.nos.slice(0, 20).join('、')}${w.nos.length > 20 ? ' ほか' : ''})`))}
      <div class="row between"><p><b>${r.entries.length}件 / 合計 ${yen(total)}円</b></p><button class="primary" id="go">${r.entries.length}件を登録</button></div>
      <div class="scroll"><table class="journal"><thead><tr><th>取引No</th><th>日付</th><th>借方科目</th><th class="n">借方金額</th><th>貸方科目</th><th class="n">貸方金額</th><th>摘要 / 取引先</th></tr></thead>
      ${r.entries.map(({ no, data }) => {
        const d = lines(data, 'D'), c = lines(data, 'C');
        const cells = (l) => html`<td>${l && C.accountName(S, l.account)}${l && l.tax !== 'none' && html` <span class="muted small">${TAX_CODES[l.tax].name}</span>`}</td><td class="n">${yen(l?.amount)}</td>`;
        return html`<tbody class="g">${Array.from({ length: Math.max(d.length, c.length) }, (_, i) => html`<tr><td>${i === 0 && no}</td><td class="nw">${i === 0 && ymd(data.date)}</td>${cells(d[i])}${cells(c[i])}
          <td>${i === 0 && html`${data.description}${data.partner && html` <span class="muted">/ ${data.partner}</span>`}${data.source === 'opening' && html` <span class="tag">開始残高</span>`}`}</td></tr>`)}</tbody>`;
      })}</table></div>`.s;
    $('#go').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      if (await dialog(html`<h3>${r.entries.length}件の仕訳を登録しますか</h3><p>登録した記録は消せません。誤りは1件ずつ訂正・取消します。</p>`, { ok: '登録する' })
        && await commit(r.entries.map(({ data }) => ({ kind: 'entry', op: 'create', data })), `${r.entries.length}件を登録しました`)) { location.hash = '#/journal'; return; }
      b.disabled = false;
    });
  });
};

pages.entry = (id) => {
  const e = S.entries.get(id);
  if (!e) return notFound();
  const linesTable = (r, prev) => html`<div class="scroll"><table><thead><tr><th>借貸</th><th>勘定科目</th><th class="n">金額</th><th>税区分</th></tr></thead><tbody>${r.data.lines.map((l) => {
    const changed = prev && !prev.lines.some((p) => JSON.stringify(p) === JSON.stringify(l));
    return html`<tr class="${changed ? 'changed' : ''}"><td>${l.side === 'D' ? '借方' : '貸方'}</td><td><a href="#/ledger/${l.account}/${e.cur.year}">${C.accountNameAt(S, l.account, r.seq)}</a></td><td class="n">${yen(l.amount)}</td><td>${TAX_CODES[l.tax].name}</td></tr>`;
  })}</tbody></table></div>`;
  const fld = (r, prev, k, name) => html`<dt>${name}</dt><dd><span class="${prev && prev[k] !== r.data[k] ? 'changed' : ''}">${(k === 'date' ? ymd(r.data[k]) : r.data[k]) || '(空欄)'}</span></dd>`;
  const last = e.revs.at(-1);
  main.innerHTML = html`<div class="row between head"><h1>仕訳 ${e.id}</h1><div class="row"><button data-act="copy">複写して入力</button>${!e.deleted && html`<a class="btn" href="#/edit/${e.id}">訂正</a><button class="danger" data-act="del">取消(削除)</button>`}</div></div>
    ${e.deleted && html`<div class="note bad">この仕訳は ${dt(last.at)} に取消されました。理由: ${last.reason}</div>`}
    <dl>${fld(last, null, 'date', '取引日')}${fld(last, null, 'description', '摘要')}${fld(last, null, 'partner', '取引先')}
    <dt>登録日時</dt><dd>${dt(e.createdAt)}(取引日から${C.elapsedDays(e.createdAt, e.cur.date)}日 / 入力期限 ${ymd(C.inputDeadline(e.cur.date))}) ${flags(e)}</dd></dl>
    ${linesTable(last)}
    <h2>訂正・削除の履歴</h2><p class="muted small">新しい順。直前の版から変わった箇所に色を付けています。</p>
    ${[...e.revs].reverse().map((r) => { const prev = e.revs[r.rev - 2]?.data; return html`<div class="rev"><p><b>第${r.rev}版 ${C.OPS[r.op]}</b> ${dt(r.at)} <span class="muted small">操作者 ${r.actor} / 操作ログ ${r.seq}番</span>${r.reason && html`<br>理由: ${r.reason}`}</p>
      ${r.op !== 'delete' && html`<dl>${fld(r, prev, 'date', '取引日')}${fld(r, prev, 'description', '摘要')}${fld(r, prev, 'partner', '取引先')}</dl>${linesTable(r, prev)}`}</div>`; })}`.s;
  $('[data-act=copy]').addEventListener('click', () => { draft = { ...structuredClone(e.cur), source: null, date: e.cur.year === year ? e.cur.date : `${year}-12-31` }; location.hash = '#/new'; });
  $('[data-act=del]')?.addEventListener('click', async () => {
    const reason = await dialog(html`<h3>仕訳 ${e.id} を取消しますか</h3><p>集計から除かれます。内容と取消の記録は履歴に残ります。</p>`, { ok: '取消する', danger: true, reason: true });
    if (reason && await commit([{ kind: 'entry', op: 'delete', key: e.id, reason }], '取消しました')) route();
  });
};

const checkbox = (q, n, label) => html`<label class="check"><input type="checkbox" name="${n}" value="1" ${new Safe(q.get(n) ? 'checked' : '')}>${label}</label>`;
/** 仕訳帳と総勘定元帳に共通の検索条件 */
const commonFilter = (q) => ({ from: q.get('from'), to: q.get('to'), min: parseAmount(q.get('min') ?? ''), max: parseAmount(q.get('max') ?? ''), partner: q.get('partner'), noPartner: !!q.get('nopartner') });
const commonFields = (q) => html`<label class="f">取引日(から)${dateInput('from', q.get('from'))}</label><label class="f">取引日(まで)${dateInput('to', q.get('to'))}</label>
    <label class="f">金額(以上)<input class="amt" name="min" inputmode="numeric" value="${q.get('min')}"></label><label class="f">金額(以下)<input class="amt" name="max" inputmode="numeric" value="${q.get('max')}"></label>
    <label class="f">取引先<input name="partner" value="${q.get('partner')}"></label>`;
/** フォームの検索条件をURLの形にする。金額が正しくなければ知らせて null を返す。 */
function filterQuery(form) {
  if (!form.reportValidity()) return null;
  const d = [...new FormData(form)].filter(([, v]) => v);
  if (d.some(([k, v]) => ['min', 'max'].includes(k) && Number.isNaN(parseAmount(v)))) { alertBox('金額は整数で入力してください'); return null; }
  return String(new URLSearchParams(d));
}

pages.journal = (_, q) => {
  const f = {
    ...commonFilter(q), year: q.get('all') ? null : year, text: q.get('text'),
    account: q.get('account'), late: !!q.get('late'), revised: !!q.get('revised'), deleted: !!q.get('deleted'),
  };
  const list = C.search(S, f), chk = (n, label) => checkbox(q, n, label);
  main.innerHTML = html`<h1>仕訳帳</h1><form class="filter panel"><div class="row">
    ${commonFields(q)}<label class="f">摘要<input name="text" value="${f.text}"></label>
    <label class="f">勘定科目<select name="account"><option value="">すべて</option>${accountOpts(f.account)}</select></label></div>
    <div class="row checks">${chk('all', '全年度')}${chk('deleted', '取消済みも表示')}${chk('late', '遅延入力のみ')}${chk('revised', '訂正・取消ありのみ')}${chk('nopartner', '取引先が空欄のみ')}<button class="primary">検索</button><a class="btn" href="#/journal">条件を消す</a></div>
    <p class="muted small">入力した条件すべてに一致する仕訳を表示します。「取引先」は摘要も検索します。</p></form>
    <div class="row between"><div>${caption()}<p>${list.length}件 / 合計 ${yen(list.filter((e) => !e.deleted).reduce((a, e) => a + C.totalOf(e.cur), 0))}円${f.deleted && '(取消分を除く)'}</p></div><button id="csv">CSV出力</button></div>${journalTable(list)}`.s;
  $('form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const query = filterQuery(ev.target);
    if (query !== null) location.hash = `#/journal?${query}`;
  });
  $('#csv').addEventListener('click', () => download(`仕訳帳_${f.year ?? '全年度'}.csv`, C.journalCsv(S, list)));
};

pages.ledger = (arg, q) => {
  const [code, y] = (arg ?? '').split('/');
  if (y && S.years.has(y) && Number(y) !== year) setYear(Number(y));
  const used = C.trialBalance(S, year).rows.map((r) => r.account.code), acc = S.accounts.has(code) ? code : used[0];
  const f = commonFilter(q), filtered = [...q.values()].some(Boolean), target = code === 'all' ? 'all' : acc;
  const books = (code === 'all' ? used : acc ? [acc] : []).map((c) => [c, C.ledger(S, year, c, f)]).filter(([, L]) => !filtered || L.rows.length);
  main.innerHTML = html`<h1>総勘定元帳</h1><form class="filter panel"><div class="row"><label class="f">勘定科目<select id="acc"><option value="all">使用中の全科目</option>${accountOpts(code === 'all' ? null : acc)}</select></label>
    ${commonFields(q)}</div>
    <div class="row checks">${checkbox(q, 'nopartner', '取引先が空欄のみ')}<button class="primary">検索</button><a class="btn" href="#/ledger/${target}">条件を消す</a></div>
    <p class="muted small">入力した条件すべてに一致する行を表示します。金額は各行の借方・貸方と照合します。「取引先」は摘要も検索します。</p></form>
    <div class="row between"><p>${filtered && `条件に一致した${books.reduce((n, [, L]) => n + L.rows.length, 0)}行だけを表示しています。残高は全取引から計算した金額です。`}</p><button id="csv">CSV出力(${code === 'all' ? '全科目' : '表示中の科目'})</button></div>
    ${books.length ? books.map(([, L]) => html`<h2>${L.account.name} <span class="muted small">${L.account.code}</span></h2>${caption()}<div class="scroll"><table class="broad">
      <thead><tr><th>日付</th><th>仕訳番号</th><th>相手科目</th><th>摘要 / 取引先</th><th class="n">借方</th><th class="n">貸方</th><th class="n">残高</th></tr></thead><tbody>
      ${L.rows.map((r) => html`<tr><td class="nw">${ymd(r.entry.cur.date)}</td><td class="nw">${entryLink(r.entry)}</td><td>${r.counter}</td><td>${r.entry.cur.description}${r.entry.cur.partner && html` <span class="muted">/ ${r.entry.cur.partner}</span>`} ${flags(r.entry)}</td><td class="n">${nz(r.debit)}</td><td class="n">${nz(r.credit)}</td><td class="n">${yen(r.balance)}</td></tr>`)}
      <tr class="total"><td colspan="4">${filtered ? '表示した行の合計' : '合計'}</td><td class="n">${yen(L.debit)}</td><td class="n">${yen(L.credit)}</td><td class="n">${!filtered && yen(L.balance)}</td></tr></tbody></table></div>`) : html`<p class="muted">${filtered ? '該当する行はありません。' : 'この年度の仕訳はまだありません。'}</p>`}`.s;
  if (code === 'all') $('#acc').value = 'all';
  const go = () => { const query = filterQuery($('form.filter')); if (query !== null) location.hash = `#/ledger/${$('#acc').value}${query && `?${query}`}`; };
  $('form.filter').addEventListener('submit', (ev) => { ev.preventDefault(); go(); });
  $('#acc').addEventListener('change', go);
  $('#csv').addEventListener('click', () => download(`総勘定元帳_${year}_${code === 'all' ? '全科目' : C.accountName(S, acc)}.csv`, C.ledgerCsv(S, year, books.map(([c]) => c), f)));
};

pages.trial = () => {
  const t = C.trialBalance(S, year);
  main.innerHTML = html`<h1>残高試算表</h1>${caption()}<div class="scroll"><table><thead><tr><th class="n">借方残高</th><th class="n">借方合計</th><th>勘定科目</th><th class="n">貸方合計</th><th class="n">貸方残高</th><th class="n">うち開始残高</th></tr></thead><tbody>
    ${t.rows.map((r) => html`<tr><td class="n">${nz(r.endD)}</td><td class="n">${nz(r.debit)}</td><td>${accLink(r.account.code)}</td><td class="n">${nz(r.credit)}</td><td class="n">${nz(r.endC)}</td><td class="n">${nz(r.opening)}</td></tr>`)}
    <tr class="total"><td class="n">${yen(t.endD)}</td><td class="n">${yen(t.debit)}</td><td>合計</td><td class="n">${yen(t.credit)}</td><td class="n">${yen(t.endC)}</td><td></td></tr></tbody></table></div>
    <p class="muted small">借方合計・貸方合計は期中の取引です。残高は開始残高を含みます。</p>`.s;
};

pages.kessan = () => {
  const k = C.kessan(S, year), r = (l, n, cls = '') => html`<tr class="${cls}"><td>${l}</td><td class="n">${yen(n)}</td></tr>`, warns = [];
  if (k.assetTotal.end !== k.liabTotal.end) warns.push('貸借対照表の資産合計と負債・資本合計が一致していません。');
  if (k.deprTotal !== k.deprBooked) warns.push(`減価償却の計算欄の必要経費算入額(${yen(k.deprTotal)}円)と、減価償却費の仕訳(${yen(k.deprBooked)}円)が一致していません。`);
  if (C.taxDraft(S, year)) warns.push('仮受消費税・仮払消費税が精算されていません。「消費税」画面から決算整理仕訳を登録してください。');
  main.innerHTML = html`<h1>決算書転記</h1>${caption()}${warnBox(warns)}
    <p class="muted small">確定申告書等作成コーナーの入力順に合わせています。丸数字は令和7年分までの一般用様式の目安です。実際の画面の科目名と照合して入力してください。</p>
    <div class="cols"><section><h2>1. 損益計算書</h2><table class="narrow"><tbody>${r('① 売上(収入)金額(雑収入を含む)', k.revenue, 'total')}${r('　うち雑収入', k.misc)}${r('③ 仕入金額', k.purchase)}${r('⑦ 差引金額', k.gross, 'total')}
    ${k.expenses.map((e) => r(e.label, e.amount))}${r('㉜ 経費計', k.expenseTotal, 'total')}${r('㉝ 差引金額(青色申告特別控除前の所得)', k.income, 'total')}</tbody></table></section>
    <section><h2>2. 月別売上(収入)金額及び仕入金額</h2><table class="narrow"><thead><tr><th>月</th><th class="n">売上(収入)金額</th><th class="n">仕入金額</th></tr></thead><tbody>${k.monthly.map((m, i) => html`<tr><td>${i + 1}月</td><td class="n">${yen(m.sales)}</td><td class="n">${yen(m.purchase)}</td></tr>`)}
    <tr><td>雑収入</td><td class="n">${yen(k.misc)}</td><td></td></tr><tr class="total"><td>計</td><td class="n">${yen(k.revenue)}</td><td class="n">${yen(k.purchase)}</td></tr></tbody></table></section></div>
    <h2>3. 減価償却費の計算</h2>${k.depr.length ? html`<div class="scroll"><table><thead><tr><th>資産の名称</th><th>取得年月</th><th class="n">取得価額</th><th>償却方法</th><th class="n">耐用年数</th><th class="n">償却期間</th><th class="n">本年分の償却費</th><th class="n">事業専用割合</th><th class="n">必要経費算入額</th><th class="n">未償却残高</th></tr></thead><tbody>
    ${k.depr.map((d) => html`<tr><td><a href="#/assets/${d.id}">${d.asset.name}</a></td><td>${ymd(d.asset.acquired.slice(0, 7))}</td><td class="n">${yen(d.asset.cost)}</td><td>${d.asset.method}</td><td class="n">${d.asset.life}年</td><td class="n">${d.months}/12月</td><td class="n">${yen(d.normal)}</td><td class="n">${d.ratio}%</td><td class="n">${yen(d.expense)}</td><td class="n">${yen(d.book)}</td></tr>`)}
    <tr class="total"><td colspan="8">計</td><td class="n">${yen(k.deprTotal)}</td><td></td></tr></tbody></table></div>` : html`<p class="muted">${year}年の償却額が登録された資産はありません。<a class="no-print" href="#/assets">減価償却資産を登録</a></p>`}
    <h2>4. 貸借対照表</h2><div class="cols">${[['資産の部', k.assets, k.assetTotal], ['負債・資本の部', k.liabs, k.liabTotal]].map(([t, xs, sum]) => html`<section><h3>${t}</h3><table class="narrow"><thead><tr><th>科目</th><th class="n">期首(1月1日)</th><th class="n">期末(12月31日)</th></tr></thead><tbody>${xs.map((x) => html`<tr><td>${x.label}</td><td class="n">${yen(x.open)}</td><td class="n">${yen(x.end)}</td></tr>`)}<tr class="total"><td>合計</td><td class="n">${yen(sum.open)}</td><td class="n">${yen(sum.end)}</td></tr></tbody></table></section>`)}</div>`.s;
};

pages.tax = () => {
  const t = C.taxSummary(S, year), b = C.schemeCheck(S, year), d = C.taxDraft(S, year), sel = t.selected;
  const rows3 = [['消費税額(国税)', (s) => t.national], ['控除税額', (s) => s.deduction], ['納付税額(国税)', (s) => s.nationalDue], ['納付税額(地方)', (s) => s.localDue]];
  main.innerHTML = html`<h1>消費税</h1>${caption()}${warnBox(b.warnings)}
    <h2>課税売上高</h2><table class="narrow"><thead><tr><th>区分</th><th class="n">税抜売上</th><th class="n">仮受消費税</th><th class="n">課税標準額(千円未満切捨て)</th></tr></thead><tbody>
    ${[['課税売上10%', t.r10], ['課税売上8%(軽減)', t.r8]].map(([n, r]) => html`<tr><td>${n}</td><td class="n">${yen(r.net)}</td><td class="n">${yen(r.tax)}</td><td class="n">${yen(r.base)}</td></tr>`)}
    <tr class="total"><td>計</td><td class="n">${yen(t.r10.net + t.r8.net)}</td><td class="n">${yen(t.booked)}</td><td class="n">${yen(t.r10.base + t.r8.base)}</td></tr></tbody></table>
    <dl><dt>免税売上(輸出等)</dt><dd>${yen(t.detail.s_export.net)}円</dd><dt>免税期間の売上</dt><dd>${yen(t.detail.exempt_period.net)}円</dd><dt>仮払消費税</dt><dd>${yen(t.purchaseTax)}円</dd><dt>基準期間(${b.base}年)の課税売上高</dt><dd>${b.amount === null ? '未入力' : `${yen(b.amount)}円(${b.manual ? '手入力' : '帳簿から集計'})`}</dd></dl>
    <h2>納付税額の試算</h2><div class="scroll"><table class="narrow"><thead><tr><th></th>${t.schemes.map((s) => html`<th class="n">${s.name}${s.key === sel.key && '(選択中)'}</th>`)}</tr></thead><tbody>
    ${rows3.map(([n, f]) => html`<tr><td>${n}</td>${t.schemes.map((s) => html`<td class="n">${yen(f(s))}</td>`)}</tr>`)}<tr class="total"><td>納付税額 合計</td>${t.schemes.map((s) => html`<td class="n">${yen(s.total)}</td>`)}</tr>
    <tr><td>適用できる年分</td>${t.schemes.map((s) => html`<td class="n">${s.to === 9999 ? '届出が必要' : `${s.from}〜${s.to}年`}</td>`)}</tr></tbody></table></div>
    <p class="muted small">国税・地方税をそれぞれ百円未満切捨てで計算するため、「仮受消費税×割合」より少し小さくなることがあります。貸倒れ、売上返還、中間納付、一般課税には対応していません。確定額は申告書作成コーナーの結果を使ってください。</p>
    <h2>決算整理仕訳</h2>${d ? html`<p>仮受・仮払消費税を精算し、納付税額(${sel.name}: ${yen(sel.total)}円)を未払消費税に計上する仕訳を作ります。差額は雑収入(不足時は雑費)になります。すべての取引を入力した後に作ってください。ボタンを押すと仕訳入力の画面が開き、そこで「登録」を押すまで記録されません。</p><p><button id="draft" class="primary">決算整理仕訳を作る</button></p>` : html`<p class="muted">精算する仮受・仮払消費税の残高はありません。</p>`}`.s;
  $('#draft')?.addEventListener('click', () => { draft = d; location.hash = '#/new'; });
};

pages.assets = (id) => {
  const a = S.assets.get(id);
  if (id && id !== 'new' && !a) return notFound();
  if (!id) {
    main.innerHTML = html`<div class="row between head"><h1>減価償却資産</h1><a class="btn primary" href="#/assets/new">資産を登録</a></div>
    <p>決算書に転記する資産と、年ごとの償却額を登録します。償却費の仕訳は自動では作られないので、「仕訳入力」で登録してください。</p>
    ${S.assets.size ? html`<div class="scroll"><table><thead><tr><th>名称</th><th>取得日</th><th class="n">取得価額</th><th class="n">耐用年数</th><th>入力済みの年</th></tr></thead><tbody>${[...S.assets].map(([k, x]) => html`<tr><td><a href="#/assets/${k}">${x.name}</a></td><td>${ymd(x.acquired)}</td><td class="n">${yen(x.cost)}</td><td class="n">${x.life}年</td><td>${x.years.map((y) => y.year).join('、') || 'なし'}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">登録された資産はありません。</p>`}`.s;
    return;
  }
  const ys = structuredClone(a?.years ?? []);
  if (!ys.some((y) => y.year === year)) ys.push({ year, months: 12, normal: null, ratio: ys.at(-1)?.ratio ?? '', expense: null });
  main.innerHTML = html`<h1>${a ? `減価償却資産 ${a.name}` : '減価償却資産の登録'}</h1><form class="panel" autocomplete="off"><div class="row">
    <label class="f">名称<input name="name" required maxlength="60" value="${a?.name}"></label><label class="f">取得日${dateInput('acquired', a?.acquired, { required: true })}</label>
    <label class="f">取得価額<input name="cost" class="amt" inputmode="numeric" required value="${yen(a?.cost)}"></label><label class="f">耐用年数<input name="life" class="short" inputmode="numeric" required value="${a?.life}"></label>
    <label class="f">償却方法<input name="method" value="${a?.method ?? '定額法'}"></label></div>
    <h2>年ごとの償却額</h2><div class="scroll"><table><thead><tr><th>年</th><th>償却期間(月)</th><th>本年分の償却費(全体)</th><th>事業専用割合(%)</th><th>必要経費算入額</th></tr></thead><tbody>${ys.sort((p, q) => p.year - q.year).map((y) => html`<tr data-y><td><input class="short" data-k="year" inputmode="numeric" aria-label="年" value="${y.year}"></td><td><input class="short" data-k="months" inputmode="numeric" aria-label="償却期間" value="${y.months}"></td><td><input class="amt" data-k="normal" inputmode="numeric" aria-label="本年分の償却費" value="${yen(y.normal)}"></td><td><input class="short" data-k="ratio" inputmode="decimal" aria-label="事業専用割合" value="${y.ratio}"></td><td><input class="amt" data-k="expense" inputmode="numeric" aria-label="必要経費算入額" value="${yen(y.expense)}"></td></tr>`)}</tbody></table></div>
    <p class="muted small">償却費が空欄の年は登録しません。別の年を入力するには、画面左上の会計年度を切り替えます。</p>
    <p class="actions row"><button class="primary">登録</button><a class="btn" href="#/assets">やめる</a></p></form>`.s;
  onSubmit($('form'), async (d) => {
    const years = $$('[data-y]').map((tr) => Object.fromEntries($$('input', tr).map((i) => [i.dataset.k, i.dataset.k === 'ratio' ? i.value.normalize('NFKC').trim() : parseAmount(i.value)]))).filter((y) => y.normal !== null || y.expense !== null);
    const data = { name: d.name, acquired: d.acquired, cost: parseAmount(d.cost), life: parseAmount(d.life), method: d.method, years };
    if (await commit([a ? { kind: 'asset', op: 'update', key: id, data } : { kind: 'asset', op: 'create', data }], '資産を登録しました')) location.hash = '#/assets';
  });
};

pages.accounts = (code) => {
  const a = S.accounts.get(code), isNew = code === 'new';
  if (code && !a && !isNew) return notFound();
  const kName = (x) => KESSAN_BY_CATEGORY[x.category].find(([k]) => k === x.kessan)?.[1];
  if (!code) {
    main.innerHTML = html`<div class="row between head"><h1>勘定科目</h1><a class="btn primary" href="#/accounts/new">科目を追加</a></div>${Object.entries(CATEGORIES).map(([c, n]) => html`<h2>${n}</h2><div class="scroll"><table><thead><tr><th>コード</th><th>科目名</th><th>決算書の対応欄</th><th>既定の税区分</th><th></th></tr></thead><tbody>
    ${C.sortedAccounts(S).filter((x) => x.category === c).map((x) => html`<tr><td>${x.code}</td><td>${accLink(x.code)} ${!x.active && html`<span class="tag void-tag">使用しない</span>`}</td><td>${kName(x)}</td><td>${TAX_CODES[x.defaultTax].name}</td><td><a href="#/accounts/${x.code}">変更</a></td></tr>`)}</tbody></table></div>`)}`.s;
    return;
  }
  const x = a ?? { category: 'expense', kessan: 'free', defaultTax: 'p10', active: true };
  const next = (c) => { const h = ACCOUNTS.find((z) => z.category === c).code[0]; for (let i = 1; i < 100; i++) { const k = h + String(i).padStart(2, '0'); if (!S.accounts.has(k)) return k; } return ''; };
  main.innerHTML = html`<h1>${isNew ? '科目を追加' : `科目の変更 ${a.name}`}</h1><form class="panel"><div class="row">
    <label class="f">区分<select name="category" ${new Safe(isNew ? '' : 'disabled')}>${opts(Object.entries(CATEGORIES), x.category)}</select></label>
    <label class="f">コード<input name="code" class="short" value="${a?.code ?? next(x.category)}" ${new Safe(isNew ? '' : 'readonly')}></label>
    <label class="f">科目名<input name="name" required maxlength="30" value="${a?.name}"></label>
    <label class="f">決算書の対応欄<select name="kessan" ${new Safe(a?.role ? 'disabled' : '')}>${opts(KESSAN_BY_CATEGORY[x.category], x.kessan)}</select></label>
    <label class="f">既定の税区分<select name="defaultTax">${taxOpts(x.defaultTax)}</select></label>
    ${!a?.role && html`<label class="check"><input type="checkbox" name="active" ${new Safe(x.active ? 'checked' : '')}>使用する</label>`}</div>
    ${!isNew && html`<p class="muted small">名称を変えると、過去の帳簿も新しい名称で表示されます。仕訳の履歴には当時の名称が残ります。</p>`}
    <p class="actions row"><button class="primary">登録</button><a class="btn" href="#/accounts">やめる</a></p></form>`.s;
  const f = $('form');
  f.category.addEventListener('change', () => { f.code.value = next(f.category.value); f.kessan.innerHTML = html`${opts(KESSAN_BY_CATEGORY[f.category.value], null)}`.s; });
  onSubmit(f, async () => {
    const data = { name: f.name.value, category: f.category.value, kessan: f.kessan.value, defaultTax: f.defaultTax.value, active: a?.role ? true : f.active.checked };
    if (await commit([{ kind: 'account', op: isNew ? 'create' : 'update', key: f.code.value, data }], '科目を登録しました')) location.hash = '#/accounts';
  });
};

pages.years = () => {
  const ys = [...S.years.keys()].sort().map(Number), next = ys.at(-1) + 1, label = { na: '前年の帳簿なし', none: '未繰越', ok: '前年期末と一致', stale: '前年期末と不一致' };
  main.innerHTML = html`<h1>年度と繰越</h1>${ys.map((y) => {
    const v = S.years.get(String(y)), st = C.openingStatus(S, y), o = C.openingEntry(S, y);
    return html`<section class="panel"><h2>${y}年</h2><form data-year="${y}"><div class="row"><label class="f">消費税の計算方法<select name="scheme">${schemeOpts(v.scheme)}</select></label>
      <label class="f">基準期間(${y - 2}年)の課税売上高<input class="amt" name="baseSales" inputmode="numeric" placeholder="${ys.includes(y - 2) ? '帳簿から集計' : '未入力'}" value="${yen(v.baseSales)}"></label><button>設定を保存</button></div></form>
      <p>開始残高: ${o ? html`${entryLink(o)} ` : ''}${label[st]} ${st === 'none' ? html`<button class="primary" data-carry="${y}">${y - 1}年から繰越</button>` : st === 'stale' ? html`<button class="primary" data-carry="${y}">${y - 1}年の期末残高に合わせて訂正</button>` : st === 'na' && !o ? html`<button data-open="${y}">開始残高を入力</button>` : ''}</p></section>`;
  })}
  <h2>次の年度</h2><form id="add" class="panel"><div class="row"><label class="f">年度<input class="short" name="year" value="${next}" readonly></label><label class="f">消費税の計算方法<select name="scheme">${schemeOpts(defaultScheme(next))}</select></label><button class="primary">${next}年度を追加して残高を繰越</button></div></form>
  <p class="muted small">繰越した後に前年の仕訳を訂正すると、開始残高が「前年期末と不一致」になります。その横に出るボタンで訂正してください。</p>
  <h2>事業者名</h2><form id="biz" class="panel"><div class="row"><label class="f">事業者名(屋号・氏名)<input name="businessName" required maxlength="60" value="${S.settings.businessName}"></label><button>保存</button></div></form>`.s;
  const unsettled = async (y) => !C.taxDraft(S, y) || await dialog(html`<p>${y}年の仮受・仮払消費税が精算されていません。先に「消費税」画面で決算整理仕訳を登録することをおすすめします。このまま繰越しますか。</p>`, { ok: 'このまま繰越' });
  $$('[data-year]').forEach((f) => onSubmit(f, async (d) => {
    if (await commit([{ kind: 'year', op: 'update', key: f.dataset.year, data: { scheme: d.scheme, baseSales: parseAmount(d.baseSales) } }], '設定を保存しました')) route();
  }));
  $$('[data-carry]').forEach((b) => b.addEventListener('click', async () => {
    const y = Number(b.dataset.carry), cur = C.openingEntry(S, y), data = C.openingDraft(S, y);
    if (!data) return alertBox('繰越す残高がありません。開始残高の仕訳を取消してください。');
    if (!await unsettled(y - 1)) return;
    if (await commit([cur ? { kind: 'entry', op: 'update', key: cur.id, reason: `${y - 1}年の期末残高の変更を反映`, data } : { kind: 'entry', op: 'create', data }], '開始残高を登録しました')) route();
  }));
  $$('[data-open]').forEach((b) => b.addEventListener('click', () => {
    const y = Number(b.dataset.open);
    setYear(y);
    draft = { year: y, date: `${y}-01-01`, source: 'opening', description: '開始残高', partner: '', lines: [{ ...blankLine('D'), account: '104' }, { ...blankLine('C'), account: '301' }] };
    location.hash = '#/new';
  }));
  onSubmit($('#add'), async (d) => {
    if (!await unsettled(next - 1)) return;
    const data = C.openingDraft(S, next), ops = [{ kind: 'year', op: 'create', key: d.year, data: { scheme: d.scheme } }];
    if (data) ops.push({ kind: 'entry', op: 'create', data });
    if (await commit(ops, `${next}年度を追加しました`)) { await load(); setYear(next); route(); }
  });
  onSubmit($('#biz'), async (d) => { if (await commit([{ kind: 'settings', op: 'update', key: 'main', data: { ...S.settings, ...d } }], '保存しました')) route(); });
};

const KINDS = { entry: '仕訳', account: '勘定科目', year: '年度', asset: '減価償却資産', settings: '事業者名・書類の記入内容' };
pages.history = () => {
  const changed = C.entriesOf(S, year, true).filter((e) => e.rev > 1);
  const revs = changed.flatMap((e) => e.revs.slice(1).map((r) => ({ e, r }))).sort((a, b) => b.r.seq - a.r.seq);
  const brief = (d, seq) => html`${ymd(d.date)} ${d.description} ${d.partner && `/ ${d.partner}`}<br>${['D', 'C'].map((s) => html`${s === 'D' ? '借' : '貸'} ${d.lines.filter((l) => l.side === s).map((l) => `${C.accountNameAt(S, l.account, seq)} ${yen(l.amount)}`).join('、')}<br>`)}`;
  main.innerHTML = html`<div class="row between head"><h1>訂正・削除履歴</h1><button id="csv">全仕訳の履歴をCSV出力</button></div>${caption()}
    ${revs.length ? html`<div class="scroll"><table class="broad"><thead><tr><th>仕訳番号</th><th>操作</th><th>操作日時</th><th>理由</th><th>訂正前</th><th>訂正後</th></tr></thead><tbody>${revs.map(({ e, r }) => { const p = e.revs[r.rev - 2]; return html`<tr><td class="nw">${entryLink(e)}</td><td class="nw">${C.OPS[r.op]}</td><td class="nw">${dt(r.at)}</td><td>${r.reason}</td><td>${brief(p.data, p.seq)}</td><td>${r.op === 'delete' ? '(取消)' : brief(r.data, r.seq)}</td></tr>`; })}</tbody></table></div>` : html`<p class="muted">${year}年に訂正・取消した仕訳はありません。</p>`}
    <p class="no-print">科目や年度の変更も含むすべての操作は<a href="#/log">操作ログ</a>にあります。</p>`.s;
  $('#csv').addEventListener('click', () => download(`訂正削除履歴_${year}.csv`, C.historyCsv(S, year)));
};

pages.log = (_, q) => {
  const all = !!q.get('all'), log = [...rows].reverse(), shown = all ? log : log.slice(0, 100);
  main.innerHTML = html`<h1>操作ログ</h1><p class="no-print"><a href="#/history">訂正・削除履歴へ戻る</a></p><p class="muted small">全年度のすべての登録・訂正・取消を記録した、変更できないログです。${rows.length}件中${shown.length}件を表示。${!all && rows.length > 100 && html`<a href="#/log?all=1">すべて表示</a>`}</p>
    <div class="scroll"><table class="broad"><thead><tr><th class="n">番号</th><th>日時</th><th>対象</th><th>操作</th><th>理由</th><th>操作者</th></tr></thead><tbody>${shown.map((r) => html`<tr><td class="n">${r.seq}</td><td class="nw">${ymd(r.at.slice(0, 19)).replace('T', ' ')}</td><td>${KINDS[r.kind]} ${r.kind === 'entry' ? html`<a href="#/entry/${r.key}">${r.key}</a>` : r.kind === 'settings' ? '' : r.kind === 'account' ? `${r.key} ${JSON.parse(r.data).name}` : r.key}</td><td class="nw">${C.OPS[r.op]}(第${r.rev}版)</td><td>${r.reason}</td><td>${r.actor}</td></tr>`)}</tbody></table></div>`.s;
};

async function checkFile(content) {
  let b;
  try { b = JSON.parse(content); } catch { throw new Error('書き出したファイル(JSON)ではありません'); }
  await C.checkBackup(b); // ファイルの問題を、通信の失敗より先に知らせる
  const r = await C.compareBackup(b, (await api('/api/log')).rows); // 他のタブや端末での登録も含めて比べる
  const count = (t) => (t ? `${yen(t.entries)}件(取消 ${yen(t.deleted)}件)` : '—'), end = (t) => (t ? `${yen(t.endD)} / ${yen(t.endC)}` : '—');
  return html`${r.diff
    ? html`<div class="note bad">今の帳簿と一致しません。${r.diff > b.rows.length + r.added ? `ファイルにある操作ログ${r.diff}番以降が、今の帳簿にありません。` : `最初の違いは操作ログ${r.diff}番です。`}ほかの人の帳簿のファイルでなければ、${askAdmin()}</div>`
    : html`<div class="note ok">ファイルは壊れておらず、操作ログ${yen(b.rows.length)}件はすべて今の帳簿と一致しました。</div>`}
    <dl><dt>書き出し日時</dt><dd>${b.exported_at}</dd></dl>
    <div class="scroll"><table><thead><tr><th>年度</th><th class="n">仕訳(ファイル)</th><th class="n">仕訳(今の帳簿)</th><th class="n">期末残高 借方 / 貸方(ファイル)</th><th class="n">期末残高 借方 / 貸方(今の帳簿)</th></tr></thead>
    <tbody>${r.years.map((y) => html`<tr><td>${y.year}</td><td class="n">${count(y.file)}</td><td class="n">${count(y.now)}</td><td class="n">${end(y.file)}</td><td class="n">${end(y.now)}</td></tr>`)}</tbody></table></div>
    ${!r.diff && r.added > 0 && html`<p class="muted small">ファイルを書き出した後に${yen(r.added)}件の操作があるため、件数や残高が違うことがあります。</p>`}`.s;
}
pages.data = () => {
  main.innerHTML = html`<h1>帳簿データの控え</h1><p>自分の帳簿の全データを、訂正・取消の履歴も含めて1つのファイルに書き出します。バックアップはアプリの管理者が行うので、手元にも残したいときだけ使ってください。</p>
    <p class="row"><button class="primary" id="dl">全データを書き出す</button></p>
    <h2>書き出したファイルを確認</h2><p>ファイルが壊れていないか、今の帳簿と一致するかを調べます。帳簿は変わりません。</p>
    <p><label class="f">書き出したファイル(JSON)<input type="file" id="check" accept=".json,application/json"></label></p><div id="checked" role="status"></div>
    <h2>改ざんの確認</h2>
    ${mismatch ? html`<div class="note bad">操作ログの1〜${mismatch.seq}番が、以前の控えと一致しません。${askAdmin()}${mismatch.local && !ME.admin && html`<p>一致しないのは、このブラウザの控えだけです。管理者と原因を確認してから解除してください。</p><p><button class="danger" id="forget">警告を解除</button></p>`}</div>` : html`<div class="note ok">帳簿の記録が後から書き換えられていないかを、自動で確認しています。異常はありません。</div>`}
    <details><summary>確認に使う値</summary><dl><dt>操作ログの件数</dt><dd>${rows.length}件</dd><dt>指紋(SHA-256)</dt><dd class="hash" id="hash"></dd></dl></details>`.s;
  $('#check').addEventListener('change', async (ev) => {
    const input = ev.target, file = input.files[0], out = $('#checked');
    if (!file) return;
    input.disabled = true; out.textContent = '確認中…';
    try { out.innerHTML = html`<h3>${file.name}</h3>`.s + await checkFile(await file.text()); }
    catch (e) { out.innerHTML = html`<h3>${file.name}</h3><div class="note bad">確認できませんでした。${e.message}</div>`.s; }
    finally { input.disabled = false; input.value = ''; }
  });
  $('#dl').addEventListener('click', async () => download(`ledger-${today()}.json`, JSON.stringify(await C.makeBackup(rows, C.jstNow())), 'application/json'));
  $('#forget')?.addEventListener('click', async () => {
    if (!await dialog(html`<h3>警告を解除しますか</h3><p>今の内容を、このブラウザの新しい控えにします。</p>`, { ok: '解除する', danger: true })) return;
    localStorage.removeItem(markKey());
    try { await load(); route(); } catch (e) { alertBox(e.message); }
  });
  const hashBox = $('#hash');
  C.logHash(rows).then((h) => { hashBox.textContent = h; });
};

/* ---------- 管理者用の画面(帳簿の内容は出さない) ---------- */
const LIST_ERROR = html`<div class="note bad">利用者の一覧を読み込めませんでした。<code>migrations/</code> の反映を確認し、画面を再読込してください。</div>`;
async function saveUser(body, message) {
  try { ({ ledgers } = await api('/api/ledgers', body)); toast(message); route(); } catch (e) { await alertBox(e.message); }
}
pages.users = () => {
  main.innerHTML = html`<h1>利用者</h1><p>登録した人は、それぞれ自分の帳簿だけを使えます。</p>
    ${!ledgers ? LIST_ERROR : html`<div class="scroll"><table><thead><tr><th>メールアドレス</th><th>状態</th><th>登録日</th><th></th></tr></thead><tbody>${ledgers.map((l) => html`<tr><td>${l.email}</td>
      <td>${l.admin ? '管理者' : !l.active ? '停止中' : l.count ? '利用中' : '初期設定前'}</td><td>${l.createdAt ? ymd(l.createdAt.slice(0, 10)) : '—'}</td>
      <td>${!l.admin && html`<div class="row"><button data-mail="${l.id}">アドレスを変更</button><button data-active="${l.id}">${l.active ? '停止' : '再開'}</button></div>`}</td></tr>`)}</tbody></table></div>
    <h2>利用者を追加</h2><form id="add" class="panel"><div class="row"><label class="f grow">メールアドレス<input class="wide" type="email" name="email" required maxlength="254" autocomplete="off"></label><button class="primary">追加</button></div></form>
    <p>追加した人がログインできるように、Cloudflareの管理画面のAccessのポリシーにも同じメールアドレスを追加してください。</p>
    <p class="muted small">停止すると、その人は帳簿を開けなくなります。データは消えません。</p>`}`.s;
  const find = (id) => ledgers.find((l) => l.id === Number(id));
  if (ledgers) onSubmit($('#add'), (d) => saveUser({ email: d.email }, '利用者を追加しました'));
  $$('[data-active]').forEach((b) => b.addEventListener('click', async () => {
    const l = find(b.dataset.active);
    if (!l.active || await dialog(html`<h3>利用を停止しますか</h3><p>${l.email} は帳簿を開けなくなります。後から再開できます。</p>`, { ok: '停止する', danger: true })) await saveUser({ id: l.id, active: !l.active }, l.active ? '停止しました' : '再開しました');
  }));
  $$('[data-mail]').forEach((b) => b.addEventListener('click', async () => {
    const l = find(b.dataset.mail);
    const ok = await dialog(html`<h3>メールアドレスを変更</h3><p>${l.email} の帳簿を、新しいアドレスの人が使うようになります。同じ人のアドレスが変わったときだけ変更してください。</p><label class="f">新しいメールアドレス<input type="email" name="email" required maxlength="254" autocomplete="off"></label>`, { ok: '変更する' });
    if (ok) await saveUser({ id: l.id, email: $('#dialog [name=email]').value }, 'メールアドレスを変更しました');
  }));
};
pages.backup = () => {
  const list = ledgers?.map((l) => (l.admin && mismatch && !l.backup?.mismatch ? { ...l, backup: { ...l.backup, mismatch } } : l)) ?? [], bad = list.filter((l) => l.backup?.mismatch), stale = list.filter(isStale);
  // 全員分を1つの状態にまとめる。最終確認は、いちばん遅れている帳簿に合わせる
  const used = list.filter((l) => l.admin || l.count), at = (k) => used.map((l) => l.backup?.[k]).filter(Boolean).sort();
  const checked = at('checkedAt').length === used.length && at('checkedAt')[0], saved = at('savedAt').at(-1);
  const [cls, name] = bad.length ? ['bad', '控えと不一致'] : stale.length ? ['bad', '保存できていません'] : checked ? ['ok', '正常'] : ['', '次の自動実行を待っています'];
  main.innerHTML = html`<h1>バックアップ</h1><p>利用者全員のデータを、毎日 3:15 に自動で保存します。</p>${!ledgers && LIST_ERROR}
    ${stale.length > 0 && html`<div class="note bad">3日以上、自動バックアップを確認できていません${stale.length < used.length && `(${stale.map((l) => l.email).join('、')})`}。Cloudflareの管理画面でCronの実行履歴を確認してください。</div>`}
    ${bad.map((l) => html`<div class="note bad"><p>${l.email} の帳簿の操作ログの1〜${l.backup.mismatch.seq}番が、以前の控えと一致しません。データベースが直接書き換えられたか、過去の時点に戻された可能性があります。</p>${l.backup.mismatch.key && html`<p>変わる前のバックアップ: ${l.backup.mismatch.key}</p>`}<p>解除する前に、<a href="#/docs/backup-restore?admin">復元手順</a>の「3. 控えと一致しないとき」で原因を調べてください。</p><p><button class="danger" data-reset="${l.id}">警告を解除</button></p></div>`)}
    ${ledgers && html`<dl><dt>状態</dt><dd class="state ${cls}">${name}</dd><dt>最終確認</dt><dd>${checked ? dt(checked) : '—'}</dd><dt>最終保存</dt><dd>${saved ? dt(saved) : '—'}(変更があったときだけ保存)</dd></dl>`}
    <p class="row"><button class="primary" id="run">今すぐバックアップ</button></p>
    <p>保存先は、帳簿と同じCloudflareアカウントです。アカウントが使えなくなる場合に備え、Google Driveにも毎月保存してください(設定方法は<a href="https://github.com/hiro2tdn/aoiro-ledger#google-driveへの自動保存" target="_blank" rel="noopener">README</a>)。</p>`.s;
  $('#run').addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    try {
      for (const l of used) await api('/api/backup', { ledger: l.id });
      await load(); toast('バックアップしました'); route();
    } catch (e) { ev.target.disabled = false; alertBox(e.message); }
  });
  $$('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
    const id = Number(b.dataset.reset), reason = await dialog(html`<h3>${ledgers.find((l) => l.id === id).email} の帳簿の警告を解除しますか</h3><p>今の内容を新しい控えにします。解除の日時と理由は記録に残ります。</p>`, { ok: '解除する', danger: true, reason: true });
    if (!reason) return;
    try { await api('/api/backup', { ledger: id, reason }); await load(); toast('警告を解除しました'); route(); } catch (e) { alertBox(e.message); }
  }));
};

/* 同梱文書(簡易Markdown) */
const DOCS = { 'system-overview': 'システム概要書', 'operation-manual': '操作説明書', 'operating-rules': '運用規程', 'backup-restore': '復元手順' };
/** values は〔 〕に差し込む値。表の区切りなどと混ざらないよう、変換した後に差し込む。 */
function markdown(src, values = {}) {
  const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/〔([^〕]+)〕/g, (m, k) => (Object.hasOwn(values, k) ? esc(values[k]) : m));
  const out = [], ls = src.split('\n');
  for (let i = 0; i < ls.length;) {
    const l = ls[i], block = (re) => { const b = []; while (i < ls.length && re.test(ls[i])) b.push(ls[i++]); return b; };
    let m;
    if (l.startsWith('```')) { i++; out.push(`<pre><code>${esc(block(/^(?!```)/).join('\n'))}</code></pre>`); i++; }
    else if ((m = l.match(/^(#{1,3}) (.*)/))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; }
    else if (l.startsWith('|')) { const t = block(/^\|/).filter((x) => !/^\|[\s|:-]+$/.test(x)).map((x) => x.slice(1, -1).split('|').map((c) => inline(c.trim()))); out.push(`<div class="scroll"><table><thead><tr>${t[0].map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${t.slice(1).map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); }
    else if (/^- /.test(l)) out.push(`<ul>${block(/^- /).map((x) => `<li>${inline(x.slice(2))}</li>`).join('')}</ul>`);
    else if (/^\d+\. /.test(l)) out.push(`<ol start="${parseInt(l, 10)}">${block(/^\d+\. /).map((x) => `<li>${inline(x.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`);
    else if (!l.trim()) i++;
    else out.push(`<p>${inline(block(/^(?!#{1,3} |\||- |\d+\. |```)\s*\S/).join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('');
}
async function readDoc(name) {
  const res = await fetch(`/docs/${name}.md`).catch(() => null);
  if (!res?.ok) throw new Error('書類を読み込めませんでした。画面を再読込してください。');
  const src = await res.text(), { values, missing } = C.fillDoc(S.settings, src);
  return { body: markdown(src, values), missing };
}
const DOC_STYLE = `body{max-width:820px;margin:2em auto;padding:0 1em;font-family:sans-serif;line-height:1.7}article+article{break-before:page;margin-top:4em}
table{border-collapse:collapse;margin-bottom:1em}th,td{border:1px solid #999;padding:4px 8px;text-align:left;overflow-wrap:anywhere}tr{break-inside:avoid}pre{background:#f3f3f3;padding:1em;white-space:pre-wrap;overflow-wrap:anywhere}
@media print{body{margin:0;max-width:none;font-size:10pt}article+article{margin-top:0}}`;
/** 記入内容を差し込んだ書類を、単独で開けるHTMLファイルにする。 */
async function downloadDocs(names, title) {
  const docs = await Promise.all(names.map(readDoc)), missing = [...new Set(docs.flatMap((d) => d.missing))];
  if (missing.length && !await dialog(html`<h3>未入力の項目があります</h3><p>${missing.join('、')}</p><p>未入力の項目は〔 〕のまま残ります。</p>`, { ok: 'このままダウンロード' })) return;
  download(`${title}_${today()}.html`, html`<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${new Safe(DOC_STYLE)}</style></head><body>${docs.map((d) => html`<article>${new Safe(d.body)}</article>`)}</body></html>`.s, 'text/html;charset=utf-8');
}
const onDownload = (names, title) => $('#dl').addEventListener('click', async (ev) => {
  const b = ev.currentTarget;
  b.disabled = true;
  try { await downloadDocs(names, title); } catch (e) { await alertBox(e.message); } finally { b.disabled = false; }
});
function docsForm() {
  const d = S.settings.docs ?? {};
  main.innerHTML = html`<h1>書類の記入内容</h1><p>入力した内容が書類に反映されます。分からない項目は空欄のまま保存し、後から入力できます。</p>
    <form autocomplete="off"><div class="panel docfields">${DOC_FIELDS.map((f) => html`<div class="docfield"><div><label for="doc-${f.key}">${f.name}</label><p id="hint-${f.key}" class="muted small">${f.hint}</p></div>${f.type === 'date' ? dateInput(f.key, d[f.key], { id: `doc-${f.key}`, describedby: `hint-${f.key}` }) : html`<input id="doc-${f.key}" name="${f.key}" maxlength="200" value="${d[f.key]}" aria-describedby="hint-${f.key}">`}</div>`)}</div>
    <p class="muted small">事業者名は「<a href="#/years">年度と繰越</a>」の名称(${S.settings.businessName})を使います。</p>
    <p class="actions row"><button class="primary">保存</button><a class="btn" href="#/docs">やめる</a></p></form>`.s;
  onSubmit($('form'), async (f) => {
    if (await commit([{ kind: 'settings', op: 'update', key: 'main', data: { ...S.settings, docs: f } }], '記入内容を保存しました')) location.hash = '#/docs';
  });
}
pages.docs = async (name, q) => {
  const admin = ME.admin && q.has('admin') && name === 'backup-restore'; // 管理者メニューから開いたときは、本文だけを出す。記入・ダウンロード・印刷は利用者用の画面で行う
  if (name === 'edit') return docsForm();
  if (!DOCS[name]) {
    const empty = DOC_FIELDS.filter((f) => !S.settings.docs?.[f.key]).map((f) => f.name);
    main.innerHTML = html`<h1>システム関係書類</h1><p>税務調査で提示を求められる書類です。日付や責任者を入力すると、書類に反映されます。</p>
      ${empty.length ? html`<div class="note warn">未入力の項目: ${empty.join('、')}</div>` : html`<div class="note ok">記入内容はすべて入力済みです。</div>`}
      <p class="row"><a class="btn ${empty.length ? 'primary' : ''}" href="#/docs/edit">記入内容を${empty.length ? '入力' : '変更'}</a><button id="dl" class="${empty.length ? '' : 'primary'}">まとめてダウンロード</button></p>
      <ul>${Object.entries(DOCS).map(([k, t]) => html`<li><a href="#/docs/${k}">${t}</a>${k === 'backup-restore' && '(アプリの管理者が行う作業の手順)'}</li>`)}</ul>`.s;
    onDownload(Object.keys(DOCS), 'システム関係書類');
    return;
  }
  const at = location.hash;
  let d;
  try { d = await readDoc(name); } catch (e) { d = { body: `<h1>${DOCS[name]}</h1><p>${esc(e.message)}</p>`, missing: [] }; }
  if (location.hash !== at) return; // 読み込み中に別の画面へ移った
  // どの画面でも題名が同じ位置になるよう、題名を先頭に出し、リンクやボタンはその横か下に置く
  const [, title, body] = d.body.match(/^(<h1>.*?<\/h1>)([\s\S]*)$/);
  main.innerHTML = html`<div class="row between head">${new Safe(title)}${!admin && html`<div class="row"><button id="dl">ダウンロード</button><button id="print">印刷</button></div>`}</div>${!admin && name !== 'operation-manual' && html`<p class="no-print"><a href="#/docs">書類の一覧へ戻る</a></p>`}
    ${d.missing.length > 0 && html`<div class="note warn no-print">未入力の項目: ${d.missing.join('、')}</div>`}<article class="doc">${new Safe(body)}</article>`.s;
  if (admin) return;
  onDownload([name], DOCS[name]);
  $('#print').addEventListener('click', () => print());
};

/* ---------- 画面遷移 ---------- */
// メニューは利用者用と管理者用に分け、開いている画面が属する方だけを出す。管理者用は管理者にだけ出す
const NAV = [['', 'ホーム'], ['new', '仕訳入力'], ['import', 'CSV取込'], '帳簿', ['journal', '仕訳帳'], ['ledger', '総勘定元帳'], ['history', '訂正・削除履歴'], '決算', ['trial', '残高試算表'], ['kessan', '決算書転記'], ['tax', '消費税'], ['assets', '減価償却資産'], '設定', ['accounts', '勘定科目'], ['years', '年度と繰越'], '書類', ['docs', 'システム関係書類'], ['docs/operation-manual', '操作説明書'], ['data', '帳簿データの控え']];
const ADMIN_NAV = ['管理者メニュー', ['users', '利用者'], ['backup', 'バックアップ'], '書類', ['docs/backup-restore?admin', '復元手順']];
function notFound() { main.innerHTML = '<h1>見つかりません</h1><p><a href="#/">ホームへ戻る</a></p>'; }
function setYear(y) { year = y; localStorage.setItem('year', y); $('#year').value = y; }
// 狭い画面ではメニューを折りたたむ
function menu(open) { $('#top').classList.toggle('open', open); $('#menu').setAttribute('aria-expanded', open); }
$('#menu').addEventListener('click', () => menu(!$('#top').classList.contains('open')));
// ログイン中のアカウントは、アイコンを押したときだけ開く。外側を押すかEscで閉じる
function account(open) { $('#account').setAttribute('aria-expanded', open); }
document.addEventListener('click', (e) => { if (!e.target.closest('.who')) account(!!e.target.closest('#account') && $('#account').getAttribute('aria-expanded') !== 'true'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#account').getAttribute('aria-expanded') === 'true') { account(false); $('#account').focus(); } });
function route() {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?'), [name, ...rest] = path.split('/');
  const ready = S.years.size > 0;
  // 書類は利用者用の画面。管理者メニューから開いたときだけ ?admin を付けて区別する
  const current = query === 'admin' ? `${path}?admin` : path === 'docs/operation-manual' ? path : { entry: 'journal', edit: 'journal', log: 'history' }[name] ?? name;
  const admin = ME.admin && ADMIN_NAV.some((n) => n[0] === current);
  // 管理者が対応する異常は、利用者用の画面には内容を出さず、印だけを付ける
  const attention = !admin && ready && needsAdmin();
  $('#top').hidden = !ready && !admin;
  // 利用者用と管理者用を切り替えたときは、続けて選べるよう開いたままにする
  menu($('#top').classList.contains('open') && admin !== $('#top').classList.contains('admin'));
  $('#top').classList.toggle('admin', admin);
  account(false);
  $('#who').textContent = ME.email;
  $('.brand').href = admin ? '#/users' : '#/';
  $('#menu').innerHTML = html`メニュー${attention && html`<span class="badge" aria-label="管理者の確認が必要">!</span>`}`.s;
  // 切り替えても位置が動かないよう、内容の変わるメニューや会計年度より上に置く
  $('#switch').hidden = !ME.admin;
  $('#switch').href = admin ? '#/' : mismatch || attention ? '#/backup' : '#/users';
  $('#switch').innerHTML = html`${admin ? '利用者メニューへ戻る' : '管理者メニューへ'}${attention && html`<span class="badge">要確認</span>`}`.s;
  $('#nav').innerHTML = html`${(admin ? ADMIN_NAV : NAV).map((n) => (Array.isArray(n) ? html`<a href="#/${n[0]}" ${new Safe(n[0] === current ? 'aria-current="page"' : '')}>${n[1]}</a>` : html`<span class="group">${n}</span>`))}`.s;
  const denied = !ME.admin && ['users', 'backup'].includes(name); // サーバーでも拒否する
  (ready || admin ? (Object.hasOwn(pages, name) && name !== 'setup' && !denied ? pages[name] : notFound) : pages.setup)(rest.map(decodeURIComponent).join('/') || undefined, new URLSearchParams(query));
}
window.addEventListener('hashchange', () => { route(); scrollTo(0, 0); main.focus({ preventScroll: true }); });
$('#year').addEventListener('change', (ev) => {
  setYear(Number(ev.target.value));
  // 元帳のURLに含まれる年度より選択を優先する
  if (location.hash.startsWith('#/ledger/')) location.hash = location.hash.split('/').slice(0, 3).join('/');
  route();
});
load().then(route, (e) => { main.innerHTML = html`<h1>帳簿を開けません</h1><div class="note bad pre">${e.message}</div>`.s; });
