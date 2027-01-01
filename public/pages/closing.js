// 決算: 決算書転記、消費税、減価償却資産
import * as C from '../shared/core.js';
import { $, $$, dateInput, html, main, onSubmit, parseAmount, warnBox, yen, ymd } from '../ui/dom.js';
import { commit, S, setDraft, year } from '../ui/store.js';
import { caption } from '../ui/parts.js';
import { notFound, pages } from '../ui/router.js';

pages.kessan = () => {
  const k = C.kessan(S, year), r = (l, n, cls = '') => html`<tr class="${cls}"><td>${l}</td><td class="n">${yen(n)}</td></tr>`, warns = [];
  if (k.assetTotal.end !== k.liabTotal.end) warns.push('貸借対照表の資産合計と負債・資本合計が一致していません。');
  if (k.deprTotal !== k.deprBooked) warns.push(`減価償却の計算欄の必要経費算入額(${yen(k.deprTotal)}円)と、減価償却費の仕訳(${yen(k.deprBooked)}円)が一致していません。`);
  if (C.taxDraft(S, year)) warns.push('仮受消費税・仮払消費税が精算されていません。「消費税」画面から決算整理仕訳を登録してください。');
  main.innerHTML = html`<h1>決算書転記</h1>${caption()}${warnBox(warns)}
    <p class="muted small">確定申告書等作成コーナーの入力順に合わせています。丸数字は令和7年分までの一般用様式の目安です。実際の画面の科目名と照合して入力してください。</p>
    <div class="cols"><section><h2>1. 損益計算書</h2><table class="narrow">
    <tbody>${r('① 売上(収入)金額(雑収入を含む)', k.revenue, 'total')}${r('　うち雑収入', k.misc)}${r('③ 仕入金額', k.purchase)}${r('⑦ 差引金額', k.gross, 'total')}
    ${k.expenses.map((e) => r(e.label, e.amount))}${r('㉜ 経費計', k.expenseTotal, 'total')}${r('㉝ 差引金額(青色申告特別控除前の所得)', k.income, 'total')}</tbody></table></section>
    <section><h2>2. 月別売上(収入)金額及び仕入金額</h2><table class="narrow"><thead><tr><th>月</th><th class="n">売上(収入)金額</th><th class="n">仕入金額</th></tr></thead>
    <tbody>${k.monthly.map((m, i) => html`<tr><td>${i + 1}月</td><td class="n">${yen(m.sales)}</td><td class="n">${yen(m.purchase)}</td></tr>`)}
    <tr><td>雑収入</td><td class="n">${yen(k.misc)}</td><td></td></tr><tr class="total"><td>計</td><td class="n">${yen(k.revenue)}</td>
    <td class="n">${yen(k.purchase)}</td></tr></tbody></table></section></div>
    <h2>3. 減価償却費の計算</h2>${k.depr.length
    ? html`<div class="scroll"><table><thead><tr><th>資産の名称</th><th>取得年月</th><th class="n">取得価額</th><th>償却方法</th><th class="n">耐用年数</th><th class="n">償却期間</th><th class="n">本年分の償却費</th>
    <th class="n">事業専用割合</th><th class="n">必要経費算入額</th><th class="n">未償却残高</th></tr></thead><tbody>
    ${k.depr.map((d) => html`<tr><td><a href="#/assets/${d.id}">${d.asset.name}</a></td><td>${ymd(d.asset.acquired.slice(0, 7))}</td><td class="n">${yen(d.asset.cost)}</td><td>${d.asset.method}</td>
      <td class="n">${d.asset.life}年</td><td class="n">${d.months}/12月</td><td class="n">${yen(d.normal)}</td><td class="n">${d.ratio}%</td><td class="n">${yen(d.expense)}</td>
      <td class="n">${yen(d.book)}</td></tr>`)}
    <tr class="total"><td colspan="8">計</td><td class="n">${yen(k.deprTotal)}</td><td></td></tr></tbody></table></div>`
    : html`<p class="muted">${year}年の償却額が登録された資産はありません。<a class="no-print" href="#/assets">減価償却資産を登録</a></p>`}
    <h2>4. 貸借対照表</h2><div class="cols">${[['資産の部', k.assets, k.assetTotal], ['負債・資本の部', k.liabs, k.liabTotal]].map(([t, xs, sum]) => html`
      <section><h3>${t}</h3><table class="narrow"><thead><tr><th>科目</th><th class="n">期首(1月1日)</th><th class="n">期末(12月31日)</th></tr></thead>
      <tbody>${xs.map((x) => html`<tr><td>${x.label}</td><td class="n">${yen(x.open)}</td><td class="n">${yen(x.end)}</td></tr>`)}
      <tr class="total"><td>合計</td><td class="n">${yen(sum.open)}</td><td class="n">${yen(sum.end)}</td></tr></tbody></table></section>`)}</div>`.s;
};

pages.tax = () => {
  const t = C.taxSummary(S, year), b = C.schemeCheck(S, year), d = C.taxDraft(S, year), sel = t.selected;
  const rows3 = [['消費税額(国税)', (s) => t.national], ['控除税額', (s) => s.deduction], ['納付税額(国税)', (s) => s.nationalDue], ['納付税額(地方)', (s) => s.localDue]];
  main.innerHTML = html`<h1>消費税</h1>${caption()}${warnBox(b.warnings)}
    <h2>課税売上高</h2><table class="narrow"><thead><tr><th>区分</th><th class="n">税抜売上</th><th class="n">仮受消費税</th><th class="n">課税標準額(千円未満切捨て)</th></tr></thead><tbody>
    ${[['課税売上10%', t.r10], ['課税売上8%(軽減)', t.r8]].map(([n, r]) => html`<tr><td>${n}</td><td class="n">${yen(r.net)}</td><td class="n">${yen(r.tax)}</td><td class="n">${yen(r.base)}</td></tr>`)}
    <tr class="total"><td>計</td><td class="n">${yen(t.r10.net + t.r8.net)}</td><td class="n">${yen(t.booked)}</td><td class="n">${yen(t.r10.base + t.r8.base)}</td></tr></tbody></table>
    <dl><dt>免税売上(輸出等)</dt><dd>${yen(t.detail.s_export.net)}円</dd><dt>免税期間の売上</dt><dd>${yen(t.detail.exempt_period.net)}円</dd><dt>仮払消費税</dt><dd>${yen(t.purchaseTax)}円</dd>
    <dt>基準期間(${b.base}年)の課税売上高</dt><dd>${b.amount === null ? '未入力' : `${yen(b.amount)}円(${b.manual ? '手入力' : '帳簿から集計'})`}</dd></dl>
    <h2>納付税額の試算</h2><div class="scroll"><table class="narrow"><thead><tr><th></th>${t.schemes.map((s) => html`<th class="n">${s.name}${s.key === sel.key && '(選択中)'}</th>`)}</tr></thead><tbody>
    ${rows3.map(([n, f]) => html`<tr><td>${n}</td>${t.schemes.map((s) => html`<td class="n">${yen(f(s))}</td>`)}</tr>`)}
    <tr class="total"><td>納付税額 合計</td>${t.schemes.map((s) => html`<td class="n">${yen(s.total)}</td>`)}</tr>
    <tr><td>適用できる年分</td>${t.schemes.map((s) => html`<td class="n">${s.to === 9999 ? '届出が必要' : `${s.from}〜${s.to}年`}</td>`)}</tr></tbody></table></div>
    <p class="muted small">国税・地方税をそれぞれ百円未満切捨てで計算するため、「仮受消費税×割合」より少し小さくなることがあります。貸倒れ、売上返還、中間納付、一般課税には対応していません。確定額は申告書作成コーナーの結果を使ってください。</p>
    <h2>決算整理仕訳</h2>${d ? html`
    <p>仮受・仮払消費税を精算し、納付税額(${sel.name}: ${yen(sel.total)}円)を未払消費税に計上する仕訳を作ります。差額は雑収入(不足時は雑費)になります。すべての取引を入力した後に作ってください。ボタンを押すと仕訳入力の画面が開き、そこで「登録」を押すまで記録されません。</p>
    <p><button id="draft" class="primary">決算整理仕訳を作る</button></p>`
    : html`<p class="muted">精算する仮受・仮払消費税の残高はありません。</p>`}`.s;
  $('#draft')?.addEventListener('click', () => { setDraft(d); location.hash = '#/journal'; });
};

pages.assets = (id) => {
  const a = S.assets.get(id);
  if (id && id !== 'new' && !a) return notFound();
  if (!id) {
    main.innerHTML = html`<div class="row between head"><h1>減価償却資産</h1><a class="btn primary" href="#/assets/new">資産を登録</a></div>
    <p>決算書に転記する資産と、年ごとの償却額を登録します。償却費の仕訳は自動では作られないので、「仕訳入力」で登録してください。</p>
    ${S.assets.size ? html`<div class="scroll"><table><thead><tr><th>名称</th><th>取得日</th><th class="n">取得価額</th><th class="n">耐用年数</th><th>入力済みの年</th></tr></thead>
      <tbody>${[...S.assets].map(([k, x]) => html`<tr><td><a href="#/assets/${k}">${x.name}</a></td><td>${ymd(x.acquired)}</td><td class="n">${yen(x.cost)}</td><td class="n">${x.life}年</td>
      <td>${x.years.map((y) => y.year).join('、') || 'なし'}</td></tr>`)}</tbody></table></div>`
      : html`<p class="muted">登録された資産はありません。</p>`}`.s;
    return;
  }
  const ys = structuredClone(a?.years ?? []);
  if (!ys.some((y) => y.year === year)) ys.push({ year, months: 12, normal: null, ratio: ys.at(-1)?.ratio ?? '', expense: null });
  main.innerHTML = html`<h1>${a ? `減価償却資産 ${a.name}` : '減価償却資産の登録'}</h1><form class="panel" autocomplete="off"><div class="row">
    <label class="f">名称<input name="name" required maxlength="60" value="${a?.name}"></label><label class="f">取得日${dateInput('acquired', a?.acquired, { required: true })}</label>
    <label class="f">取得価額<input name="cost" class="amt" inputmode="numeric" required value="${yen(a?.cost)}"></label><label class="f">耐用年数<input name="life" class="short" inputmode="numeric" required value="${a?.life}"></label>
    <label class="f">償却方法<input name="method" value="${a?.method ?? '定額法'}"></label></div>
    <h2>年ごとの償却額</h2><div class="scroll"><table><thead><tr><th>年</th><th>償却期間(月)</th><th>本年分の償却費(全体)</th><th>事業専用割合(%)</th><th>必要経費算入額</th></tr></thead>
    <tbody>${ys.sort((p, q) => p.year - q.year).map((y) =>
    html`<tr data-y><td><input class="short" data-k="year" inputmode="numeric" aria-label="年" value="${y.year}"></td>
    <td><input class="short" data-k="months" inputmode="numeric" aria-label="償却期間" value="${y.months}"></td>
    <td><input class="amt" data-k="normal" inputmode="numeric" aria-label="本年分の償却費" value="${yen(y.normal)}"></td>
    <td><input class="short" data-k="ratio" inputmode="decimal" aria-label="事業専用割合" value="${y.ratio}"></td>
    <td><input class="amt" data-k="expense" inputmode="numeric" aria-label="必要経費算入額" value="${yen(y.expense)}"></td></tr>`)}</tbody></table></div>
    <p class="muted small">償却費が空欄の年は登録しません。別の年を入力するには、画面左上の会計年度を切り替えます。</p>
    <p class="actions row"><button class="primary">登録</button><a class="btn" href="#/assets">やめる</a></p></form>`.s;
  onSubmit($('form'), async (d) => {
    const value = (i) => (i.dataset.k === 'ratio' ? i.value.normalize('NFKC').trim() : parseAmount(i.value));
    const years = $$('[data-y]').map((tr) => Object.fromEntries($$('input', tr).map((i) => [i.dataset.k, value(i)])))
      .filter((y) => y.normal !== null || y.expense !== null);
    const data = { name: d.name, acquired: d.acquired, cost: parseAmount(d.cost), life: parseAmount(d.life), method: d.method, years };
    if (await commit([a ? { kind: 'asset', op: 'update', key: id, data } : { kind: 'asset', op: 'create', data }], '資産を登録しました')) location.hash = '#/assets';
  });
};
