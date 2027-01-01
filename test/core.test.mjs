import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../public/shared/core.js';
import { DOC_FIELDS } from '../public/shared/master.js';
import { setupOps } from './helper.mjs';

// 金額はすべて架空
class Book {
  constructor(y = 2027, scheme) { this.rows = []; this.s = C.emptyState(); this.do(...setupOps(y, scheme)); }
  at = '2027-02-01T10:00:00+09:00';
  do(...ops) {
    for (const o of ops) {
      const { errors, row } = C.prepareOp(this.s, o);
      if (errors.length) throw new Error(errors.join('/'));
      const full = { seq: this.rows.length + 1, at: this.at, actor: 't', ...row };
      this.rows.push(full); C.applyRow(this.s, full); this.last = full;
    }
    return this.last.key;
  }
  add(date, lines, extra = {}) { return this.do({ kind: 'entry', op: 'create', data: entry(date, lines, extra) }); }
}
const entry = (date, lines, extra = {}) => ({ year: Number(date.slice(0, 4)), date, description: '摘要', partner: '甲社', source: null, lines: lines.map(([side, account, amount, tax = 'none']) => ({ side, account, amount, tax })), ...extra });
const sale = (net) => [['D', '104', net * 1.1], ['C', '401', net, 's10'], ['C', '211', net * 0.1, 's10']];

test('日付: 日本式の入力を読み取り、年/月/日で表示する', () => {
  for (const s of ['2027/1/5', '2027/01/05', '2027-01-05', '2027.1.5', '20270105', '2027年1月5日', ' ２０２７／１／５ ']) assert.equal(C.parseDate(s), '2027-01-05', s);
  for (const s of ['', null, '2027/2/30', '01/05/2027', '2027/1-5', '1/5', 'abc']) assert.equal(C.parseDate(s), null, String(s));
  assert.deepEqual([C.showDate('2027-01-05'), C.showDate('2027-01'), C.showDate(null)], ['2027/01/05', '2027/01', '']);
});

test('日付: 2か月期限は月末で丸める', () => {
  assert.equal(C.addMonths('2026-12-31', 2), '2027-02-28');
  assert.equal(C.addMonths('2027-12-31', 2), '2028-02-29');
  assert.equal(C.isLate('2027-03-15T23:59:59+09:00', '2027-01-15'), false);
  assert.equal(C.isLate('2027-03-16T00:00:00+09:00', '2027-01-15'), true);
  assert.equal(C.isDate('2027-02-29'), false);
  assert.equal(C.jstNow(new Date('2026-12-31T15:00:00Z')), '2027-01-01T00:00:00+09:00');
});

test('仕訳: 不正な入力を拒否する', () => {
  const b = new Book();
  const bad = (re, ...a) => assert.throws(() => b.add(...a), re);
  bad(/一致していません/, '2027-01-05', [['D', '104', 100], ['C', '401', 99]]);
  bad(/1円以上/, '2027-01-05', [['D', '104', -5], ['C', '401', -5]]);
  bad(/1円以上/, '2027-01-05', [['D', '104', 1.5], ['C', '401', 1.5]]);
  bad(/1行以上/, '2027-01-05', []);
  bad(/科目を選択/, '2027-01-05', [['D', '999', 1], ['C', '401', 1]]);
  bad(/会計年度/, '2028-01-05', [['D', '104', 1], ['C', '401', 1]]);
  bad(/範囲外/, '2028-01-05', [['D', '104', 1], ['C', '401', 1]], { year: 2027 });
  bad(/摘要または取引先/, '2027-01-05', [['D', '104', 1], ['C', '401', 1]], { description: ' ', partner: '' });
  bad(/税区分/, '2027-01-05', [['D', '104', 1, '__proto__'], ['C', '401', 1]]);
  assert.equal(b.s.entries.size, 0);
});

test('訂正・取消: 前の版が残り、番号は再利用されない', () => {
  const b = new Book(), id = b.add('2027-01-05', sale(1000));
  assert.equal(id, '2027-0001');
  const upd = { kind: 'entry', key: id, op: 'update', data: entry('2027-01-05', sale(2000)) };
  assert.throws(() => b.do(upd), /理由/);
  b.do({ ...upd, reason: '金額誤り' });
  assert.throws(() => b.do({ ...upd, reason: 'x' }), /変更箇所/);
  b.do({ kind: 'entry', key: id, op: 'delete', reason: '重複' });
  assert.throws(() => b.do({ ...upd, reason: 'x' }), /取消済み/);
  const e = b.s.entries.get(id);
  assert.deepEqual(e.revs.map((r) => [r.op, C.totalOf(r.data), r.reason]), [['create', 1100, ''], ['update', 2200, '金額誤り'], ['delete', 2200, '重複']]);
  assert.equal(C.trialBalance(b.s, 2027).rows.length, 0);
  assert.equal(b.add('2027-01-06', sale(1000)), '2027-0002');
  assert.throws(() => b.do({ kind: 'account', key: '104', op: 'delete', reason: 'x' }), /削除できません/);
});

test('検索: 範囲・全角半角・AND', () => {
  const b = new Book();
  b.add('2027-01-05', sale(1000), { partner: 'ＡＢＣ 株式会社' });
  b.add('2027-02-05', sale(5000), { partner: '乙社' });
  b.add('2027-02-06', [['D', '515', 500], ['C', '290', 500]], { partner: '', description: '通信 abc株式会社' });
  const ids = (f) => C.search(b.s, f).map((e) => e.id.slice(-1)).join('');
  assert.equal(ids({ partner: 'abc株式' }), '13');
  assert.equal(ids({ from: '2027-02-01', to: '2027-02-28' }), '23');
  assert.equal(ids({ min: 5000, max: 5000 }), '2');
  assert.equal(ids({ min: 1000 }), '12');
  assert.equal(ids({ from: '2027-02-01', partner: 'ABC' }), '3');
  assert.equal(ids({ noPartner: true }), '3');
  assert.equal(ids({ noPartner: true, from: '2027-02-07' }), '');
  assert.equal(ids({ account: '401', max: 1200 }), '12'); // 2は仮受消費税500円の行が一致
});

test('消費税行: 分割と上乗せ、二重追加なし', () => {
  const { s } = new Book();
  const l = [{ side: 'C', account: '401', amount: 110000, tax: 's10' }];
  const x = C.addTaxLines(s, l, true);
  assert.deepEqual(x.map((r) => [r.account, r.amount]), [['401', 100000], ['211', 10000]]);
  assert.equal(C.addTaxLines(s, x, true).length, 2);
  assert.deepEqual(C.addTaxLines(s, [{ side: 'D', account: '515', amount: 999, tax: 'p10' }], false).map((r) => r.amount), [999, 99]);
  assert.match(C.entryWarnings(s, entry('2027-01-05', [['D', '104', 1000], ['C', '401', 1000, 's10']]), '2027-01-06').join(), /消費税の行/);
  assert.deepEqual(C.entryWarnings(s, entry('2027-01-05', sale(1000)), '2027-01-06'), []);
});

test('消費税: 端数処理と特例の要件', () => {
  const b = new Book();
  for (let m = 1; m <= 3; m++) b.add(`2027-0${m}-28`, sale(500500)); // 税抜 1,501,500
  const t = C.taxSummary(b.s, 2027);
  assert.equal(t.r10.base, 1501000);
  assert.equal(t.national, 117078); // 1,501,000 × 7.8%
  const due = ['2wari', '3wari', 'kani50'].map((scheme) => {
    b.do({ kind: 'year', key: '2027', op: 'update', data: { scheme, baseSales: null } });
    const { nationalDue, localDue } = C.taxSummary(b.s, 2027).selected;
    return [nationalDue, localDue];
  });
  assert.deepEqual(due, [[23400, 6600], [35100, 9900], [58500, 16500]]);
  assert.match(C.schemeCheck(b.s, 2027).warnings.join(), /未入力/);
  b.do({ kind: 'year', key: '2027', op: 'update', data: { scheme: '3wari', baseSales: 10_000_000 } });
  assert.deepEqual(C.schemeCheck(b.s, 2027).warnings, []);
  b.do({ kind: 'year', key: '2027', op: 'update', data: { scheme: '3wari', baseSales: 10_000_001 } });
  assert.match(C.schemeCheck(b.s, 2027).warnings.join(), /超える/);
  b.do({ kind: 'year', key: '2029', op: 'create', data: { scheme: '3wari', baseSales: 0 } });
  assert.match(C.schemeCheck(b.s, 2029).warnings.join(), /適用できません/);
});

test('2割特例: 2026年分まで選べる', () => {
  const b = new Book(2026, '2wari');
  b.add('2026-05-01', sale(1_000_000));
  b.do({ kind: 'year', key: '2026', op: 'update', data: { scheme: '2wari', baseSales: 10_000_000 } });
  assert.deepEqual(C.schemeCheck(b.s, 2026).warnings, []);
  assert.equal(C.taxSummary(b.s, 2026).selected.total, 20000);
  b.do({ kind: 'year', key: '2027', op: 'create', data: { scheme: '2wari', baseSales: 0 } });
  assert.match(C.schemeCheck(b.s, 2027).warnings.join(), /適用できません/);
});

test('基準期間: 免税期間の売上は受取全額、課税期間は税抜で判定する', () => {
  const b = new Book(2027);
  b.add('2027-05-01', [['D', '104', 8_000_000], ['C', '401', 8_000_000, 'exempt_period']]);
  b.add('2027-11-01', sale(2_000_000));
  b.do({ kind: 'year', key: '2029', op: 'create', data: { scheme: '3wari' } });
  assert.equal(C.schemeCheck(b.s, 2029).amount, 10_000_000);
  assert.doesNotMatch(C.schemeCheck(b.s, 2029).warnings.join(), /超える/);
  b.add('2027-12-01', sale(10));
  assert.match(C.schemeCheck(b.s, 2029).warnings.join(), /超える/);
});

test('免税事業者: 納付税額は0円で、課税区分の使用を警告する', () => {
  const b = new Book(2027, 'exempt');
  b.add('2027-05-01', [['D', '104', 1_100_000], ['C', '401', 1_100_000, 'exempt_period']]);
  const t = C.taxSummary(b.s, 2027);
  assert.deepEqual([t.selected.total, t.judgeSales, C.taxDraft(b.s, 2027)], [0, 1_100_000, null]);
  assert.deepEqual(C.schemeCheck(b.s, 2027).warnings, []);
  assert.match(C.entryWarnings(b.s, entry('2027-06-01', sale(1000)), '2027-06-02').join(), /免税事業者/);
});

test('決算・繰越: 精算後に貸借が一致し、前年訂正で不一致を検出する', () => {
  const b = new Book();
  b.add('2027-01-01', [['D', '104', 300000], ['C', '301', 300000]], { source: 'opening', partner: '' });
  assert.throws(() => b.add('2027-01-01', [['D', '104', 1], ['C', '301', 1]], { source: 'opening' }), /登録済み/);
  const first = b.add('2027-03-01', sale(1_000_000));
  b.add('2027-04-01', [['D', '513', 2000, 'p10'], ['D', '151', 200, 'p10'], ['C', '290', 2200]]);
  b.add('2027-05-01', [['D', '190', 400000], ['C', '104', 400000]]);
  const d = C.taxDraft(b.s, 2027);
  assert.deepEqual(d.lines.map((l) => [l.side, l.account, l.amount]), [['D', '211', 100000], ['C', '151', 200], ['C', '212', 30000], ['C', '402', 69800]]);
  b.do({ kind: 'entry', op: 'create', data: d });
  assert.equal(C.taxDraft(b.s, 2027), null);
  assert.equal(C.taxSummary(b.s, 2027).booked, 100000); // 精算仕訳は集計に影響しない
  const k = C.kessan(b.s, 2027);
  assert.equal(k.income, 1_000_000 + 69800 - 2000);
  assert.equal(k.monthly[2].sales, 1_000_000);
  assert.deepEqual([k.assetTotal.open, k.liabTotal.open], [300000, 300000]);
  assert.equal(k.assetTotal.end, k.liabTotal.end);
  const o = C.openingDraft(b.s, 2028), find = (c) => o.lines.find((l) => l.account === c)?.amount;
  assert.deepEqual([find('104'), find('212'), find('301'), find('190'), find('290')], [1_000_000, 30000, 970000, undefined, undefined]);
  b.do({ kind: 'year', key: '2028', op: 'create', data: { scheme: '3wari' } });
  assert.equal(C.openingStatus(b.s, 2028), 'none');
  const oid = b.do({ kind: 'entry', op: 'create', data: o });
  assert.equal(C.openingStatus(b.s, 2028), 'ok');
  b.do({ kind: 'entry', key: first, op: 'delete', reason: 'x' });
  assert.equal(C.openingStatus(b.s, 2028), 'stale');
  b.do({ kind: 'entry', key: oid, op: 'update', reason: '反映', data: C.openingDraft(b.s, 2028) });
  assert.equal(C.openingStatus(b.s, 2028), 'ok');
  const t = C.trialBalance(b.s, 2028);
  assert.equal(t.endD, t.endC);
});

test('元帳: 相手科目・残高、科目名変更後も履歴は当時の名称', () => {
  const b = new Book(), id = b.add('2027-01-05', sale(1000));
  const L = C.ledger(b.s, 2027, '104');
  assert.deepEqual([L.rows[0].counter, L.rows[0].entry.id, L.balance], ['諸口', id, 1100]);
  assert.equal(C.ledger(b.s, 2027, '401').rows[0].counter, '普通預金');
  const seq = b.s.entries.get(id).revs[0].seq;
  b.do({ kind: 'account', key: '104', op: 'update', data: { ...b.s.accounts.get('104'), name: '事業用口座' } });
  assert.equal(C.accountName(b.s, '104'), '事業用口座');
  assert.equal(C.accountNameAt(b.s, '104', seq), '普通預金');
  assert.throws(() => b.do({ kind: 'account', key: '211', op: 'update', data: { ...b.s.accounts.get('211'), active: false } }), /停止できません/);
});

test('元帳の検索: 日付・金額・取引先・空欄で絞り込み、残高は全行から計算', () => {
  const b = new Book();
  b.add('2027-01-05', sale(1000), { partner: 'ABC' });
  b.add('2027-02-05', sale(5000), { partner: 'XYZ' });
  b.add('2027-02-06', [['D', '515', 500], ['C', '104', 500]], { partner: '', description: '通信' });
  const rows = (f) => C.ledger(b.s, 2027, '104', f).rows.map((r) => r.entry.id.slice(-1)).join('');
  assert.equal(rows(), '123');
  assert.equal(rows({ from: '2027-02-01', to: '2027-02-05' }), '2');
  assert.equal(rows({ min: 500, max: 1100 }), '13');
  assert.equal(rows({ partner: 'abc' }), '1');
  assert.equal(rows({ partner: 'abc', min: 5000 }), '');
  const L = C.ledger(b.s, 2027, '104', { noPartner: true });
  assert.deepEqual([L.rows.length, L.rows[0].balance, L.debit, L.credit], [1, 6100, 0, 500]);
  assert.equal(C.ledgerCsv(b.s, 2027, ['104'], { noPartner: true }).trim().split('\n').length, 2);
});

test('減価償却の計算欄', () => {
  const b = new Book();
  const a = { name: 'PC', acquired: '2027-04-01', cost: 400000, life: 4, years: [{ year: 2027, months: 9, normal: 75000, ratio: '80', expense: 60000 }] };
  assert.throws(() => b.do({ kind: 'asset', op: 'create', data: { ...a, years: [{ ...a.years[0], expense: 80000 }] } }), /超えています/);
  b.do({ kind: 'asset', op: 'create', data: a });
  const k = C.kessan(b.s, 2027);
  assert.deepEqual([k.depr[0].book, k.deprTotal, k.deprBooked], [325000, 60000, 0]);
});

test('バックアップ: 欠落・改変を検出する', async () => {
  const b = new Book(); b.add('2027-01-05', sale(1000)); b.add('2027-01-06', sale(1000));
  const f = () => C.makeBackup(b.rows, 'x').then(structuredClone);
  assert.equal(C.entriesOf(await C.checkBackup(await f())).length, 2);
  const old = await f(); delete old.hash; await C.checkBackup(old);
  let x = await f(); x.rows.pop(); await assert.rejects(() => C.checkBackup(x), /件数/);
  x = await f(); delete x.hash; x.rows.splice(5, 1); x.count--; await assert.rejects(() => C.checkBackup(x), /連続/);
  x = await f(); delete x.hash; x.rows.at(-1).data = x.rows.at(-1).data.replace('1100', '1101'); await assert.rejects(() => C.checkBackup(x), /貸借/);
  assert.match(C.journalCsv(b.s, C.entriesOf(b.s)), /^\ufeff仕訳番号/);
  // 貸借をそろえた書き換えも指紋で検出する
  x = await f(); x.rows.at(-1).data = x.rows.at(-1).data.replaceAll('1000', '2000').replaceAll('1100', '2100');
  await assert.rejects(C.checkBackup(x), /指紋/);
  const mark = { seq: old.rows.length, hash: await C.logHash(old.rows) };
  assert.equal(C.firstDiff(old.rows, x.rows), old.rows.length);
  b.add('2027-01-07', sale(1000));
  assert.equal(C.firstDiff(old.rows, b.rows), null);
  assert.equal(await C.matchesMark(b.rows, mark), true);
  assert.equal(await C.matchesMark(b.rows.slice(0, 5), mark), false);
});

test('バックアップ: 今の帳簿と比べる', async () => {
  const b = new Book(); b.add('2027-01-05', sale(1000));
  const f = structuredClone(await C.makeBackup(b.rows, 'x')), n = f.rows.length;
  let r = await C.compareBackup(f, b.rows);
  assert.deepEqual([r.diff, r.added], [null, 0]);
  const y = r.years.find((t) => t.year === 2027);
  assert.deepEqual(y.file, { year: 2027, entries: 1, deleted: 0, endD: 1100, endC: 1100 });
  assert.deepEqual(y.now, y.file);
  // 書き出した後の追加は不一致にしない
  b.add('2027-01-06', sale(1000));
  r = await C.compareBackup(f, b.rows);
  assert.deepEqual([r.diff, r.added, r.years.find((t) => t.year === 2027).now.entries], [null, 1, 2]);
  // 帳簿側の欠落と書き換えは不一致にする
  assert.equal((await C.compareBackup(f, b.rows.slice(0, n - 1))).diff, n);
  const changed = structuredClone(b.rows); changed[n - 1].reason = 'x';
  assert.equal((await C.compareBackup(f, changed)).diff, n);
  await assert.rejects(C.compareBackup({ ...f, count: 0 }, b.rows), /件数/);
});

test('仕訳の一括入力: 複数行・引用符・開始残高を読み、警告をまとめる', () => {
  const b = new Book(), head = C.IMPORT_COLUMNS.join(',');
  const r = C.readImport(b.rows, `\ufeff${head}\r\n1,2027/01/01,普通預金,"1,000",対象外,元入金,1000,対象外,開始,,開始残高\r\n2,2027-01-05,売掛金,1100,対象外,売上,1000,課税売上10%,"a,""b""",甲社,\r\n2,2027-01-05,,,,仮受消費税,100,課税売上10%,"a,""b""",甲社,\r\n3,2027/01/06,普通預金,5,対象外,事業主借,5,対象外,x,甲社,通常\r\n4,2027/01/06,普通預金,5,対象外,事業主借,5,対象外,x,甲社,通常\r\n`, '2027-01-31', 2027);
  assert.deepEqual(r.errors, []);
  assert.equal(r.entries.length, 4);
  assert.equal(r.entries[0].data.source, 'opening');
  assert.equal(r.entries[1].data.description, 'a,"b"');
  assert.deepEqual(r.entries[1].data.lines.map((l) => [l.side, l.account, l.amount, l.tax]), [['D', '111', 1100, 'none'], ['C', '401', 1000, 's10'], ['C', '211', 100, 's10']]);
  assert.deepEqual(r.warnings.map((w) => w.nos), [['4']]); // ファイル内の二重登録
  const late = C.readImport(b.rows, `${head}\n1,2027/01/01,普通預金,1,対象外,事業主借,1,対象外,x,甲社,\n2,2027/02/01,普通預金,1,対象外,事業主借,1,対象外,x,甲社,\n`, '2027-12-31', 2027);
  assert.deepEqual(late.warnings.map((w) => w.nos), [['1', '2']]);
  assert.equal(b.s.entries.size, 0);
  b.do(...r.entries.map(({ data }) => ({ kind: 'entry', op: 'create', data })));
  assert.equal(b.s.entries.size, 4);
});

test('仕訳の一括入力: 誤りがあれば行番号を示して拒否する', () => {
  const b = new Book(), head = C.IMPORT_COLUMNS.join(',');
  const bad = (re, ...lines) => { const r = C.readImport(b.rows, [head, ...lines].join('\n'), '2027-01-31', 2027); assert.match(r.errors.join('\n'), re); };
  const ok = '1,2027/01/05,普通預金,5,対象外,売掛金,5,対象外,x,甲社,通常';
  bad(/仕訳がありません/);
  bad(/2行目: 借方科目「預金」/, ok.replace('普通預金', '預金'));
  bad(/2行目: 借方税区分「」/, ok.replace('対象外', ''));
  bad(/2行目: 借方金額/, ok.replace('普通預金,5', '普通預金,1.5'));
  bad(/2行目: 列の数/, `${ok},`);
  bad(/3行目: 取引No 1 の取引日/, ok, ok.replace('01/05', '01/06'));
  bad(/4行目: 取引No 1 の行が離れて/, ok, ok.replace(/^1/, '2'), ok);
  bad(/取引No 1: 借方合計と貸方合計/, ok.replace('売掛金,5', '売掛金,6'));
  bad(/日付が正しくありません/, ok.replace('2027/01/05', '1月5日'));
  // 帳簿にある年度でも、選択中の会計年度でなければ1件も取り込まない
  b.do({ kind: 'year', op: 'create', key: '2028', data: { scheme: 'exempt' } });
  bad(/^3行目: 取引日が2027年度ではありません\(2028\/01\/05\)$/, ok, ok.replace(/^1/, '2').replace('2027', '2028'));
  assert.deepEqual(C.readImport(b.rows, `${head}\n${ok.replace('2027', '2028')}`, '2028-01-31', 2028).errors, []);
  bad(/引用符/, `"${ok}`);
  assert.match(C.readImport(b.rows, '取引No,備考\n', '2027-01-31', 2027).errors.join(), /列がありません.*備考/s);
  // 「CSV出力」で保存したファイルは、列の不足ではなく理由を示す
  for (const csv of [C.journalCsv(b.s, []), C.ledgerCsv(b.s, 2027, []), C.historyCsv(b.s, 2027)]) {
    const { errors } = C.readImport(b.rows, csv, '2027-01-31', 2027);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /「CSV出力」で保存したファイル/);
  }
  const many = Array.from({ length: C.MAX_OPS + 1 }, (_, i) => ok.replace(/^1/, i + 1));
  bad(/200件まで/, ...many);
});

test('書類: 記入内容を検査して差し込み、事業者名の変更で消えない', () => {
  const s = new Book().s, save = (data) => C.prepareOp(s, { kind: 'settings', op: 'update', key: 'main', data });
  const base = { businessName: 'テスト商店' };
  assert.deepEqual(save({ ...base, docs: { manager: ' ' } }).errors, ['変更箇所がありません']);
  assert.match(save({ ...base, docs: { startDate: '2027-02-30' } }).errors.join(), /備付開始日/);
  const r = save({ ...base, docs: { startDate: '2027-01-01', manager: '山田', other: 'x' } });
  assert.deepEqual(r.errors, []);
  const data = JSON.parse(r.row.data);
  assert.deepEqual(Object.keys(data.docs), ['startDate', 'manager']);
  const f = C.fillDoc(data, '〔備付開始日〕〔事業者名〕〔制定日〕');
  assert.equal(f.values['備付開始日'], '2027年1月1日');
  assert.deepEqual(f.missing, ['制定日']);
});

test('書類: ひな形の〔 〕は、コマンド例を除いてすべて記入項目にある', () => {
  const names = new Set(['事業者名', ...DOC_FIELDS.map((f) => f.name)]), used = new Set();
  for (const doc of ['system-overview', 'operation-manual', 'operating-rules', 'backup-restore']) {
    const src = readFileSync(new URL(`../public/docs/${doc}.md`, import.meta.url), 'utf8').replace(/^```[\s\S]*?^```/gm, '');
    for (const [, n] of src.matchAll(/〔([^〕]*)〕/g)) { assert.ok(names.has(n), `${doc}: ${n}`); used.add(n); }
  }
  assert.deepEqual([...names].filter((n) => !used.has(n)), []);
});

test('簡易課税: 事業の種類ごとのみなし仕入率で計算する', () => {
  for (const [scheme, due] of [['kani90', 7800], ['kani80', 15600], ['kani70', 23400], ['kani60', 31200], ['kani50', 39000], ['kani40', 46800]]) {
    const b = new Book(2026, scheme);
    b.add('2026-02-01', [['D', '104', 1_100_000], ['C', '401', 1_000_000, 's10'], ['C', '211', 100_000, 's10']]);
    const t = C.taxSummary(b.s, 2026);
    assert.deepEqual([t.selected.nationalDue, t.selected.key], [due, scheme]);
  }
});
