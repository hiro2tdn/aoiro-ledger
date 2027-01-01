// 帳簿: 仕訳帳、総勘定元帳、残高試算表、訂正・取消の履歴、操作ログ
import * as C from '../shared/core.js';
import { $, $$, alertBox, dateInput, download, dt, html, main, nz, parseAmount, Safe, yen, ymd } from '../ui/dom.js';
import { draft, rows, S, setDraft, setYear, year } from '../ui/store.js';
import { accLink, accountOpts, caption, entryLink, flags, journalTable, memo } from '../ui/parts.js';
import { pages } from '../ui/router.js';
import { blankEntry, entryForm, statusBox } from './entry.js';

const checkbox = (q, n, label) => html`<label class="check"><input type="checkbox" name="${n}" value="1" ${new Safe(q.get(n) ? 'checked' : '')}>${label}</label>`;
/** 仕訳帳と総勘定元帳に共通の検索条件 */
const commonFilter = (q) => ({
  from: q.get('from'), to: q.get('to'), min: parseAmount(q.get('min') ?? ''), max: parseAmount(q.get('max') ?? ''),
  partner: q.get('partner'), noPartner: !!q.get('nopartner'),
});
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

/** 仕訳の入力欄と仕訳帳を1つの画面に並べる。検索や登録をしても、もう一方は消さない */
pages.journal = (_, q) => {
  const src = draft ?? blankEntry(), opening = src.source === 'opening';
  setDraft(null);
  // 条件つきで開いたとき(ホームの遅延入力の件数など)は、仕訳帳を見るのが目的なので入力欄を閉じておく
  main.innerHTML = html`<h1><span class="no-print">仕訳入力・</span>仕訳帳</h1>
    <details id="entry" class="fold no-print" ${new Safe([...q.values()].some(Boolean) ? '' : 'open')}><summary>${opening ? '開始残高の登録' : '仕訳入力'}</summary>${!opening && html`<div id="status"></div>`}<div id="slip"></div></details>
    <div id="book"></div>`.s;
  const input = (entry) => {
    if ($('#status')) $('#status').innerHTML = statusBox().s;
    entryForm($('#slip'), entry, (id) => {
      if (opening) { location.hash = `#/entry/${id}`; return; }
      input(blankEntry());
      book(q, id);
      main.focus({ preventScroll: true });
    });
  };
  const book = (query, addedId) => { q = query; showJournal($('#book'), q, book, addedId); };
  input(src);
  book(q);
};
pages.new = pages.journal; // 以前の「仕訳入力」画面のURL
// 画面は入力しながら見るので新しい順、提出や保管に使う印刷とCSVは古い順にする
const flipJournal = () => { for (const t of $$('#book table.journal')) t.append(...$$('tbody', t).reverse()); };
addEventListener('beforeprint', flipJournal);
addEventListener('afterprint', flipJournal);
/** 仕訳帳の検索条件と一覧を root の中に表示する。search は新しい条件で表示し直す関数、addedId は登録した直後の仕訳番号 */
function showJournal(root, q, search, addedId) {
  const f = {
    ...commonFilter(q), year: q.get('all') ? null : year, text: q.get('text'),
    account: q.get('account'), late: !!q.get('late'), revised: !!q.get('revised'), deleted: !!q.get('deleted'),
  };
  const list = C.search(S, f), total = list.filter((e) => !e.deleted).reduce((a, e) => a + C.totalOf(e.cur), 0);
  const chk = (n, label) => checkbox(q, n, label), filtered = [...q.values()].some(Boolean);
  root.innerHTML = html`<details class="fold no-print" ${new Safe(filtered ? 'open' : '')}><summary>仕訳帳の検索</summary><form class="filter panel"><div class="row">
    ${commonFields(q)}<label class="f">摘要<input name="text" value="${f.text}"></label>
    <label class="f">勘定科目<select name="account"><option value="">すべて</option>${accountOpts(f.account)}</select></label></div>
    <div class="row checks">${chk('all', '全年度')}${chk('deleted', '取消済みも表示')}${chk('late', '遅延入力のみ')}${chk('revised', '訂正・取消ありのみ')}${chk('nopartner', '取引先が空欄のみ')}
      <button class="primary">検索</button><button type="button" id="clear">条件を消す</button></div>
    <p class="muted small">入力した条件すべてに一致する仕訳を表示します。「取引先」は摘要も検索します。</p></form></details>
    <div class="row between"><div>${caption()}<p>${list.length}件 / 合計 ${yen(total)}円${f.deleted && '(取消分を除く)'}<span class="muted small"> 日付の<span class="no-print">新しい順</span><span class="print-only">古い順</span></span></p></div><button id="csv">CSV出力(古い順)</button></div>${journalTable([...list].reverse(), addedId)}`.s;
  // 入力中の仕訳が消えないよう、画面を切り替えずにURLと一覧だけを変える
  const go = (query) => { history.replaceState(null, '', `#/journal${query && `?${query}`}`); search(new URLSearchParams(query)); };
  $('form', root).addEventListener('submit', (ev) => {
    ev.preventDefault();
    const query = filterQuery(ev.target);
    if (query !== null) go(query);
  });
  $('#clear').addEventListener('click', () => go(''));
  $('#csv').addEventListener('click', () => download(`仕訳帳_${f.year ?? '全年度'}.csv`, C.journalCsv(S, list)));
}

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
      ${L.rows.map((r) => html`<tr><td class="nw">${ymd(r.entry.cur.date)}</td><td class="nw">${entryLink(r.entry)}</td><td>${r.counter}</td><td>${memo(r.entry.cur)} ${flags(r.entry)}</td>
        <td class="n">${nz(r.debit)}</td><td class="n">${nz(r.credit)}</td><td class="n">${yen(r.balance)}</td></tr>`)}
      <tr class="total"><td colspan="4">${filtered ? '表示した行の合計' : '合計'}</td><td class="n">${yen(L.debit)}</td><td class="n">${yen(L.credit)}</td>
      <td class="n">${!filtered && yen(L.balance)}</td></tr></tbody></table></div>`)
      : html`<p class="muted">${filtered ? '該当する行はありません。' : 'この年度の仕訳はまだありません。'}</p>`}`.s;
  if (code === 'all') $('#acc').value = 'all';
  const go = () => { const query = filterQuery($('form.filter')); if (query !== null) location.hash = `#/ledger/${$('#acc').value}${query && `?${query}`}`; };
  $('form.filter').addEventListener('submit', (ev) => { ev.preventDefault(); go(); });
  $('#acc').addEventListener('change', go);
  $('#csv').addEventListener('click', () => download(`総勘定元帳_${year}_${code === 'all' ? '全科目' : C.accountName(S, acc)}.csv`, C.ledgerCsv(S, year, books.map(([c]) => c), f)));
};

pages.trial = () => {
  const t = C.trialBalance(S, year);
  main.innerHTML = html`<h1>残高試算表</h1>${caption()}<div class="scroll"><table><thead><tr><th class="n">借方残高</th><th class="n">借方合計</th><th>勘定科目</th><th class="n">貸方合計</th><th class="n">貸方残高</th>
    <th class="n">うち開始残高</th></tr></thead><tbody>
    ${t.rows.map((r) => html`<tr><td class="n">${nz(r.endD)}</td><td class="n">${nz(r.debit)}</td><td>${accLink(r.account.code)}</td><td class="n">${nz(r.credit)}</td><td class="n">${nz(r.endC)}</td>
      <td class="n">${nz(r.opening)}</td></tr>`)}
    <tr class="total"><td class="n">${yen(t.endD)}</td><td class="n">${yen(t.debit)}</td><td>合計</td><td class="n">${yen(t.credit)}</td><td class="n">${yen(t.endC)}</td>
    <td></td></tr></tbody></table></div>
    <p class="muted small">借方合計・貸方合計は期中の取引です。残高は開始残高を含みます。</p>`.s;
};

pages.history = () => {
  const changed = C.entriesOf(S, year, true).filter((e) => e.rev > 1);
  const revs = changed.flatMap((e) => e.revs.slice(1).map((r) => ({ e, r }))).sort((a, b) => b.r.seq - a.r.seq);
  const brief = (d, seq) =>
    html`${ymd(d.date)} ${d.description} ${d.partner && `/ ${d.partner}`}<br>${['D', 'C'].map((s) =>
      html`${s === 'D' ? '借' : '貸'} ${d.lines.filter((l) => l.side === s).map((l) => `${C.accountNameAt(S, l.account, seq)} ${yen(l.amount)}`).join('、')}<br>`)}`;
  main.innerHTML = html`<div class="row between head"><h1>訂正・取消の履歴</h1><button id="csv">全仕訳の履歴をCSV出力</button></div>${caption()}
    ${revs.length ? html`<div class="scroll"><table class="broad"><thead><tr><th>仕訳番号</th><th>操作</th><th>操作日時</th><th>理由</th><th>訂正前</th><th>訂正後</th></tr></thead>
      <tbody>${revs.map(({ e, r }) => {
        const p = e.revs[r.rev - 2];
        return html`<tr><td class="nw">${entryLink(e)}</td><td class="nw">${C.OPS[r.op]}</td><td class="nw">${dt(r.at)}</td><td>${r.reason}</td><td>${brief(p.data, p.seq)}</td>
          <td>${r.op === 'delete' ? '(取消)' : brief(r.data, r.seq)}</td></tr>`;
      })}</tbody></table></div>`
      : html`<p class="muted">${year}年に訂正・取消した仕訳はありません。</p>`}
    <p class="no-print">科目や年度の変更も含むすべての操作は<a href="#/log">操作ログ</a>にあります。</p>`.s;
  $('#csv').addEventListener('click', () => download(`訂正取消の履歴_${year}.csv`, C.historyCsv(S, year)));
};

const KINDS = { entry: '仕訳', account: '勘定科目', year: '年度', asset: '減価償却資産', settings: '事業者名・書類の記入内容' };
pages.log = (_, q) => {
  const all = !!q.get('all'), log = [...rows].reverse(), shown = all ? log : log.slice(0, 100);
  main.innerHTML = html`<h1>操作ログ</h1><p class="no-print"><a href="#/history">訂正・取消の履歴へ戻る</a></p>
    <p class="muted small">全年度のすべての登録・訂正・取消を記録した、変更できないログです。${rows.length}件中${shown.length}件を表示。${!all && rows.length > 100 && html`<a href="#/log?all=1">すべて表示</a>`}</p>
    <div class="scroll"><table class="broad"><thead><tr><th class="n">番号</th><th>日時</th><th>対象</th><th>操作</th><th>理由</th><th>操作者</th></tr></thead>
    <tbody>${shown.map((r) => html`<tr><td class="n">${r.seq}</td><td class="nw">${ymd(r.at.slice(0, 19)).replace('T', ' ')}</td>
    <td>${KINDS[r.kind]} ${r.kind === 'entry' ? html`<a href="#/entry/${r.key}">${r.key}</a>` : r.kind === 'settings' ? '' : r.kind === 'account' ? `${r.key} ${JSON.parse(r.data).name}` : r.key}</td>
    <td class="nw">${C.OPS[r.op]}(第${r.rev}版)</td><td>${r.reason}</td><td>${r.actor}</td></tr>`)}</tbody></table></div>`.s;
};
