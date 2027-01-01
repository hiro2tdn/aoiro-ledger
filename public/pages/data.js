// 帳簿全体のデータ: 初期設定、書き出したファイルの取り込みと確認
import * as C from '../shared/core.js';
import { defaultScheme } from '../shared/master.js';
import { $, alertBox, dialog, download, html, main, onSubmit, toast, yen } from '../ui/dom.js';
import { api, commit, load, markKey, ME, mismatch, rows, today } from '../ui/store.js';
import { askAdmin, schemeOpts } from '../ui/parts.js';
import { pages, route } from '../ui/router.js';

/** 書き出したファイルを読み、壊れていないか検査する */
async function readExport(content) {
  let b;
  try { b = JSON.parse(content); } catch { throw new Error('書き出したファイル(JSON)ではありません'); }
  return { backup: b, state: await C.checkBackup(b) };
}

async function importFile(content) {
  const { backup: b, state: st } = await readExport(content);
  if (!st.years.size) throw new Error('ファイルに帳簿のデータがありません');
  const ok = await dialog(html`<h3>取り込みますか</h3><dl><dt>事業者名</dt><dd>${st.settings.businessName}</dd><dt>会計年度</dt><dd>${[...st.years.keys()].sort().join('、')}</dd>
    <dt>仕訳</dt><dd>${C.entriesOf(st).length}件</dd><dt>操作ログ</dt><dd>${b.rows.length}件</dd><dt>書き出し日時</dt><dd>${b.exported_at}</dd></dl>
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
  <details><summary>書き出したデータを取り込む</summary><p>「全データの書き出し・確認」画面で書き出したファイルか、${ME.admin ? '' : 'アプリの管理者から受け取った'}バックアップを選ぶと、帳簿全体を取り込みます。</p>
  <p><label class="f">書き出したファイル(JSON)<input type="file" id="import" accept=".json,application/json"></label></p></details>${ME.admin && html`<p><a href="#/users">管理者メニューへ</a></p>`}`.s;
  const f = $('form');
  f.year.addEventListener('input', () => { f.scheme.value = defaultScheme(Number(f.year.value)); });
  onSubmit(f, async (d) => {
    if (await commit(C.setupOps(d.year, d.scheme, d.businessName), '帳簿を作成しました')) { await load(); location.hash = '#/years'; }
  });
  $('#import').addEventListener('change', async (ev) => {
    const input = ev.target, file = input.files[0];
    if (!file) return;
    input.disabled = true;
    try { await importFile(await file.text()); } catch (e) { await alertBox(e.message); } finally { input.disabled = false; input.value = ''; }
  });
};

async function checkFile(content) {
  const { backup: b } = await readExport(content); // ファイルの問題を、通信の失敗より先に知らせる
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
  main.innerHTML = html`<h1>全データの書き出し・確認</h1><p>自分の帳簿の全データを、訂正・取消の履歴も含めて1つのファイルに書き出します。${ME.admin ? 'バックアップは毎日自動で行うので' : 'バックアップはアプリの管理者が行うので'}、手元にも残したいときだけ使ってください。</p>
    <p class="row"><button class="primary" id="dl">全データを書き出す</button></p>
    <h2>書き出したファイルを確認</h2><p>ファイルが壊れていないか、今の帳簿と一致するかを調べます。帳簿は変わりません。</p>
    <p><label class="f">書き出したファイル(JSON)<input type="file" id="check" accept=".json,application/json"></label></p><div id="checked" role="status"></div>
    <h2>改ざんの確認</h2>
    ${mismatch ? html`<div class="note bad">操作ログの1〜${mismatch.seq}番が、以前の控えと一致しません。${askAdmin()}
      ${mismatch.local && !ME.admin && html`<p>一致しないのは、このブラウザの控えだけです。管理者と原因を確認してから解除してください。</p><p><button class="danger" id="forget">警告を解除</button></p>`}</div>`
      : html`<div class="note ok">帳簿の記録が後から書き換えられていないかを、自動で確認しています。異常はありません。</div>`}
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
