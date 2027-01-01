// 実際のブラウザ(Chrome)で画面を動かす統合テスト。Chromeの場所は CHROME_PATH で変えられる
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { jstNow } from '../public/shared/core.js';
import { startWorker } from './helper.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ledger-ui-')), PORT = 18788, URL_ = `http://localhost:${PORT}`;
const today = jstNow().slice(0, 10), year = Number(today.slice(0, 4)), shown = today.replaceAll('-', '/');
let stop, browser, page;
const problems = []; // 画面で起きた例外と、コンソールのエラー

const main = () => page.locator('#main');
const title = (name) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
const open = async (hash, name) => { await page.evaluate((h) => { location.hash = h; }, hash); await title(name); };
const toast = (text) => page.locator('#toast.on', { hasText: text }).waitFor();
const button = (name, root = main()) => root.getByRole('button', { name, exact: true });
const slip = () => page.locator('#slip');
const dialog = () => page.locator('#dialog');
const savedFile = async (click) => { const [d] = await Promise.all([page.waitForEvent('download'), click()]); return { name: d.suggestedFilename(), path: await d.path(), text: readFileSync(await d.path(), 'utf8') }; };
/** 仕訳入力の画面で、借方・貸方が1行ずつの仕訳を入力する */
async function fillEntry(debit, credit, amount, description) {
  const line = (s) => page.locator(`[data-side=${s}] .line`);
  await line('D').getByLabel('勘定科目').selectOption({ label: debit });
  await line('C').getByLabel('勘定科目').selectOption({ label: credit });
  await line('D').getByLabel('金額').fill(amount);
  await slip().getByLabel('摘要').fill(description);
  await slip().getByLabel('取引先').fill('見本商事');
}

before(async () => {
  stop = await startWorker(dir, PORT, { LOCAL_NO_AUTH: 1 });
  // LANG がないと、日本語のファイル名を確かめられない
  browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8' }, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) });
  page = await browser.newPage({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
}, { timeout: 60000 });
after(async () => { await browser?.close(); stop?.(); rmSync(dir, { recursive: true, force: true }); });

test('画面: 初期設定から、仕訳の登録・訂正・取消まで', async () => {
  await page.goto(URL_);
  await title('初期設定');
  await page.getByLabel('事業者名(屋号・氏名)').fill('<b>見本</b>商店');
  await button('帳簿を作成').click();
  await title('年度・繰越・事業者名');

  await open('#/journal', '仕訳入力・仕訳帳');
  assert.equal(await slip().locator('.ymd').inputValue(), shown);
  // 消費税の行を追加するボタンは、追加できるときだけ出る
  const taxrow = page.locator('.taxrow');
  await fillEntry('普通預金', '売掛金', '110000', '1月分');
  assert.equal(await taxrow.isVisible(), false);
  await fillEntry('売掛金', '売上', '110000', '1月分');
  assert.equal(await taxrow.isVisible(), true);
  await page.locator('[data-side=C]').getByLabel('税区分').selectOption('none');
  assert.equal(await taxrow.isVisible(), false);
  await page.locator('[data-side=C]').getByLabel('税区分').selectOption('s10');
  assert.equal(await page.locator('[data-side=C] .amt').inputValue(), '110,000'); // 反対側の金額も合わせる
  assert.equal(await page.locator('#diff').innerText(), '貸借が一致しています。');
  await button('税込で入力した').click();
  assert.deepEqual(await page.locator('[data-side=C] .amt').evaluateAll((xs) => xs.map((x) => x.value)), ['100,000', '10,000']);
  assert.equal(await taxrow.isVisible(), false);
  await button('登録').click();
  // 同じ画面のまま、登録した仕訳が下の仕訳帳に出て、入力欄は空に戻る
  await page.locator('#book tbody.added', { hasText: '1月分' }).waitFor();
  assert.equal(await slip().getByLabel('摘要').inputValue(), '');
  await page.locator('#book').getByRole('link', { name: `${year}-0001` }).click();
  await title(`仕訳 ${year}-0001`);

  // 訂正には理由が要る。履歴に訂正前の内容が残る
  await main().getByRole('link', { name: '訂正', exact: true }).click();
  await title(`仕訳の訂正 ${year}-0001`);
  await page.getByLabel('摘要').fill('<img src=x> 訂正後');
  await button('訂正を登録').click();
  assert.equal(await page.getByLabel('訂正の理由(必須)').evaluate((x) => x.validity.valueMissing), true);
  await page.getByLabel('訂正の理由(必須)').fill('摘要の誤り');
  await button('訂正を登録').click();
  await title(`仕訳 ${year}-0001`);
  assert.match(await main().innerText(), /第2版 訂正[\s\S]*<img src=x> 訂正後[\s\S]*第1版 登録[\s\S]*1月分/); // 入力した記号はそのまま文字で出る

  // 複写して登録し、取り消す
  await button('複写して入力').click();
  await title('仕訳入力・仕訳帳');
  await slip().getByLabel('摘要').fill('複写');
  await button('登録').click();
  await page.locator('#book').getByRole('link', { name: `${year}-0002` }).click();
  await title(`仕訳 ${year}-0002`);
  await button('取消(削除)').click();
  await dialog().getByLabel('理由(必須)').fill('重複');
  await button('取消する', dialog()).click();
  await toast('取消しました');
  await main().getByText(/に取消されました。理由: 重複/).waitFor();

  // 貸借が一致しなければ登録しない
  await open('#/journal', '仕訳入力・仕訳帳');
  await fillEntry('現金', '売上', '500', '不一致');
  await page.locator('[data-add=C]').click();
  await page.locator('[data-side=C] .line').last().getByLabel('勘定科目').selectOption({ label: '売上' });
  await page.locator('[data-side=C] .amt').last().fill('400');
  assert.equal(await page.locator('#diff').innerText(), '貸借の差額: 400円(借方が不足)');
  await button('登録').click();
  assert.match(await dialog().innerText(), /借方合計と貸方合計が一致していません/);
  await button('OK', dialog()).click();
});

test('画面: 検索、元帳、CSVの出力、仕訳の一括入力', async () => {
  await open('#/journal', '仕訳入力・仕訳帳');
  assert.match(await main().innerText(), /1件 \/ 合計 110,000円/);
  // 検索しても、入力中の仕訳は消えない
  await slip().getByLabel('摘要').fill('入力の途中');
  await page.getByText('仕訳帳の検索').click();
  await page.getByLabel('取消済みも表示').check();
  await page.getByLabel('金額(以上)').fill('100,000');
  await button('検索').click();
  await main().getByText('2件 / 合計 110,000円(取消分を除く)').waitFor();
  assert.equal(await slip().getByLabel('摘要').inputValue(), '入力の途中');
  assert.match(page.url(), /deleted=1/);
  const numbers = () => page.locator('#book tbody a[href^="#/entry/"]').allInnerTexts();
  assert.deepEqual(await numbers(), [`${year}-0002`, `${year}-0001`]); // 新しい順
  // 印刷するときだけ古い順になり、終わると戻る
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  assert.deepEqual(await numbers(), [`${year}-0001`, `${year}-0002`]);
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  assert.deepEqual(await numbers(), [`${year}-0002`, `${year}-0001`]);
  const csv = await savedFile(() => button('CSV出力(古い順)').click());
  assert.equal(csv.name, `仕訳帳_${year}.csv`);
  assert.equal(csv.text.trim().split('\r\n').length, 5); // 見出しと、2行の仕訳が2件
  assert.ok(csv.text.indexOf(`${year}-0001`) < csv.text.indexOf(`${year}-0002`)); // CSVは古い順
  await button('条件を消す').click();
  await main().getByText('1件 / 合計 110,000円').waitFor();
  assert.equal(await slip().getByLabel('摘要').inputValue(), '入力の途中');
  await page.goto(`${URL_}/#/journal?late=1&all=1`); // 条件つきで開くと、入力欄は閉じている
  await page.reload();
  await page.locator('#book').waitFor();
  assert.equal(await slip().isVisible(), false);

  await open(`#/ledger/401/${year}`, '総勘定元帳');
  assert.match(await main().innerText(), /売掛金[\s\S]*訂正後[\s\S]*100,000/);
  await page.locator('#acc').selectOption('all');
  await button('CSV出力(全科目)').waitFor();

  await open('#/import', '仕訳の一括入力');
  const sample = await savedFile(() => button('見本をダウンロード').click());
  await page.locator('#file').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\r\n1,2\r\n') });
  await main().getByText('見出しの列がありません').waitFor();
  await page.locator('#file').setInputFiles({ name: csv.name, mimeType: 'text/csv', buffer: Buffer.from(csv.text) });
  await main().getByText('「CSV出力」で保存したファイルです').waitFor();
  await page.locator('#file').setInputFiles({ name: 'other.csv', mimeType: 'text/csv', buffer: Buffer.from(sample.text.replaceAll(`${year}/`, `${year - 1}/`)) });
  await main().getByText(`2行目: 取引日が${year}年度ではありません`).waitFor();
  assert.equal(await page.locator('#go').count(), 0);
  await page.locator('#file').setInputFiles({ name: 'ok.csv', mimeType: 'text/csv', buffer: Buffer.from(sample.text) });
  await button('1件を登録').click();
  await button('登録する', dialog()).click();
  await title('仕訳入力・仕訳帳');
  assert.match(await main().innerText(), /2件 \/ 合計 220,000円/);
});

test('画面: 決算整理、資産、科目、年度の追加', async () => {
  await open('#/tax', '消費税');
  await button('決算整理仕訳を作る').click();
  await title('仕訳入力・仕訳帳');
  assert.match(await page.locator('#diff').innerText(), /一致しています/);
  await button('登録').click();
  await button('このまま登録', dialog()).or(page.locator('#book tbody.added')).first().waitFor(); // 12月31日以外は、未来の日付の確認が出る
  if (await dialog().isVisible()) await button('このまま登録', dialog()).click();
  await page.locator('#book tbody.added', { hasText: `${year}-0004` }).waitFor();

  await open('#/assets/new', '減価償却資産の登録');
  await page.getByLabel('名称').fill('パソコン');
  await page.locator('.ymd').fill(`${year}/1/1`);
  await page.getByLabel('取得価額').fill('400000');
  await page.getByLabel('耐用年数').fill('4');
  await page.getByLabel('本年分の償却費').fill('100000');
  await page.getByLabel('事業専用割合').fill('100');
  await page.getByLabel('必要経費算入額').fill('100000');
  await button('登録').click();
  await title('減価償却資産');
  await main().getByRole('link', { name: 'パソコン' }).waitFor();
  await open('#/kessan', '決算書');
  assert.match(await main().innerText(), /減価償却費の仕訳\(0円\)が一致していません[\s\S]*パソコン/);
  await main().locator('.note').getByRole('link', { name: '減価償却資産', exact: true }).click(); // 警告から、対応する画面へ移れる
  await title('減価償却資産');

  await open('#/accounts/new', '科目を追加');
  await page.getByLabel('科目名').fill('研修費');
  await button('登録').click();
  await title('勘定科目');
  await main().getByRole('link', { name: '研修費' }).waitFor();

  await open('#/years', '年度・繰越・事業者名');
  await button(`${year + 1}年度を追加して残高を繰越`).click();
  await toast(`${year + 1}年度を追加しました`);
  const added = main().locator('section.panel', { has: page.getByRole('heading', { name: `${year + 1}年` }) });
  await added.waitFor();
  assert.doesNotMatch(await added.innerText(), /開始残高/); // 問題がなければ何も出さない
  assert.deepEqual(await main().locator('h2').allInnerTexts(), ['次の年度', `${year + 1}年`, `${year}年`, '事業者名']); // 新しい年度が上
  assert.equal(await page.locator('#year').inputValue(), String(year + 1));
  await page.locator('#year').selectOption(String(year));
});

test('画面: 入力の途中で、ほかの画面へ移っても年度を切り替えても消えない', async () => {
  const text = () => slip().getByLabel('摘要').inputValue();
  await open('#/journal', '仕訳入力・仕訳帳');
  assert.equal(await button('入力を消す').count(), 0);
  await fillEntry('現金', '売上', '1200', '途中');
  await button('税込で入力した').click();
  await page.locator('#year').selectOption(String(year + 1)); // 別の年度には出さない
  assert.equal(await text(), '');
  await slip().getByLabel('摘要').fill('翌年度');
  await page.locator('#year').selectOption(String(year));
  assert.equal(await text(), '途中');
  // 複写した仕訳を登録すると、途中だった入力に戻る
  await open(`#/entry/${year}-0001`, `仕訳 ${year}-0001`);
  await button('複写して入力').click();
  await title('仕訳入力・仕訳帳');
  assert.match(await text(), /訂正後/);
  assert.equal(await button('入力を消す').count(), 0);
  await button('登録').click();
  await button('このまま登録', dialog()).click(); // 同じ内容の仕訳がある
  await page.locator('#book tbody.added').waitFor();
  assert.equal(await text(), '途中');
  assert.deepEqual(await page.locator('#slip .amt').evaluateAll((xs) => xs.map((x) => x.value)), ['1,200', '1,091', '109']);
  await button('入力を消す').click();
  assert.equal(await text(), '');
  assert.equal(await button('入力を消す').count(), 0);

  // 訂正も、理由を含めて残る。「やめる」で消える
  const edit = () => open(`#/edit/${year}-0001`, `仕訳の訂正 ${year}-0001`), reason = page.getByLabel('訂正の理由(必須)');
  await edit();
  await reason.fill('途中の理由');
  await open('#/accounts', '勘定科目');
  await edit();
  assert.equal(await reason.inputValue(), '途中の理由');
  await main().getByRole('link', { name: 'やめる' }).click();
  await title(`仕訳 ${year}-0001`);
  await edit();
  assert.equal(await reason.inputValue(), '');
});

test('画面: 「戻る」で一覧の元の位置に戻り、新しく開いた画面は先頭から出る', async () => {
  const at = (y) => page.waitForFunction((v) => scrollY === v, y);
  await open('#/accounts', '勘定科目');
  await page.evaluate(() => scrollTo(0, 600));
  await page.waitForFunction(() => history.state?.y === 600);
  await main().locator('a[href="#/accounts/501"]').click();
  await main().getByRole('heading', { level: 1, name: /^科目の変更/ }).waitFor();
  await at(0);
  await page.goBack();
  await title('勘定科目');
  await at(600);
  await page.reload();
  await title('勘定科目');
  await at(600);
  await page.locator('#nav').getByRole('link', { name: '操作ログ' }).click();
  await title('操作ログ');
  await at(0);
});

test('画面: 書類と、データ書き出し・確認', async () => {
  await open('#/docs/edit', '書類の記入内容');
  await page.getByLabel('責任者').fill('見本 花子');
  await button('保存').click();
  await title('システム関係書類');
  assert.doesNotMatch(await main().innerText(), /未入力の項目: .*責任者/);
  await button('まとめてダウンロード').click();
  const doc = await savedFile(() => button('このままダウンロード', dialog()).click());
  assert.match(doc.text, /見本 花子/);
  assert.match(doc.text, /&#60;b&#62;見本/); // 事業者名に含まれる記号

  await open('#/data', 'データ書き出し・確認');
  await main().getByText('異常はありません').waitFor();
  const file = await savedFile(() => button('全データを書き出す').click());
  await page.locator('#check').setInputFiles(file.path);
  await main().getByText('すべて今の帳簿と一致しました').waitFor();
});

test('画面: メニューのすべての項目を開ける', async () => {
  const links = await page.locator('#nav a').evaluateAll((xs) => xs.map((x) => x.getAttribute('href')));
  assert.equal(links.length, 18);
  // 会計年度の選択で変わる項目と、変わらない項目を分けて出す
  const group = (section) => section.getByRole('link').allInnerTexts();
  assert.deepEqual(await group(page.locator('#nav .by-year')), ['ホーム', '仕訳入力・仕訳帳', '仕訳の一括入力', '総勘定元帳', '訂正・取消の履歴', '残高試算表', '決算書', '消費税']);
  assert.deepEqual(await group(page.locator('#nav').getByRole('region', { name: '全年度共通の項目', exact: true })), ['減価償却資産', '勘定科目', '年度・繰越・事業者名', 'システム関係書類', '操作説明書', 'データ書き出し・確認', '操作ログ']);
  // ホームのほかは、どの項目も小見出しの下にある
  assert.deepEqual(await page.locator('#nav h2 + a').allInnerTexts(), []);
  // 年度で切り替わる項目は、濃い面にまとめてあるので見出しを出さない
  assert.deepEqual(await page.locator('#nav h2').allInnerTexts(), ['全年度共通の項目']);
  assert.equal(await page.locator('#nav .group', { hasText: '帳簿' }).locator('xpath=following-sibling::*[1]').innerText(), '仕訳入力・仕訳帳'); // 「帳簿」の先頭
  for (const href of [...links, '#/new', '#/history', '#/log?all=1', '#/accounts/101']) {
    await page.goto(`${URL_}/${href}`);
    await page.reload();
    await main().locator('h1').waitFor();
    assert.notEqual(await main().locator('h1').innerText(), '見つかりません', href);
    assert.doesNotMatch(await main().innerText(), /undefined|NaN|\[object/, href);
  }
  await open('#/nothing', '見つかりません');
  // 事業者名と年度は、書面にする画面だけに1か所、画面と印刷で同じように出す
  for (const [href, count] of [['#/', 0], ['#/import', 0], ['#/journal', 1], ['#/ledger/all', 1], ['#/history', 1], ['#/trial', 1], ['#/kessan', 1], ['#/tax', 1]]) {
    await page.goto(`${URL_}/${href}`);
    await page.reload();
    await main().locator('h1').waitFor();
    for (const media of ['screen', 'print']) {
      await page.emulateMedia({ media });
      assert.equal(await main().getByText(/商店 \/ \d{4}年分$/).filter({ visible: true }).count(), count, `${href} ${media}`);
    }
    await page.emulateMedia({ media: null });
  }
});

test('画面: 管理者の操作と、ほかの利用者への非表示', async () => {
  await open('#/users', '利用者の管理');
  await page.getByLabel('メールアドレス').fill('a@example.com');
  await button('追加').click();
  await main().getByRole('cell', { name: 'a@example.com' }).waitFor();
  await button('停止').click();
  await button('停止する', dialog()).click();
  await main().getByText('停止中').waitFor();
  await open('#/backup', 'バックアップ');
  await button('今すぐバックアップ').click();
  await toast('バックアップしました');
  assert.equal(await main().locator('.state').innerText(), '正常');

  // 管理者でなければ、メニューにも画面にも出さない
  await page.route('**/api/log', async (r) => { const res = await r.fetch(), d = await res.json(); d.user.admin = false; await r.fulfill({ response: res, json: d }); });
  await page.reload();
  await title('見つかりません');
  assert.equal(await page.locator('#nav a', { hasText: '利用者の管理' }).count(), 0);
});

test('画面: 操作中に例外やコンソールのエラーが出ていない', () => assert.deepEqual(problems, []));
