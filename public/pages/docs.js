// システム関係書類(簡易Markdown)
import * as C from '../shared/core.js';
import { DOC_FIELDS } from '../shared/master.js';
import { $, alertBox, dateInput, dialog, download, esc, html, main, onSubmit, Safe } from '../ui/dom.js';
import { commit, ME, S, today } from '../ui/store.js';
import { pages } from '../ui/router.js';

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
    else if (l.startsWith('|')) {
      const t = block(/^\|/).filter((x) => !/^\|[\s|:-]+$/.test(x)).map((x) => x.slice(1, -1).split('|').map((c) => inline(c.trim())));
      const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
      out.push(`<div class="scroll"><table><thead>${row(t[0], 'th')}</thead><tbody>${t.slice(1).map((r) => row(r, 'td')).join('')}</tbody></table></div>`);
    } else if (/^- /.test(l)) out.push(`<ul>${block(/^- /).map((x) => `<li>${inline(x.slice(2))}</li>`).join('')}</ul>`);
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
  const head = html`<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${new Safe(DOC_STYLE)}</style>`;
  const body = docs.map((d) => html`<article>${new Safe(d.body)}</article>`);
  download(`${title}_${today()}.html`, html`<!DOCTYPE html><html lang="ja"><head>${head}</head><body>${body}</body></html>`.s, 'text/html;charset=utf-8');
}
const onDownload = (names, title) => $('#dl').addEventListener('click', async (ev) => {
  const b = ev.currentTarget;
  b.disabled = true;
  try { await downloadDocs(names, title); } catch (e) { await alertBox(e.message); } finally { b.disabled = false; }
});

function docsForm() {
  const d = S.settings.docs ?? {};
  main.innerHTML = html`<h1>書類の記入内容</h1><p>入力した内容が書類に反映されます。分からない項目は空欄のまま保存し、後から入力できます。</p>
    <form autocomplete="off"><div class="panel docfields">${DOC_FIELDS.map((f) => html`<div class="docfield">
      <div><label for="doc-${f.key}">${f.name}</label><p id="hint-${f.key}" class="muted small">${f.hint}</p></div>
      ${f.type === 'date'
    ? dateInput(f.key, d[f.key], { id: `doc-${f.key}`, describedby: `hint-${f.key}` })
    : html`<input id="doc-${f.key}" name="${f.key}" maxlength="200" value="${d[f.key]}" aria-describedby="hint-${f.key}">`}</div>`)}</div>
    <p class="muted small">事業者名は「<a href="#/years">年度・繰越・事業者名</a>」の名称(${S.settings.businessName})を使います。</p>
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
      <ul>${Object.entries(DOCS).map(([k, t]) => html`<li><a href="#/docs/${k}">${t}</a>${k === 'backup-restore' && !ME.admin && '(アプリの管理者が行う作業の手順)'}</li>`)}</ul>`.s;
    onDownload(Object.keys(DOCS), 'システム関係書類');
    return;
  }
  const at = location.hash;
  let d;
  try { d = await readDoc(name); } catch (e) { d = { body: `<h1>${DOCS[name]}</h1><p>${esc(e.message)}</p>`, missing: [] }; }
  if (location.hash !== at) return; // 読み込み中に別の画面へ移った
  // どの画面でも題名が同じ位置になるよう、題名を先頭に出し、リンクやボタンはその横か下に置く
  const [, title, body] = d.body.match(/^(<h1>.*?<\/h1>)([\s\S]*)$/);
  main.innerHTML = html`<div class="row between head">${new Safe(title)}
      ${!admin && html`<div class="row"><button id="dl">ダウンロード</button><button id="print">印刷</button></div>`}</div>
    ${!admin && name !== 'operation-manual' && html`<p class="no-print"><a href="#/docs">書類の一覧へ戻る</a></p>`}
    ${d.missing.length > 0 && html`<div class="note warn no-print">未入力の項目: ${d.missing.join('、')} <a href="#/docs/edit">記入内容を入力</a></div>`}<article class="doc">${new Safe(body)}</article>`.s;
  if (admin) return;
  onDownload([name], DOCS[name]);
  $('#print').addEventListener('click', () => print());
};
