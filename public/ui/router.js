// メニューと画面の切り替え
import { $, html, main, Safe } from './dom.js';
import { ME, needsAdmin, S, setYear } from './store.js';

/** 画面の名前(URLの # の後)と、表示する関数。pages/ の各ファイルが登録する */
export const pages = {};
// 会計年度の選択で内容が変わる項目。ホームは帳簿にも決算にも入らないので、見出しの上(会計年度のすぐ下)に置く
const HOME = [['', 'ホーム']];
const YEAR_NAV = [
  '帳簿', ['journal', '仕訳入力・仕訳帳'], ['import', '仕訳の一括入力'], ['ledger', '総勘定元帳'], ['history', '訂正・取消の履歴'],
  '決算', ['trial', '残高試算表'], ['kessan', '決算書'], ['tax', '消費税'],
];
// どの会計年度を選んでいても同じ内容の項目
const COMMON_NAV = [
  '資産・設定', ['assets', '減価償却資産'], ['accounts', '勘定科目'], ['years', '年度・繰越・事業者名'],
  '書類・データ', ['docs', 'システム関係書類'], ['docs/operation-manual', '操作説明書'], ['data', 'データ書き出し・確認'], ['log', '操作ログ'],
];
// 管理者用の項目は、管理者にだけ、利用者用の項目の下に出す
const ADMIN_NAV = ['管理者メニュー', ['users', '利用者の管理'], ['backup', 'バックアップ'], ['docs/backup-restore?admin', '復元手順']];
export function notFound() { main.innerHTML = '<h1>見つかりません</h1><p><a href="#/">ホームへ戻る</a></p>'; }

// 狭い画面ではメニューを折りたたむ
function menu(open) { $('#top').classList.toggle('open', open); $('#menu').setAttribute('aria-expanded', open); }
$('#menu').addEventListener('click', () => menu(!$('#top').classList.contains('open')));
// ログイン中のアカウントは、アイコンを押したときだけ開く。外側を押すかEscで閉じる
function account(open) { $('#account').setAttribute('aria-expanded', open); }
document.addEventListener('click', (e) => { if (!e.target.closest('.who')) account(!!e.target.closest('#account') && $('#account').getAttribute('aria-expanded') !== 'true'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#account').getAttribute('aria-expanded') === 'true') { account(false); $('#account').focus(); } });

export function route() {
  const [path, query] = location.hash.replace(/^#\/?/, '').split('?'), [name, ...rest] = path.split('/');
  const ready = S.years.size > 0;
  // 書類は利用者用の画面。管理者メニューから開いたときだけ ?admin を付けて区別する
  const current = query === 'admin' ? `${path}?admin` : path === 'docs/operation-manual' ? path : { new: 'journal', entry: 'journal', edit: 'journal' }[name] ?? name;
  const admin = ME.admin && ADMIN_NAV.some((n) => n[0] === current);
  // 管理者が対応する異常は、ほかの画面には内容を出さず、印だけを付ける
  const attention = ready && needsAdmin();
  $('#top').hidden = !ready && !admin;
  $('#top').classList.toggle('setup', !ready);
  menu(false);
  account(false);
  $('#who').textContent = ME.email;
  $('#alert').hidden = !attention;
  $('#menu').innerHTML = html`メニュー${attention && html`<span class="badge" aria-label="管理者の確認が必要">!</span>`}`.s;
  // ほかの項目の位置が変わらないよう、管理者用は一番下に足す
  const items = (nav) => nav.map((n) => (Array.isArray(n)
    ? html`<a href="#/${n[0]}" ${new Safe(n[0] === current ? 'aria-current="page"' : '')}>${n[1]}${n[0] === 'backup' && attention && html`<span class="badge">要確認</span>`}</a>`
    : html`<span class="group">${n}</span>`));
  $('#nav').innerHTML = html`${ready && html`<section class="by-year" aria-labelledby="nav-year">${items(HOME)}<h2 id="nav-year">年度で切り替わる項目</h2>${items(YEAR_NAV)}</section>
    <section aria-labelledby="nav-common"><h2 id="nav-common">全年度共通の項目</h2>${items(COMMON_NAV)}</section>`}${!ready && html`<section>${items([['', '初期設定']])}</section>`}${ME.admin && html`<section>${items(ADMIN_NAV)}</section>`}`.s;
  const denied = !ME.admin && ['users', 'backup'].includes(name); // サーバーでも拒否する
  const found = Object.hasOwn(pages, name) && name !== 'setup' && !denied;
  const show = !ready && !admin ? pages.setup : found ? pages[name] : notFound;
  return show(rest.map(decodeURIComponent).join('/') || undefined, new URLSearchParams(query));
}
// 長い一覧から仕訳などを開いて「戻る」を押したとき、元の位置に戻す。位置は履歴の項目ごとに残し、新しく開いた画面は先頭から出す
let saving;
history.scrollRestoration = 'manual';
addEventListener('scroll', () => { clearTimeout(saving); saving = setTimeout(() => history.replaceState({ y: scrollY }, ''), 100); }, { passive: true });
addEventListener('popstate', () => clearTimeout(saving)); // 移った先の項目に、前の画面の位置を書かない
export function start() {
  const y = history.state?.y ?? 0, at = location.hash, loading = route();
  scrollTo(0, y);
  if (y) loading?.then(() => { if (location.hash === at) scrollTo(0, y); }); // 書類は、読み込んでから高さが決まる
}
window.addEventListener('hashchange', () => { start(); main.focus({ preventScroll: true }); });
$('#year').addEventListener('change', (ev) => {
  setYear(Number(ev.target.value));
  // 元帳のURLに含まれる年度より選択を優先する
  if (location.hash.startsWith('#/ledger/')) location.hash = location.hash.split('/').slice(0, 3).join('/');
  route();
});
