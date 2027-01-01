// 設定: 勘定科目、年度・繰越・事業者名
import * as C from '../shared/core.js';
import { ACCOUNTS, CATEGORIES, KESSAN_BY_CATEGORY, TAX_CODES, defaultScheme } from '../shared/master.js';
import { $, $$, alertBox, dialog, html, main, onSubmit, opts, parseAmount, Safe, yen } from '../ui/dom.js';
import { commit, keepInput, load, openingInput, S, setDraft, setYear } from '../ui/store.js';
import { accLink, blankLine, schemeOpts, taxOpts } from '../ui/parts.js';
import { notFound, pages, route } from '../ui/router.js';

pages.accounts = (code) => {
  const a = S.accounts.get(code), isNew = code === 'new';
  if (code && !a && !isNew) return notFound();
  const kName = (x) => KESSAN_BY_CATEGORY[x.category].find(([k]) => k === x.kessan)?.[1];
  if (!code) {
    main.innerHTML = html`<div class="row between head"><h1>勘定科目</h1><a class="btn primary" href="#/accounts/new">科目を追加</a></div>${Object.entries(CATEGORIES).map(([c, n]) => html`
    <h2>${n}</h2><div class="scroll"><table><thead><tr><th>コード</th><th>科目名</th><th>決算書の対応欄</th><th>既定の税区分</th><th></th></tr></thead><tbody>
    ${C.sortedAccounts(S).filter((x) => x.category === c).map((x) =>
      html`<tr><td>${x.code}</td><td>${accLink(x.code)} ${!x.active && html`<span class="tag void-tag">使用しない</span>`}</td><td>${kName(x)}</td><td>${TAX_CODES[x.defaultTax].name}</td>
      <td><a href="#/accounts/${x.code}">変更</a></td></tr>`)}</tbody></table></div>`)}`.s;
    return;
  }
  const x = a ?? { category: 'expense', kessan: 'free', defaultTax: 'p10', active: true };
  /** 区分 c で使われていない、いちばん小さいコード */
  const next = (c) => {
    const h = ACCOUNTS.find((z) => z.category === c).code[0];
    for (let i = 1; i < 100; i++) { const k = h + String(i).padStart(2, '0'); if (!S.accounts.has(k)) return k; }
    return '';
  };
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
  const ys = [...S.years.keys()].map(Number).sort((a, b) => b - a), next = ys[0] + 1, label = { none: '未繰越', stale: '前年期末と不一致' };
  main.innerHTML = html`<h1>年度・繰越・事業者名</h1>
  <h2>次の年度</h2><form id="add" class="panel"><div class="row"><label class="f">年度<input class="short" name="year" value="${next}" readonly></label>
    <label class="f">消費税の計算方法<select name="scheme">${schemeOpts(defaultScheme(next))}</select></label>
    <button class="primary">${next}年度を追加して残高を繰越</button></div></form>
  ${ys.map((y) => {
    const v = S.years.get(String(y)), st = C.openingStatus(S, y), o = C.openingEntry(S, y);
    const button = st === 'none' ? html`<button class="primary" data-carry="${y}">${y - 1}年から繰越</button>`
      : st === 'stale' ? html`<button class="primary" data-carry="${y}">${y - 1}年の期末残高に合わせて訂正</button>`
        : st === 'na' && !o && html`<button data-open="${y}">開始残高を入力</button>`;
    return html`<section class="panel"><h2>${y}年</h2><form data-year="${y}"><div class="row"><label class="f">消費税の計算方法<select name="scheme">${schemeOpts(v.scheme)}</select></label>
      <label class="f">基準期間(${y - 2}年)の課税売上高<input class="amt" name="baseSales" inputmode="numeric" placeholder="${ys.includes(y - 2) ? '帳簿から集計' : '未入力'}" value="${yen(v.baseSales)}"></label><button>設定を保存</button></div></form>
      ${button && html`<p>開始残高: ${label[st]} ${button}</p>`}</section>`;
  })}
  <p class="muted small">繰越した後に前年の仕訳を訂正すると、開始残高が「前年期末と不一致」になります。その横に出るボタンで訂正してください。</p>
  <h2>事業者名</h2><form id="biz" class="panel"><div class="row"><label class="f">事業者名(屋号・氏名)<input name="businessName" required maxlength="60" value="${S.settings.businessName}"></label><button>保存</button></div></form>`.s;
  const unsettled = async (y) => !C.taxDraft(S, y) || await dialog(html`<p>${y}年の仮受・仮払消費税が精算されていません。先に「会計年度」で${y}年度を選び、「消費税」画面で決算整理仕訳を登録することをおすすめします。このまま繰越しますか。</p>`, { ok: 'このまま繰越' });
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
    const kept = openingInput(y); // 途中まで入力していれば、続きを出す
    if (kept) keepInput(kept);
    else setDraft({ year: y, date: `${y}-01-01`, source: 'opening', description: '開始残高', partner: '', lines: [{ ...blankLine('D'), account: '104' }, { ...blankLine('C'), account: '301' }] });
    location.hash = '#/journal';
  }));
  onSubmit($('#add'), async (d) => {
    if (!await unsettled(next - 1)) return;
    const data = C.openingDraft(S, next), ops = [{ kind: 'year', op: 'create', key: d.year, data: { scheme: d.scheme } }];
    if (data) ops.push({ kind: 'entry', op: 'create', data });
    if (await commit(ops, `${next}年度を追加しました`)) { await load(); setYear(next); route(); }
  });
  onSubmit($('#biz'), async (d) => { if (await commit([{ kind: 'settings', op: 'update', key: 'main', data: { ...S.settings, ...d } }], '保存しました')) route(); });
};
