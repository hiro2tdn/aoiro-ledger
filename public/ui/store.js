// 画面の状態(読み込んだ操作ログ、選択中の年度など)と、サーバーとの通信
import * as C from '../shared/core.js';
import { $, alertBox, toast } from './dom.js';

export let ME = null, ledgers = null; // 利用者の情報と、管理者だけが読む全帳簿のバックアップの状況
export let mismatch = null;
export let rows = [], S = C.emptyState(), backup = null, year = null;
// 書き換えるのはこのファイルだけ。ほかのファイルからは、次の関数を通す
export const setLedgers = (l) => { ledgers = l; };
export function setYear(y) { year = y; localStorage.setItem('year', y); $('#year').value = y; }
/**
 * 登録していない仕訳の入力。ほかの画面へ移っても残し、登録するか「入力を消す」まで持つ(再読込では消える)。
 * {entry, reason, year: 新しい仕訳を入力した年度, edit: 訂正する仕訳の {id, rev}, auto: アプリが用意したまま手を加えていないか}
 */
let inputs = [];
export const dropInput = (x) => { inputs = inputs.filter((i) => i !== x); };
/** 入力を最後に置く。内容がなければ残さない */
export function keepInput(x) {
  const e = x.entry, blank = !x.edit && !e.description && !e.partner && e.lines.every((l) => !l.account && !l.amount);
  dropInput(x);
  if (!blank) inputs.push(x);
}
const dropAuto = () => { inputs = inputs.filter((i) => !i.auto); };
/** 複写や決算整理など、用意した内容を仕訳入力の画面に出す */
export function setDraft(entry) { dropAuto(); keepInput({ year, entry, auto: true }); }
/** 選択中の年度の、最後の入力。開始残高は、登録済みなら出さない */
export const lastInput = () => inputs.findLast((i) => i.year === year && !(i.entry.source === 'opening' && C.openingEntry(S, year)));
export const openingInput = (y) => inputs.find((i) => i.year === y && i.entry.source === 'opening');
/** 仕訳 e の訂正の入力。その後に別の訂正が登録されていれば使わない */
export const editInput = (e) => inputs.find((i) => i.edit?.id === e.id && i.edit.rev === e.rev);
export const today = () => C.jstNow().slice(0, 10);

export async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('サーバーに接続できません。通信状態とログインの期限を確認し、画面を再読込してください。'); }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error(data?.error ?? '応答が不正です。画面を再読込してください。'), { stale: data?.stale });
  return data;
}
// 操作ログの指紋の控え。サーバー側の控えとは別に、このブラウザにも残す
export const markKey = () => (ME.ledger === 1 ? 'logMark' : `logMark:${ME.ledger}`); // 1台を複数の利用者で使っても混ざらないよう、帳簿ごとに分ける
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
export async function load() {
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
export async function commit(ops, message) {
  try {
    const r = await api('/api/commit', { baseSeq: S.seq, ops });
    for (const x of r.rows) { rows.push(x); C.applyRow(S, x); }
    if (ops.some((o) => o.kind === 'entry')) dropAuto(); // 帳簿が変わると、用意した金額が合わなくなることがある
    await saveMark();
    toast(message);
    return r.rows;
  } catch (e) {
    if (e.stale) await load().catch(() => {});
    await alertBox(e.message);
    return null;
  }
}

/** 自動バックアップが3日以上止まっているか。まだ何も登録していない帳簿は対象にしない */
export const isStale = (l) => (l.admin || l.count > 0) && Date.now() - Date.parse(l.backup?.checkedAt ?? l.createdAt ?? 0) > 3 * 86400000;
/** 管理者が対応する異常があるか */
export const needsAdmin = () => ME.admin && (mismatch || !ledgers || ledgers.some((l) => l.backup?.mismatch || isStale(l)));
