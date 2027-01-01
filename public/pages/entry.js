// ホームと仕訳: 入力欄、訂正、取消、CSVでの一括入力
import * as C from '../shared/core.js';
import { TAX_CODES } from '../shared/master.js';
import { $, alertBox, dateInput, dialog, download, dt, html, main, onSubmit, parseAmount, warnBox, yen, ymd } from '../ui/dom.js';
import { commit, dropInput, editInput, keepInput, lastInput, ME, mismatch, rows, S, setDraft, today, year } from '../ui/store.js';
import { accountOpts, blankLine, flags, journalTable, linked, OPENING_TAG, sidesTable, taxOpts } from '../ui/parts.js';
import { notFound, pages, route } from '../ui/router.js';

export function statusBox() {
  const st = C.inputStatus(S, today()), over = st.missing.filter((m) => m.over), soon = st.missing.filter((m) => !m.over);
  return html`<dl class="inline"><dt>最終入力日時</dt><dd>${st.last ? dt(st.last) : 'まだ入力がありません'}</dd><dt>最後の取引日</dt><dd>${st.lastDate ? ymd(st.lastDate) : '—'}</dd></dl>
  ${over.length > 0 && html`<div class="note bad">取引の入力がなく、1日の取引の入力期限を過ぎた月: ${over.map((m) => ymd(m.month)).slice(-12).join('、')}</div>`}
  ${soon.length > 0 && html`<div class="note warn">取引の入力がない月: ${soon.map((m) => `${ymd(m.month)}(1日の取引の入力期限は${ymd(m.deadline)})`).join('、')}</div>`}`;
}
pages[''] = () => {
  const st = C.inputStatus(S, today()), open = C.openingStatus(S, year), k = C.kessan(S, year), warns = [...C.schemeCheck(S, year).warnings];
  if (open === 'stale') warns.unshift(`${year}年の開始残高が${year - 1}年の期末残高と一致していません。「年度・繰越・事業者名」画面で開始残高を訂正してください。`);
  if (open === 'none') warns.unshift(`${year - 1}年からの残高繰越がまだです。「年度・繰越・事業者名」画面で繰越してください。`);
  main.innerHTML = html`<div class="row between head"><h1>ホーム</h1><a class="btn primary" href="#/journal">仕訳を入力</a></div>
    ${mismatch && !ME.admin && html`<div class="note bad">帳簿の記録が、以前の控えと一致しません。入力を続けずに、アプリの管理者へ連絡してください。</div>`}
    ${warnBox(warns.map(linked))}
    <section class="overview"><div><h2>控除前の所得</h2><p class="hero">${yen(k.income)}<small>円</small></p></div>
      <dl><dt>収入</dt><dd>${yen(k.revenue)}円</dd><dt>仕入・経費</dt><dd>${yen(k.purchase + k.expenseTotal)}円</dd></dl></section>
    <h2>入力状況</h2>${statusBox()}
    <p>遅延入力(取引日から2か月を過ぎて登録)の仕訳: ${st.late ? html`<a href="#/journal?late=1&all=1">${st.late}件</a>` : '0件'}</p>
    <h2>最近入力した仕訳</h2>${journalTable(C.entriesOf(S, year).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 8))}`.s;
};

pages.edit = (id) => {
  const e = S.entries.get(id);
  if (!e || e.deleted) return notFound();
  main.innerHTML = html`<h1>仕訳の訂正 ${e.id}</h1><div id="entry"></div>`.s;
  const input = () => entryForm($('#entry'), editInput(e) ?? { edit: { id: e.id, rev: e.rev }, entry: e.cur }, (key) => { location.hash = `#/entry/${key}`; }, input, e);
  input();
};
export const blankEntry = () => ({ date: today().startsWith(String(year)) ? today() : `${year}-12-31`, source: null, description: '', partner: '', lines: [blankLine('D'), blankLine('C')] });
/** 仕訳の入力欄を root の中に表示する。kept は入力の内容(store.js の inputs)、done は登録した仕訳番号を受け取る関数、reset は入力を消した後に表示し直す関数、editing は訂正する仕訳 */
export function entryForm(root, kept, done, reset, editing = null) {
  const src = kept.entry, resumed = !kept.auto && (kept === lastInput() || (editing && kept === editInput(editing)));
  const y = editing ? editing.cur.year : year, opening = src.source === 'opening';
  let lines = structuredClone(src.lines);
  root.innerHTML = html`<form autocomplete="off">${resumed && html`<div class="note row between"><span>登録していない入力の続きです。</span><button type="button" id="discard">入力を消す</button></div>`}<div class="row">
    <label class="f">取引日${dateInput('date', src.date, { min: `${y}-01-01`, max: `${y}-12-31`, required: true, readonly: opening })}</label>
    <label class="f grow">摘要<input name="description" class="wide" maxlength="200" value="${src.description}"></label>
    <label class="f grow">取引先<input name="partner" list="partners" maxlength="100" value="${src.partner}"></label>
    <datalist id="partners">${[...new Set(C.entriesOf(S).map((e) => e.cur.partner).filter(Boolean))].map((p) => html`<option value="${p}">`)}</datalist></div>
  <div class="slip"><div class="sides"><section data-side="D"><h2>借方</h2><div class="lines"></div><div class="sum"><span>借方合計</span><span class="t"></span></div><p><button type="button" data-add="D">行を追加</button></p></section>
  <section data-side="C"><h2>貸方</h2><div class="lines"></div><div class="sum"><span>貸方合計</span><span class="t"></span></div><p><button type="button" data-add="C">行を追加</button></p></section></div>
  ${!opening && html`<div class="row taxrow" hidden><span>消費税の行がありません。金額は</span><button type="button" data-tax="in">税込で入力した</button><button type="button" data-tax="ex">税抜で入力した</button></div>`}
  <div id="diff" class="note" aria-live="polite"></div></div>
  ${editing && html`<label class="f reason">訂正の理由(必須)<input name="reason" class="wide" required maxlength="200" value="${kept.reason}"></label>`}
  <p class="actions row"><button class="primary" name="go">${editing ? '訂正を登録' : '登録'}</button>${editing && html`<a class="btn" id="cancel" href="#/entry/${editing.id}">やめる</a>`}</p></form>`.s;
  const form = $('form', root), taxrow = $('.taxrow', form);

  /** ほかの画面へ移っても消えないよう、変わるたびに残す */
  const keep = () => {
    kept.entry = { ...src, date: form.date.value || src.date, description: form.description.value, partner: form.partner.value, lines: lines.map((l) => ({ ...l, amount: l.amount || null })) };
    kept.reason = form.reason?.value;
    kept.auto = false;
    keepInput(kept);
  };
  $('#discard', form)?.addEventListener('click', () => { dropInput(kept); reset(); });
  $('#cancel', form)?.addEventListener('click', () => dropInput(kept));
  const totals = () => {
    const t = { D: 0, C: 0 };
    for (const l of lines) t[l.side] += l.amount || 0;
    for (const s of ['D', 'C']) $(`[data-side=${s}] .t`).textContent = yen(t[s]);
    const box = $('#diff'), ok = t.D > 0 && t.D === t.C;
    box.className = `note ${ok ? 'ok' : t.D === t.C ? '' : 'warn'}`;
    box.textContent = ok ? '貸借が一致しています。' : t.D === t.C ? '金額を入力してください。' : `貸借の差額: ${yen(Math.abs(t.D - t.C))}円(${t.D > t.C ? '貸方' : '借方'}が不足)`;
    // 消費税の行を追加できるときだけ、追加のボタンを出す
    if (taxrow) taxrow.hidden = C.addTaxLines(S, lines, true).length === lines.length;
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
    if (!row) return keep();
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
      totals();
    }
    keep();
  });
  form.addEventListener('focusout', (ev) => { if (ev.target.dataset.k === 'amount') { const n = parseAmount(ev.target.value); if (n) ev.target.value = yen(n); } });
  form.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (b?.dataset.add) lines.push(blankLine(b.dataset.add));
    else if (b?.dataset.del) lines.splice(Number(b.dataset.del), 1);
    else if (b?.dataset.tax) lines = C.addTaxLines(S, lines, b.dataset.tax === 'in');
    else return;
    draw();
    keep();
  });
  onSubmit(form, async (f) => {
    const data = { year: y, date: f.date, source: src.source, description: f.description, partner: f.partner, lines };
    const op = editing ? { kind: 'entry', op: 'update', key: editing.id, reason: f.reason, data } : { kind: 'entry', op: 'create', data };
    const { errors } = C.prepareOp(S, op);
    if (errors.length) return alertBox(errors.join('\n'));
    const w = C.entryWarnings(S, data, today(), editing?.id);
    if (w.length && !await dialog(html`<h3>登録前の確認</h3>${warnBox(w)}`, { ok: 'このまま登録', cancel: true })) return;
    const r = await commit([op], editing ? '訂正を登録しました' : '登録しました');
    if (r) { dropInput(kept); done(r[0].key); }
  });
  draw();
}

pages.import = () => {
  main.innerHTML = html`<h1>仕訳の一括入力</h1>
    <p>見本の書式で作ったCSVファイルから、新しい仕訳をまとめて登録します。このアプリの「CSV出力」で保存したファイルは使えません。</p>
    <p>登録できるのは、選択中の${year}年度の仕訳だけです。ほかの年度の仕訳は、「会計年度」を選び直してから登録してください。</p>
    <p>ファイルを選ぶと内容を確認できます。「登録」を押すまで帳簿には記録されません。一度に登録できるのは${C.MAX_OPS}件までです。</p>
    <p class="row"><label class="f">CSVファイル<input type="file" id="file" accept=".csv,text/csv"></label><button id="sample">見本をダウンロード</button></p>
    <div id="result" aria-live="polite"></div>
    <p class="muted small">列の意味は<a href="#/docs/operation-manual">操作説明書</a>にあります。</p>`.s;
  const box = $('#result');
  $('#sample').addEventListener('click', () => {
    const lines = [C.IMPORT_COLUMNS.join(','), `1,${year}/01/31,売掛金,110000,対象外,売上,100000,課税売上10%,1月分,見本商事,通常`, `1,${year}/01/31,,,,仮受消費税,10000,課税売上10%,1月分,見本商事,通常`];
    download('仕訳の一括入力_見本.csv', `\ufeff${lines.map((l) => `${l}\r\n`).join('')}`);
  });
  $('#file').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    box.innerHTML = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    let src;
    try { src = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { src = new TextDecoder('shift_jis').decode(buf); } // Excelの既定の文字コード
    const r = C.readImport(rows, src, today(), year);
    if (r.errors.length) {
      box.innerHTML = html`<p>このファイルは登録できません。次の内容を確認して、ファイルを選び直してください。</p>${warnBox(r.errors.slice(0, 50), 'bad')}${r.errors.length > 50 && html`<p>ほか${r.errors.length - 50}件</p>`}`.s;
      return;
    }
    const total = r.entries.reduce((a, e) => a + C.totalOf(e.data), 0);
    box.innerHTML = html`${warnBox(r.warnings.map((w) => `${w.message}(${w.nos.length}件: 取引No ${w.nos.slice(0, 20).join('、')}${w.nos.length > 20 ? ' ほか' : ''})`))}
      <div class="row between"><p><b>${r.entries.length}件 / 合計 ${yen(total)}円</b></p><button class="primary" id="go">${r.entries.length}件を登録</button></div>
      ${sidesTable(r.entries.map(({ no, data }) => ({ data, no, account: (code) => C.accountName(S, code), tags: data.source === 'opening' && OPENING_TAG })), { noName: '取引No', noFirst: true })}`.s;
    $('#go').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      if (await dialog(html`<h3>${year}年度に${r.entries.length}件の仕訳を登録しますか</h3><p>登録した記録は消せません。誤りは1件ずつ訂正・取消します。</p>`, { ok: '登録する' })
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
    return html`<tr class="${changed ? 'changed' : ''}"><td>${l.side === 'D' ? '借方' : '貸方'}</td><td><a href="#/ledger/${l.account}/${e.cur.year}">${C.accountNameAt(S, l.account, r.seq)}</a></td>
      <td class="n">${yen(l.amount)}</td><td>${TAX_CODES[l.tax].name}</td></tr>`;
  })}</tbody></table></div>`;
  const fld = (r, prev, k, name) => html`<dt>${name}</dt><dd><span class="${prev && prev[k] !== r.data[k] ? 'changed' : ''}">${(k === 'date' ? ymd(r.data[k]) : r.data[k]) || '(空欄)'}</span></dd>`;
  const last = e.revs.at(-1);
  main.innerHTML = html`<div class="row between head"><h1>仕訳 ${e.id}</h1><div class="row"><button data-act="copy">複写して入力</button>${!e.deleted && html`<a class="btn" href="#/edit/${e.id}">訂正</a><button class="danger" data-act="del">取消(削除)</button>`}</div></div>
    ${e.deleted && html`<div class="note bad">この仕訳は ${dt(last.at)} に取消されました。理由: ${last.reason}</div>`}
    <dl>${fld(last, null, 'date', '取引日')}${fld(last, null, 'description', '摘要')}${fld(last, null, 'partner', '取引先')}
    <dt>登録日時</dt><dd>${dt(e.createdAt)}(取引日から${C.elapsedDays(e.createdAt, e.cur.date)}日 / 入力期限 ${ymd(C.inputDeadline(e.cur.date))}) ${flags(e)}</dd></dl>
    ${linesTable(last)}
    <h2>訂正・取消の履歴</h2><p class="muted small">新しい順。直前の版から変わった箇所に色を付けています。</p>
    ${[...e.revs].reverse().map((r) => {
      const prev = e.revs[r.rev - 2]?.data;
      return html`<div class="rev"><p><b>第${r.rev}版 ${C.OPS[r.op]}</b> ${dt(r.at)} <span class="muted small">操作者 ${r.actor} / 操作ログ ${r.seq}番</span>${r.reason && html`<br>理由: ${r.reason}`}</p>
      ${r.op !== 'delete' && html`<dl>${fld(r, prev, 'date', '取引日')}${fld(r, prev, 'description', '摘要')}${fld(r, prev, 'partner', '取引先')}</dl>${linesTable(r, prev)}`}</div>`;
    })}`.s;
  $('[data-act=copy]').addEventListener('click', () => { setDraft({ ...structuredClone(e.cur), source: null, date: e.cur.year === year ? e.cur.date : `${year}-12-31` }); location.hash = '#/journal'; });
  $('[data-act=del]')?.addEventListener('click', async () => {
    const reason = await dialog(html`<h3>仕訳 ${e.id} を取消しますか</h3><p>集計から除かれます。内容と取消の記録は履歴に残ります。</p>`, { ok: '取消する', danger: true, reason: true });
    if (reason && await commit([{ kind: 'entry', op: 'delete', key: e.id, reason }], '取消しました')) route();
  });
};
