// 帳簿のドメインロジック。副作用なし。ブラウザ・Worker・スクリプト・テストで共用する。
import { ACCOUNTS, TAX_CODES, SCHEMES, CATEGORIES, CODE_HEAD, KESSAN_BY_CATEGORY, PL_EXPENSES, BS_ASSETS, BS_LIABS, DOC_FIELDS } from './master.js';

/* ---------- 汎用 ---------- */
const sum = (xs, f = (x) => x) => xs.reduce((a, x) => a + f(x), 0);
const yen = (n) => n.toLocaleString('ja-JP');
const pad = (n, w = 2) => String(n).padStart(w, '0');
export const isAmount = (n) => Number.isSafeInteger(n) && n > 0 && n <= 999_999_999_999;
export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
/** 入力された日付(2027/1/31、2027-01-31、2027年1月31日、20270131)を YYYY-MM-DD にする。日付でなければ null。 */
export function parseDate(s) {
  const t = String(s ?? '').normalize('NFKC').replace(/\s+/g, '');
  const m = t.match(/^(\d{4})(\d{2})(\d{2})$/) ?? t.match(/^(\d{4})([/.-])(\d{1,2})\2(\d{1,2})$/)?.filter((_, i) => i !== 2) ?? t.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  const iso = m && `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return isDate(iso) ? iso : null;
}
/** 画面に表示する日付・年月(2027/01/31) */
export const showDate = (s) => String(s ?? '').replaceAll('-', '/');
export function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
/** 日本時間の ISO 8601 文字列 */
export const jstNow = (now = new Date()) => `${new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 19)}+09:00`;
/** 全角半角・大文字小文字の違いを無視して比較するための正規化 */
export const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const isRatio = (s) => typeof s === 'string' && /^\d{1,3}(\.\d{1,6})?$/.test(s) && Number(s) > 0 && Number(s) <= 100;

/* ---------- 遅延入力 ---------- */
export const inputDeadline = (date) => addMonths(date, 2);
export const isLate = (at, date) => at.slice(0, 10) > inputDeadline(date);
export const elapsedDays = (at, date) => Math.round((Date.parse(at.slice(0, 10)) - Date.parse(date)) / 86400000);

/* ---------- 状態の復元 ---------- */
export const emptyState = () => ({
  accounts: new Map(), years: new Map(), assets: new Map(), entries: new Map(),
  settings: {}, accountNames: new Map(), revs: new Map(), seq: 0,
});
const MAPS = { entry: 'entries', account: 'accounts', year: 'years', asset: 'assets' };

/** ログ1行を状態へ反映する。row.data は JSON 文字列。 */
export function applyRow(state, row) {
  const data = JSON.parse(row.data);
  if (row.kind === 'entry') {
    const e = state.entries.get(row.key) ?? { id: row.key, revs: [] };
    e.revs.push({ seq: row.seq, at: row.at, actor: row.actor, rev: row.rev, op: row.op, reason: row.reason, data });
    Object.assign(e, { cur: data, rev: row.rev, deleted: row.op === 'delete', createdAt: e.revs[0].at });
    state.entries.set(row.key, e);
  } else if (row.kind === 'settings') state.settings = data;
  else state[MAPS[row.kind]].set(row.key, data);
  if (row.kind === 'account') {
    if (!state.accountNames.has(row.key)) state.accountNames.set(row.key, []);
    state.accountNames.get(row.key).push({ seq: row.seq, name: data.name });
  }
  state.seq = Math.max(state.seq, row.seq);
  state.revs.set(`${row.kind}:${row.key}`, row.rev);
}
export function buildState(rows) {
  const s = emptyState();
  for (const r of rows) applyRow(s, r);
  return s;
}

const byRole = (state, role) => [...state.accounts.values()].find((a) => a.role === role);
export const accountName = (state, code) => state.accounts.get(code)?.name ?? code;
/** 指定した操作時点の科目名(履歴表示用) */
export const accountNameAt = (state, code, seq) =>
  state.accountNames.get(code)?.filter((x) => x.seq <= seq).at(-1)?.name ?? accountName(state, code);

const isOpening = (e) => e.cur.source === 'opening';
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const entriesOf = (state, year = null, withDeleted = false) =>
  [...state.entries.values()]
    .filter((e) => (year === null || e.cur.year === year) && (withDeleted || !e.deleted))
    .sort((a, b) => cmp(a.cur.date, b.cur.date) || isOpening(b) - isOpening(a) || cmp(a.id, b.id));
const side = (d, s) => d.lines.filter((l) => l.side === s);
export const totalOf = (d, s = 'D') => sum(side(d, s), (l) => l.amount);
export const openingEntry = (state, year) => entriesOf(state, year).find(isOpening);
const isTaxLine = (state, l) => ['output_tax', 'input_tax'].includes(state.accounts.get(l.account)?.role);

/* ---------- 書込みの検証 ---------- */
export const MAX_OPS = 200; // サーバーが1回に受け付ける操作数
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max).toWellFormed() : '');
const list = (v) => (Array.isArray(v) ? v : []);

function cleanEntry(state, d, errors, prev, id) {
  const out = {
    year: d.year, date: d.date, source: d.source ?? null, description: text(d.description, 200), partner: text(d.partner, 100),
    lines: list(d.lines).map((l) => ({ side: l?.side, account: String(l?.account ?? ''), amount: l?.amount, tax: l?.tax })),
  };
  const opening = out.source === 'opening';
  if (!state.years.has(String(out.year))) errors.push('会計年度が登録されていません');
  if (!isDate(out.date)) errors.push('日付が正しくありません');
  else if (Number(out.date.slice(0, 4)) !== out.year) errors.push(`日付が${out.year}年度の範囲外です`);
  if (prev && prev.year !== out.year) errors.push('年度をまたぐ訂正はできません。取消して新しい年度に登録してください');
  if (prev && prev.source !== out.source) errors.push('仕訳の種別は変更できません');
  if (out.source !== null && !opening) errors.push('仕訳の種別が不正です');
  if (opening) {
    if (out.date !== `${out.year}-01-01`) errors.push('開始残高の日付は1月1日です');
    const dup = openingEntry(state, out.year);
    if (dup && dup.id !== id) errors.push(`開始残高は登録済みです(${dup.id})。そちらを訂正してください`);
  }
  if (!out.description && !out.partner) errors.push('摘要または取引先を入力してください');
  if (out.lines.length > 100) errors.push('行数が多すぎます');
  for (const l of out.lines) {
    const acc = state.accounts.get(l.account);
    if (!['D', 'C'].includes(l.side) || !acc) { errors.push('勘定科目を選択してください'); continue; }
    if (!isAmount(l.amount)) errors.push(`${acc.name}の金額は1円以上の整数で入力してください`);
    if (!Object.hasOwn(TAX_CODES, l.tax)) errors.push(`${acc.name}の税区分が不正です`);
    if (opening && ['revenue', 'expense'].includes(acc.category)) errors.push(`開始残高に${acc.name}は使えません`);
  }
  if (!side(out, 'D').length || !side(out, 'C').length) errors.push('借方・貸方をそれぞれ1行以上入力してください');
  else if (totalOf(out, 'D') !== totalOf(out, 'C')) errors.push('借方合計と貸方合計が一致していません');
  return out;
}

function cleanAccount(state, d, errors, prev, key) {
  const out = {
    code: key, name: text(d.name, 30), category: d.category, kessan: d.kessan, role: prev ? prev.role : (d.role ?? null),
    defaultTax: d.defaultTax ?? 'none', active: d.active !== false,
  };
  if (!out.name) errors.push('科目名を入力してください');
  if ([...state.accounts.values()].some((a) => a.code !== key && a.name === out.name)) errors.push(`同じ名前の科目があります(${out.name})`);
  if (!Object.hasOwn(CATEGORIES, out.category)) errors.push('区分が不正です');
  else {
    if (!new RegExp(`^${CODE_HEAD[out.category]}\\d{2}$`).test(key)) errors.push(`${CATEGORIES[out.category]}のコードは${CODE_HEAD[out.category]}で始まる3桁です`);
    if (!KESSAN_BY_CATEGORY[out.category].some(([k]) => k === out.kessan)) errors.push('決算書の対応欄を選択してください');
  }
  if (!Object.hasOwn(TAX_CODES, out.defaultTax)) errors.push('既定の税区分が不正です');
  if (prev && prev.category !== out.category) errors.push('科目の区分は変更できません');
  if (prev?.role && prev.kessan !== out.kessan) errors.push('この科目の決算書対応は変更できません');
  if (prev?.role && !out.active) errors.push('自動計算で使う科目は停止できません');
  if (!prev && out.role && byRole(state, out.role)) errors.push('役割が重複しています');
  return out;
}

function cleanYear(state, d, errors, prev, key) {
  const out = { year: Number(key), scheme: d.scheme, baseSales: d.baseSales ?? null };
  if (!/^20\d{2}$/.test(key)) errors.push('年度が不正です');
  if (!Object.hasOwn(SCHEMES, out.scheme)) errors.push('消費税の計算方法を選択してください');
  if (out.baseSales !== null && !(Number.isSafeInteger(out.baseSales) && out.baseSales >= 0)) errors.push('基準期間の課税売上高が不正です');
  return out;
}

// 減価償却の計算欄(決算書転記用)。償却額は年ごとに手入力する。
function cleanAsset(state, d, errors) {
  const out = {
    name: text(d.name, 60), acquired: d.acquired, cost: d.cost, life: d.life, method: text(d.method, 20) || '定額法',
    years: list(d.years).map((y) => ({ year: y?.year, months: y?.months, normal: y?.normal, ratio: y?.ratio, expense: y?.expense })).sort((a, b) => a.year - b.year),
  };
  if (!out.name) errors.push('資産の名称を入力してください');
  if (!isDate(out.acquired)) errors.push('取得日を入力してください');
  if (!isAmount(out.cost)) errors.push('取得価額を入力してください');
  if (!(Number.isInteger(out.life) && out.life >= 2 && out.life <= 100)) errors.push('耐用年数は2〜100年です');
  for (const y of out.years) {
    if (!Number.isInteger(y.year)) errors.push('償却する年が不正です');
    if (!(Number.isInteger(y.months) && y.months >= 1 && y.months <= 12)) errors.push('償却期間は1〜12か月です');
    if (!isRatio(y.ratio)) errors.push('事業専用割合は0超〜100(小数6桁まで)です');
    if (!isAmount(y.normal) || !isAmount(y.expense)) errors.push('償却費は1円以上の整数で入力してください');
    else if (y.expense > y.normal) errors.push('必要経費算入額が本年分の償却費を超えています');
  }
  if (new Set(out.years.map((y) => y.year)).size !== out.years.length) errors.push('同じ年の償却額が重複しています');
  if (isAmount(out.cost) && sum(out.years, (y) => y.normal || 0) > out.cost) errors.push('償却費の累計が取得価額を超えています');
  return out;
}

function cleanSettings(state, d, errors) {
  const out = { businessName: text(d.businessName, 60) };
  if (!out.businessName) errors.push('事業者名を入力してください');
  // システム関係書類の記入内容。未入力の項目は持たない
  const docs = {};
  for (const { key, name, type } of DOC_FIELDS) {
    const v = text(d.docs?.[key], 200);
    if (v && type === 'date' && !isDate(v)) errors.push(`${name}が正しくありません`);
    if (v) docs[key] = v;
  }
  if (Object.keys(docs).length) out.docs = docs;
  return out;
}

const CLEAN = { entry: cleanEntry, account: cleanAccount, year: cleanYear, asset: cleanAsset, settings: cleanSettings };

/** 操作を検証・正規化し、ログ行の内容(kind,key,rev,op,reason,data)を返す。 */
export function prepareOp(state, op) {
  const fail = (m) => ({ errors: [m] });
  if (!op || !Object.hasOwn(CLEAN, op.kind)) return fail('操作の対象が不正です');
  if (!['create', 'update', 'delete'].includes(op.op)) return fail('操作が不正です');
  const reason = text(op.reason, 200), errors = [];
  let key = String(op.key ?? ''), prev = null, data;
  const ref = () => `${op.kind}:${key}`;

  if (op.op === 'create') {
    if (op.kind === 'entry') { // 仕訳番号は年度ごとの連番。取消した番号も再利用しない
      const nums = [...state.entries.keys()].filter((k) => k.startsWith(`${op.data?.year}-`)).map((k) => Number(k.slice(5)));
      key = `${op.data?.year}-${pad(Math.max(0, ...nums) + 1, 4)}`;
    } else if (op.kind === 'asset') key = `A${state.assets.size + 1}`;
    else if (op.kind === 'settings') key = 'main';
    if (state.revs.has(ref())) return fail(`${key} は既に登録されています`);
  } else {
    if (!state.revs.has(ref())) return fail('対象が見つかりません');
    const cur = op.kind === 'settings' ? state.settings : state[MAPS[op.kind]].get(key);
    if (cur.deleted) return fail('取消済みの仕訳は変更できません');
    prev = op.kind === 'entry' ? cur.cur : cur;
    if (op.kind === 'entry' && !reason) errors.push('訂正・取消の理由を入力してください');
  }
  if (op.op === 'delete') {
    if (op.kind !== 'entry') return fail('このデータは削除できません');
    data = prev;
  } else {
    if (!op.data || typeof op.data !== 'object') return fail('データがありません');
    data = CLEAN[op.kind](state, op.data, errors, prev, key);
    if (prev && JSON.stringify(prev) === JSON.stringify(data)) errors.push('変更箇所がありません');
  }
  return {
    errors: [...new Set(errors)],
    row: { kind: op.kind, key, rev: (state.revs.get(ref()) ?? 0) + 1, op: op.op, reason, data: JSON.stringify(data) },
  };
}

/** 新しい帳簿を作る操作: 事業者名、最初の年度、標準の勘定科目 */
export const setupOps = (year, scheme, businessName) => [
  { kind: 'settings', op: 'create', data: { businessName } }, { kind: 'year', op: 'create', key: String(year), data: { scheme } },
  ...ACCOUNTS.map((a) => ({ kind: 'account', op: 'create', key: a.code, data: a })),
];

/** 登録は可能だが確認を促す事項 */
export function entryWarnings(state, d, today, id = null) {
  const w = [], year = state.years.get(String(d.year)), opening = d.source === 'opening';
  if (d.date > today) w.push('取引日が未来の日付です。');
  if (!id && isLate(today, d.date)) w.push(`入力期限(${showDate(inputDeadline(d.date))})を過ぎています。「遅延入力」として記録されます。`);
  if (opening) return w;
  if (!d.partner?.trim()) w.push('取引先が空欄です。取引先で検索できるよう、入力を推奨します。');
  if (entriesOf(state, d.year).some((e) => e.id !== id && e.cur.date === d.date && totalOf(e.cur) === totalOf(d)
    && norm(e.cur.partner) === norm(d.partner) && norm(e.cur.description) === norm(d.description))) w.push('日付・金額・取引先・摘要が同じ仕訳が既にあります(二重登録の可能性)。');
  if (year?.scheme === 'exempt' && d.lines.some((l) => TAX_CODES[l.tax]?.type)) w.push('免税事業者の年度に課税区分が使われています。');
  for (const s of ['D', 'C']) for (const [code, t] of Object.entries(TAX_CODES)) {
    const ls = side(d, s).filter((l) => l.tax === code);
    if (!t.type || !ls.length) continue;
    const tax = sum(ls.filter((l) => isTaxLine(state, l)), (l) => l.amount), base = sum(ls, (l) => l.amount) - tax;
    if (Math.abs(base * t.pct / 100 - tax) > ls.length) w.push(`${t.name}: 本体 ${yen(base)}円に対して消費税の行が ${yen(tax)}円です。金額を確認してください。`);
  }
  return w;
}

/** 課税区分の行ごとに仮受・仮払消費税の行を追加する(1円未満切捨て)。既に税行がある区分は変えない。 */
export function addTaxLines(state, lines, included) {
  return lines.flatMap((l) => {
    const t = TAX_CODES[l.tax];
    const done = lines.some((x) => x.side === l.side && x.tax === l.tax && isTaxLine(state, x));
    if (!t?.type || done || !isAmount(l.amount)) return [l];
    const tax = Math.floor(l.amount * t.pct / (included ? 100 + t.pct : 100));
    if (!tax) return [l];
    return [
      { ...l, amount: included ? l.amount - tax : l.amount },
      { side: l.side, account: byRole(state, t.type === 'sale' ? 'output_tax' : 'input_tax').code, amount: tax, tax: l.tax },
    ];
  });
}

/* ---------- 検索 ---------- */
const inRange = (f, n) => (f.min == null || n >= f.min) && (f.max == null || n <= f.max);
const has = (field, q) => norm(field).includes(norm(q));
/** 仕訳帳と元帳に共通の条件(日付・取引先)。noPartner は取引先が空欄の仕訳だけを探す。 */
const matchesEntry = (d, f) => (!f.from || d.date >= f.from) && (!f.to || d.date <= f.to)
  && (!f.partner || has(d.partner, f.partner) || has(d.description, f.partner))
  && (!f.noPartner || !norm(d.partner));
/** 指定した条件すべてに一致(AND)する仕訳。金額は仕訳合計または各行の金額、取引先は取引先欄または摘要と照合する。 */
export function search(state, f = {}) {
  return entriesOf(state, f.year ?? null, f.deleted).filter((e) => {
    const d = e.cur;
    return matchesEntry(d, f)
      && (inRange(f, totalOf(d)) || d.lines.some((l) => inRange(f, l.amount)))
      && (!f.text || has(d.description, f.text))
      && (!f.account || d.lines.some((l) => l.account === f.account))
      && (!f.late || isLate(e.createdAt, d.date))
      && (!f.revised || e.rev > 1);
  });
}

/* ---------- システム関係書類 ---------- */
const jpDate = (s) => { const [y, m, d] = s.split('-').map(Number); return `${y}年${m}月${d}日`; };
/** 書類のひな形 src に差し込む値。missing は書類の中で未入力の項目名。 */
export function fillDoc(settings, src) {
  const docs = settings.docs ?? {}, values = { 事業者名: settings.businessName };
  for (const f of DOC_FIELDS) if (docs[f.key]) values[f.name] = f.type === 'date' ? jpDate(docs[f.key]) : docs[f.key];
  return { values, missing: DOC_FIELDS.map((f) => f.name).filter((n) => !values[n] && src.includes(`〔${n}〕`)) };
}

/* ---------- 残高・元帳 ---------- */
/** 科目別の開始残高(借方プラス)・期中借方・期中貸方 */
function balances(state, year) {
  const m = new Map();
  for (const e of entriesOf(state, year)) for (const l of e.cur.lines) {
    if (!m.has(l.account)) m.set(l.account, { opening: 0, debit: 0, credit: 0 });
    const b = m.get(l.account);
    if (isOpening(e)) b.opening += l.side === 'D' ? l.amount : -l.amount;
    else b[l.side === 'D' ? 'debit' : 'credit'] += l.amount;
  }
  return m;
}
const closing = (b) => (b ? b.opening + b.debit - b.credit : 0);
/** 借方プラスの金額を、その科目の本来の側をプラスとした金額にする */
const natural = (a, n) => (a.category === 'asset' || a.category === 'expense' ? n : -n) || 0;
export const sortedAccounts = (state) => [...state.accounts.values()].sort((a, b) => cmp(a.code, b.code));

export function trialBalance(state, year) {
  const m = balances(state, year);
  const rows = sortedAccounts(state).filter((a) => m.has(a.code)).map((a) => {
    const b = m.get(a.code), end = closing(b);
    return { account: a, opening: natural(a, b.opening), debit: b.debit, credit: b.credit, endD: Math.max(end, 0), endC: Math.max(-end, 0) };
  });
  const total = (k) => sum(rows, (r) => r[k]);
  return { rows, debit: total('debit'), credit: total('credit'), endD: total('endD'), endC: total('endC') };
}

/** f で行を絞り込める。残高は絞り込む前の全行から計算し、借方・貸方の合計は絞り込んだ行だけを足す。 */
export function ledger(state, year, code, f = {}) {
  const account = state.accounts.get(code), rows = [];
  let bal = 0;
  for (const e of entriesOf(state, year)) for (const l of e.cur.lines) {
    if (l.account !== code) continue;
    const others = [...new Set(e.cur.lines.filter((x) => x.side !== l.side).map((x) => x.account))];
    bal += l.side === 'D' ? l.amount : -l.amount;
    if (!matchesEntry(e.cur, f) || !inRange(f, l.amount)) continue;
    rows.push({
      entry: e, line: l, debit: l.side === 'D' ? l.amount : 0, credit: l.side === 'C' ? l.amount : 0, balance: natural(account, bal),
      counter: isOpening(e) ? '前期繰越' : others.length === 1 ? accountName(state, others[0]) : '諸口',
    });
  }
  return { account, rows, debit: sum(rows, (r) => r.debit), credit: sum(rows, (r) => r.credit), balance: natural(account, bal) };
}

/* ---------- 消費税 ---------- */
const floorTo = (n, unit) => Math.floor(n / unit) * unit;
export function taxSummary(state, year) {
  const t = Object.fromEntries(Object.keys(TAX_CODES).map((k) => [k, { net: 0, tax: 0 }]));
  for (const e of entriesOf(state, year)) {
    if (isOpening(e)) continue;
    for (const l of e.cur.lines) {
      const plus = (l.side === 'C') === (TAX_CODES[l.tax].type !== 'purchase');
      t[l.tax][isTaxLine(state, l) ? 'tax' : 'net'] += plus ? l.amount : -l.amount;
    }
  }
  const rate = (code, num, den) => {
    const { net, tax } = t[code], pct = TAX_CODES[code].pct;
    const base = floorTo(Math.floor(Math.max(0, net + tax) * 100 / (100 + pct)), 1000);
    return { net, tax, base, national: Math.floor(base * num / den) };
  };
  const r10 = rate('s10', 78, 1000), r8 = rate('s8', 624, 10000);
  const { scheme } = state.years.get(String(year));
  const national = r10.national + r8.national, booked = r10.tax + r8.tax;
  // 国税・地方税とも100円未満切捨て
  const s = SCHEMES[scheme], deduction = Math.floor(national * s.deduct / 100);
  const nationalDue = floorTo(national - deduction, 100), localDue = floorTo(nationalDue * 22 / 78, 100);
  return {
    detail: t, r10, r8, national, booked, purchaseTax: t.p10.tax + t.p8.tax,
    // 基準期間の判定に使う課税売上高。免税期間の売上は税抜きにしない(消費税法基本通達1-4-5)
    judgeSales: r10.net + r8.net + t.s_export.net + t.exempt_period.net,
    selected: { key: scheme, ...s, deduction, nationalDue, localDue, total: nationalDue + localDue },
  };
}

/** 選択中の計算方法について、適用年と基準期間(前々年)の課税売上高を確認する */
export function schemeCheck(state, year) {
  const y = state.years.get(String(year)), s = SCHEMES[y.scheme], base = year - 2;
  const amount = y.baseSales ?? (state.years.has(String(base)) ? taxSummary(state, base).judgeSales : null);
  const warnings = [];
  if (year < s.from || year > s.to) warnings.push(`${s.name}は${year}年分には適用できません。`);
  const limit = s.baseLimit && `${yen(s.baseLimit / 10000)}万円`;
  if (limit && amount === null) warnings.push(`${base}年(基準期間)の課税売上高が未入力です。${s.name}を適用できるのは${limit}以下の場合だけです。「年度・繰越・事業者名」画面で入力してください。`);
  else if (limit && amount > s.baseLimit) warnings.push(`${base}年(基準期間)の課税売上高 ${yen(amount)}円 が${limit}を超えるため、${s.name}は適用できません。`);
  return { base, amount, manual: y.baseSales !== null, warnings };
}

/** 仮受・仮払消費税を精算する決算整理仕訳の下書き。精算済みなら null */
export function taxDraft(state, year) {
  const s = taxSummary(state, year), m = balances(state, year), code = (role) => byRole(state, role).code;
  const out = -closing(m.get(code('output_tax'))), inp = closing(m.get(code('input_tax')));
  if (out <= 0 && inp <= 0) return null;
  const pay = s.selected.total, diff = out - inp - pay, lines = [];
  const add = (role, credit) => {
    if (credit) lines.push({ side: credit > 0 ? 'C' : 'D', account: code(role), amount: Math.abs(credit), tax: 'none' });
  };
  add('output_tax', -out);
  add('input_tax', inp);
  add('tax_payable', pay);
  add(diff > 0 ? 'misc_income' : 'misc_expense', diff);
  lines.sort((a, b) => cmp(b.side, a.side));
  return { year, date: `${year}-12-31`, source: null, description: `${year}年分 消費税等の計上(${s.selected.name})`, partner: '税務署', lines };
}

/* ---------- 繰越 ---------- */
/** 前年の期末残高から開始残高仕訳を作る。元入金 = 前年元入金 + 事業主借 − 事業主貸 + 所得 */
export function openingDraft(state, year) {
  const m = balances(state, year - 1), lines = [];
  const add = (account, n) => { if (n) lines.push({ side: n > 0 ? 'D' : 'C', account, amount: Math.abs(n), tax: 'none' }); };
  let capital = 0;
  for (const a of sortedAccounts(state)) {
    const n = closing(m.get(a.code));
    if (['revenue', 'expense'].includes(a.category) || ['capital', 'drawings', 'contrib'].includes(a.role)) capital += n;
    else add(a.code, n);
  }
  add(byRole(state, 'capital').code, capital);
  return lines.length ? { year, date: `${year}-01-01`, source: 'opening', description: '前期繰越(開始残高)', partner: '', lines } : null;
}
/** 'na' 前年なし / 'none' 未繰越 / 'ok' 前年期末と一致 / 'stale' 前年が変わり不一致 */
export function openingStatus(state, year) {
  if (!state.years.has(String(year - 1))) return 'na';
  const cur = openingEntry(state, year), draft = openingDraft(state, year);
  if (!cur) return draft ? 'none' : 'ok';
  const key = (d) => (d?.lines ?? []).map((l) => `${l.side}${l.account}:${l.amount}`).sort().join();
  return key(cur.cur) === key(draft) ? 'ok' : 'stale';
}

/* ---------- 青色申告決算書 転記用 ---------- */
export function kessan(state, year) {
  const m = balances(state, year), accs = sortedAccounts(state).filter((a) => m.has(a.code));
  const total = (xs) => sum(xs, (x) => x.amount);
  const pick = (cat, key) => accs.filter((a) => a.category === cat && a.kessan === key)
    .map((account) => ({ account, amount: natural(account, closing(m.get(account.code))) }));
  const sales = total(pick('revenue', 'sales')), misc = total(pick('revenue', 'miscinc')), purchase = total(pick('expense', 'purchase'));
  const expenses = PL_EXPENSES.flatMap(([key, label]) => {
    const items = pick('expense', key);
    return key === 'free' ? items.map((x) => ({ key, label: `任意科目: ${x.account.name}`, amount: x.amount })) : [{ key, label, amount: total(items) }];
  });
  const expenseTotal = total(expenses), income = sales + misc - purchase - expenseTotal;

  const monthly = Array.from({ length: 12 }, () => ({ sales: 0, purchase: 0 }));
  for (const e of entriesOf(state, year)) for (const l of e.cur.lines) {
    const a = state.accounts.get(l.account), key = { sales: 'sales', purchase: 'purchase' }[a.kessan];
    if (key) monthly[Number(e.cur.date.slice(5, 7)) - 1][key] += natural(a, l.side === 'D' ? l.amount : -l.amount);
  }

  const sheet = (defs, categories, free) => defs.flatMap(([key, label]) => {
    const items = accs.filter((a) => categories.includes(a.category) && a.kessan === key)
      .map((a) => ({ label: a.name, open: natural(a, m.get(a.code).opening), end: natural(a, closing(m.get(a.code))) }));
    return key === free ? items : [{ label, open: sum(items, (x) => x.open), end: sum(items, (x) => x.end) }];
  });
  const assets = sheet(BS_ASSETS, ['asset'], 'freeasset');
  const liabs = [...sheet(BS_LIABS, ['liability', 'equity'], 'freeliab'), { label: '青色申告特別控除前の所得金額', open: 0, end: income }];
  const totals = (xs) => ({ open: sum(xs, (x) => x.open), end: sum(xs, (x) => x.end) });

  const depr = [...state.assets].flatMap(([id, asset]) => asset.years.filter((y) => y.year === year).map((y) => ({
    id, asset, ...y, book: asset.cost - sum(asset.years.filter((x) => x.year <= year), (x) => x.normal),
  })));
  return {
    sales, misc, revenue: sales + misc, purchase, gross: sales + misc - purchase, expenses, expenseTotal, income, monthly,
    assets, liabs, assetTotal: totals(assets), liabTotal: totals(liabs),
    depr, deprTotal: sum(depr, (d) => d.expense), deprBooked: total(pick('expense', 'depr')),
  };
}

/* ---------- 入力状況 ---------- */
export function inputStatus(state, today) {
  const all = entriesOf(state), manual = all.filter((e) => !isOpening(e));
  const max = (xs) => xs.reduce((m, x) => (m === null || x > m ? x : m), null);
  const have = new Set(manual.map((e) => e.cur.date.slice(0, 7))), missing = [];
  for (const y of [...state.years.keys()].sort()) for (let i = 1; i <= 12; i++) {
    const month = `${y}-${pad(i)}`, deadline = inputDeadline(`${month}-01`);
    if (month < today.slice(0, 7) && !have.has(month)) missing.push({ month, deadline, over: today > deadline });
  }
  return { last: max(all.map((e) => e.createdAt)), lastDate: max(manual.map((e) => e.cur.date)), missing, late: all.filter((e) => isLate(e.createdAt, e.cur.date)).length };
}

/* ---------- CSV ---------- */
const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const toCsv = (rows) => `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
export const OPS = { create: '登録', update: '訂正', delete: '取消' };

export function journalCsv(state, entries) {
  const rows = [['仕訳番号', '行', '取引日', '借方コード', '借方科目', '借方金額', '借方税区分', '貸方コード', '貸方科目', '貸方金額', '貸方税区分', '摘要', '取引先', '種別', '登録日時', '最終更新日時', '版', '遅延入力', '状態']];
  const cols = (l) => (l ? [l.account, accountName(state, l.account), l.amount, TAX_CODES[l.tax].name] : ['', '', '', '']);
  for (const e of entries) {
    const d = side(e.cur, 'D'), c = side(e.cur, 'C');
    for (let i = 0; i < Math.max(d.length, c.length); i++) {
      rows.push([e.id, i + 1, e.cur.date, ...cols(d[i]), ...cols(c[i]), e.cur.description, e.cur.partner, isOpening(e) ? '開始残高' : '通常',
        e.createdAt, e.revs.at(-1).at, e.rev, isLate(e.createdAt, e.cur.date) ? '遅延入力' : '', e.deleted ? '取消' : e.rev > 1 ? '訂正あり' : '']);
    }
  }
  return toCsv(rows);
}
export function ledgerCsv(state, year, codes, f = {}) {
  const rows = [['科目コード', '勘定科目', '取引日', '仕訳番号', '相手科目', '摘要', '取引先', '税区分', '借方', '貸方', '残高']];
  for (const c of codes) for (const r of ledger(state, year, c, f).rows) {
    rows.push([c, accountName(state, c), r.entry.cur.date, r.entry.id, r.counter, r.entry.cur.description, r.entry.cur.partner, TAX_CODES[r.line.tax].name, r.debit || '', r.credit || '', r.balance]);
  }
  return toCsv(rows);
}
export function historyCsv(state, year) {
  const rows = [['仕訳番号', '版', '操作', '操作日時', '操作者', '理由', '取引日', '借方', '貸方', '摘要', '取引先', '操作ログ番号']];
  const cols = (r, s) => side(r.data, s).map((l) => `${accountNameAt(state, l.account, r.seq)} ${l.amount} (${TAX_CODES[l.tax].name})`).join(' / ');
  for (const e of entriesOf(state, year, true)) for (const r of e.revs) {
    rows.push([e.id, r.rev, OPS[r.op], r.at, r.actor, r.reason, r.data.date, cols(r, 'D'), cols(r, 'C'), r.data.description, r.data.partner, r.seq]);
  }
  return toCsv(rows);
}

/* ---------- 仕訳の一括入力(CSV) ---------- */
export const IMPORT_COLUMNS = ['取引No', '取引日', '借方科目', '借方金額', '借方税区分', '貸方科目', '貸方金額', '貸方税区分', '摘要', '取引先', '種別'];

/** CSVを行ごとのセルの配列にする。line は元ファイルでの開始行。 */
function parseCsv(src) {
  const rows = [], s = src.replace(/^\ufeff/, '');
  let cells = [], v = '', quoted = false, line = 1, start = 1;
  const endRow = () => {
    cells.push(v); v = '';
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells: cells.map((c) => c.trim()) });
    cells = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c !== '"') v += c;
      else if (s[i + 1] === '"') { v += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { cells.push(v); v = ''; }
    else if (c === '\n') { endRow(); start = line; }
    else if (c !== '\r') v += c;
  }
  if (quoted) throw new Error(`${start}行目: 引用符(")が閉じていません`);
  endRow();
  return rows;
}

/**
 * CSVを仕訳データにして、登録時と同じ検査をする(登録はしない)。取引Noが同じ連続した行を1つの仕訳にする。
 * year(選択中の会計年度)以外の取引日は誤りにする。errors が1件でもあれば取り込めない。
 */
export function readImport(rows, src, today, year) {
  const out = { entries: [], errors: [], warnings: [] };
  let table;
  try { table = parseCsv(src); } catch (e) { out.errors.push(e.message); return out; }
  const head = table.shift()?.cells ?? [], missing = IMPORT_COLUMNS.filter((c) => !head.includes(c)), extra = head.filter((c) => !IMPORT_COLUMNS.includes(c));
  // 「CSV出力」のファイルには、どれも仕訳番号の列がある。登録すると二重になるので、列の不足ではなく理由を示す
  if (head.includes('仕訳番号')) {
    out.errors.push('このアプリの「CSV出力」で保存したファイルです。すでに帳簿にある仕訳なので、登録できません。新しい仕訳は、見本の書式で作ってください');
    return out;
  }
  if (missing.length) out.errors.push(`見出しの列がありません: ${missing.join('、')}`);
  if (extra.length || new Set(head).size !== head.length) out.errors.push(`見出しに使えない列か、重複した列があります: ${(extra.length ? extra : head).join('、')}`);
  if (out.errors.length) return out;

  const state = buildState(rows), groups = [], seen = new Set();
  const accounts = new Map([...state.accounts.values()].filter((a) => a.active).map((a) => [a.name, a.code]));
  const taxes = new Map(Object.entries(TAX_CODES).map(([k, t]) => [t.name, k]));
  for (const { line, cells } of table) {
    const err = (m) => out.errors.push(`${line}行目: ${m}`);
    if (cells.length !== head.length) { err(`列の数が見出しと違います(${cells.length}列)`); continue; }
    const r = Object.fromEntries(head.map((h, i) => [h, cells[i]])), no = r['取引No'], date = r['取引日'].replaceAll('/', '-');
    if (!no) { err('取引Noがありません'); continue; }
    if (/^\d{4}-/.test(date) && Number(date.slice(0, 4)) !== year) err(`取引日が${year}年度ではありません(${r['取引日']})`); // 日付の形の誤りは、後の検査で示す
    const source = { '': null, 通常: null, 開始残高: 'opening' }[r['種別']];
    if (source === undefined) err(`種別は「通常」か「開始残高」です(${r['種別']})`);
    let g = groups.at(-1);
    if (g?.no !== no) {
      if (seen.has(no)) err(`取引No ${no} の行が離れています。続けて並べてください`);
      seen.add(no);
      g = { no, data: { year: Number(date.slice(0, 4)), date, source, description: r['摘要'], partner: r['取引先'], lines: [] } };
      groups.push(g);
    } else if (g.data.date !== date || g.data.source !== source || g.data.description !== r['摘要'] || g.data.partner !== r['取引先']) {
      err(`取引No ${no} の取引日・摘要・取引先・種別が、前の行と違います`);
    }
    for (const [sideKey, name] of [['D', '借方'], ['C', '貸方']]) {
      const [acc, amount, tax] = ['科目', '金額', '税区分'].map((k) => r[name + k]);
      if (!acc && !amount && !tax) continue;
      if (!accounts.has(acc)) err(`${name}科目「${acc}」がありません`);
      if (!/^(\d+|\d{1,3}(,\d{3})+)$/.test(amount)) err(`${name}金額が正しくありません(${amount})`);
      if (!taxes.has(tax)) err(`${name}税区分「${tax}」がありません`);
      g.data.lines.push({ side: sideKey, account: accounts.get(acc), amount: Number(amount.replaceAll(',', '')), tax: taxes.get(tax) });
    }
  }
  if (!groups.length && !out.errors.length) out.errors.push('仕訳がありません');
  if (groups.length > MAX_OPS) out.errors.push(`一度に登録できる仕訳は${MAX_OPS}件までです(${groups.length}件)`);
  if (out.errors.length) return out;

  const warned = new Map();
  for (const { no, data } of groups) {
    const { errors, row } = prepareOp(state, { kind: 'entry', op: 'create', data });
    if (errors.length) { out.errors.push(...errors.map((m) => `取引No ${no}: ${m}`)); continue; }
    for (const w of entryWarnings(state, data, today)) {
      const m = w.replace(/^入力期限\([\d/]+\)/, '入力期限'); // 期限の日付が違っても1つにまとめる
      warned.set(m, [...(warned.get(m) ?? []), no]);
    }
    // 後の仕訳の検査(二重登録など)に、先の仕訳も含める
    applyRow(state, { seq: state.seq + 1, at: today, actor: '', ...row });
    out.entries.push({ no, data });
  }
  out.warnings = [...warned].map(([message, nos]) => ({ message, nos }));
  return out;
}

/* ---------- バックアップ ---------- */
const BACKUP_FORMAT = 'aoiro-ledger-backup';
export const LOG_COLS = ['seq', 'at', 'actor', 'kind', 'key', 'rev', 'op', 'reason', 'data'];
/** 操作ログの指紋(SHA-256)。1文字でも変わると別の値になる。計算方法を変えると過去の控えと照合できなくなる。 */
export async function logHash(rows) {
  const bytes = new TextEncoder().encode(JSON.stringify(rows.map((r) => LOG_COLS.map((c) => r[c]))));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => pad(b.toString(16))).join('');
}
/** 控え {seq, hash} を取った時点までの操作ログが、今も同じ内容か */
export const matchesMark = async (rows, mark) => rows.length >= mark.seq && await logHash(rows.slice(0, mark.seq)) === mark.hash;
/** 内容が違う最初の操作ログ番号。old が rows の先頭部分と一致すれば null */
export function firstDiff(old, rows) {
  const i = old.findIndex((r, n) => !rows[n] || LOG_COLS.some((c) => r[c] !== rows[n][c]));
  return i < 0 ? null : i + 1;
}
export const makeBackup = async (rows, exportedAt) => ({ format: BACKUP_FORMAT, version: 1, exported_at: exportedAt, count: rows.length, hash: await logHash(rows), rows });

/** バックアップの欠落・破損を検査する。問題があれば例外、なければ復元後の状態を返す。 */
export async function checkBackup(b) {
  if (b?.format !== BACKUP_FORMAT || b.version !== 1 || !Array.isArray(b.rows)) throw new Error('バックアップファイルの形式が違います');
  if (b.count !== b.rows.length) throw new Error(`件数が一致しません(記載 ${b.count} / 実際 ${b.rows.length})`);
  // 指紋を付ける前に作ったバックアップには hash がない
  if (b.hash !== undefined && b.hash !== await logHash(b.rows)) throw new Error('指紋が一致しません。作成後に内容が変わっています');
  const state = emptyState();
  b.rows.forEach((r, i) => {
    if (!r || LOG_COLS.some((c) => typeof r[c] !== (c === 'seq' || c === 'rev' ? 'number' : 'string'))
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/.test(r.at) || !Object.hasOwn(CLEAN, r.kind) || !Object.hasOwn(OPS, r.op)) throw new Error(`操作ログの形式が不正です(${i + 1}番)`);
    if (r.seq !== i + 1) throw new Error(`操作ログ番号が連続していません(${i + 1}番)`);
    if (r.rev !== (state.revs.get(`${r.kind}:${r.key}`) ?? 0) + 1 || (r.rev === 1) !== (r.op === 'create')) throw new Error(`版番号が不正です(${r.seq}番)`);
    applyRow(state, r);
    if (r.kind === 'entry') {
      const d = state.entries.get(r.key).cur;
      if (totalOf(d, 'D') !== totalOf(d, 'C')) throw new Error(`貸借が一致しない仕訳があります(${r.key})`);
    }
  });
  return state;
}

/** 照合用の、年度ごとの仕訳件数と期末残高の合計 */
export const yearTotals = (state) => [...state.years.keys()].map(Number).sort((a, b) => a - b).map((year) => {
  const t = trialBalance(state, year), entries = entriesOf(state, year).length;
  return { year, entries, deleted: entriesOf(state, year, true).length - entries, endD: t.endD, endC: t.endC };
});
/** バックアップを検査し、今の操作ログ rows と比べる。diff は内容が違う最初の操作ログ番号(なければ null)。 */
export async function compareBackup(b, rows) {
  const file = yearTotals(await checkBackup(b)), now = yearTotals(buildState(rows));
  const years = [...new Set([...file, ...now].map((t) => t.year))].sort((x, y) => x - y);
  return {
    diff: firstDiff(b.rows, rows), added: rows.length - b.rows.length,
    years: years.map((year) => ({ year, file: file.find((t) => t.year === year), now: now.find((t) => t.year === year) })),
  };
}
