// 帳簿の内容を使う、複数の画面に共通の部品
import * as C from '../shared/core.js';
import { CATEGORIES, SCHEMES, TAX_CODES } from '../shared/master.js';
import { esc, html, opts, Safe, yen, ymd } from './dom.js';
import { ME, S, year } from './store.js';

export const taxOpts = (sel) => opts(Object.entries(TAX_CODES).map(([k, t]) => [k, t.name]), sel);
export const accountOpts = (sel) => Object.entries(CATEGORIES).map(([c, n]) =>
  html`<optgroup label="${n}">${opts(C.sortedAccounts(S).filter((a) => a.category === c && (a.active || a.code === sel)).map((a) => [a.code, a.name]), sel)}</optgroup>`);
export const schemeOpts = (sel) => opts(Object.entries(SCHEMES).map(([k, s]) => [k, s.name]), sel);

export const accLink = (code, y = year) => html`<a href="#/ledger/${code}/${y}">${C.accountName(S, code)}</a>`;
export const entryLink = (e) => html`<a href="#/entry/${e.id}">${e.id}</a>`;
const SCREENS = { '仕訳入力・仕訳帳': 'journal', 消費税: 'tax', 減価償却資産: 'assets', '年度・繰越・事業者名': 'years' };
/** 案内の文の「○○」画面を、その画面へのリンクにする */
export const linked = (text) => new Safe(esc(text).replace(/「([^」]+)」画面/g, (m, n) => (Object.hasOwn(SCREENS, n) ? `「<a href="#/${SCREENS[n]}">${n}</a>」画面` : m)));
export const OPENING_TAG = html`<span class="tag">開始残高</span> `;
export const flags = (e) => [
  C.isLate(e.createdAt, e.cur.date) && html`<span class="tag late">遅延入力</span> `,
  e.deleted ? html`<span class="tag void-tag">取消</span> ` : e.rev > 1 && html`<span class="tag">訂正あり</span> `,
  e.cur.source === 'opening' && OPENING_TAG,
];
/** だれの何年分か。書面にして提出・保管する帳簿と決算の画面だけに、画面と印刷で同じように出す */
export const caption = () => html`<p class="muted small">${S.settings.businessName} / ${year}年分</p>`;
/** 摘要と取引先 */
export const memo = (d) => html`${d.description}${d.partner && html` <span class="muted">/ ${d.partner}</span>`}`;
/** 借方と貸方を左右に並べた仕訳の表。items は {data, no, account: 科目コードから科目名の表示を作る関数, tags, deleted, added: 登録した直後か}、noFirst は番号を日付より前に置くか */
export function sidesTable(items, { noName, noFirst = false }) {
  const head = [html`<th>日付</th>`, html`<th>${noName}</th>`];
  return html`<div class="scroll"><table class="journal"><thead><tr>${noFirst ? head.reverse() : head}<th>借方科目</th><th class="n">借方金額</th><th>貸方科目</th><th class="n">貸方金額</th>
    <th>摘要 / 取引先</th></tr></thead>
  ${items.map(({ data, no, account, tags, deleted, added }) => {
    const d = data.lines.filter((l) => l.side === 'D'), c = data.lines.filter((l) => l.side === 'C');
    const cells = (l) => html`<td>${l && account(l.account)}${l && l.tax !== 'none' && html` <span class="muted small">${TAX_CODES[l.tax].name}</span>`}</td><td class="n">${yen(l?.amount)}</td>`;
    return html`<tbody class="g ${deleted && 'void'} ${added && 'added'}">${Array.from({ length: Math.max(d.length, c.length) }, (_, i) => {
      const lead = [html`<td class="nw">${i === 0 && ymd(data.date)}</td>`, html`<td class="nw keep">${i === 0 && no}</td>`];
      return html`<tr>${noFirst ? lead.reverse() : lead}${cells(d[i])}${cells(c[i])}<td class="${deleted && 'keep'}">${i === 0 && html`${memo(data)} ${tags}`}</td></tr>`;
    })}</tbody>`;
  })}</table></div>`;
}
export const journalTable = (entries, addedId = null) => (entries.length
  ? sidesTable(entries.map((e) => ({ data: e.cur, no: entryLink(e), account: (code) => accLink(code, e.cur.year), tags: flags(e), deleted: e.deleted, added: e.id === addedId })), { noName: '番号' })
  : html`<p class="muted">該当する仕訳はありません。</p>`);

export const blankLine = (side) => ({ side, account: '', amount: null, tax: 'none' });
/** 記録の異常に気づいた人への案内。管理者本人には、対応する画面を示す */
export const askAdmin = () => (ME.admin ? html`入力を続けずに、管理者メニューの<a href="#/backup">バックアップ</a>で確認してください。` : '入力を続けずに、アプリの管理者へ連絡してください。');
