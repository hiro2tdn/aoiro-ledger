// 管理者用の画面(帳簿の内容は出さない)
import { $, $$, alertBox, dialog, dt, html, main, onSubmit, toast, ymd } from '../ui/dom.js';
import { api, isStale, ledgers, load, mismatch, setLedgers } from '../ui/store.js';
import { pages, route } from '../ui/router.js';

const LIST_ERROR = html`<div class="note bad">利用者の一覧を読み込めませんでした。<code>migrations/</code> の反映を確認し、画面を再読込してください。</div>`;
async function saveUser(body, message) {
  try { setLedgers((await api('/api/ledgers', body)).ledgers); toast(message); route(); } catch (e) { await alertBox(e.message); }
}
pages.users = () => {
  main.innerHTML = html`<h1>利用者の管理</h1><p>登録した人は、それぞれ自分の帳簿だけを使えます。</p>
    ${!ledgers ? LIST_ERROR : html`<div class="scroll"><table><thead><tr><th>メールアドレス</th><th>状態</th><th>登録日</th><th></th></tr></thead><tbody>
      ${ledgers.map((l) => html`<tr><td>${l.email}</td>
      <td>${l.admin ? '管理者' : !l.active ? '停止中' : l.count ? '利用中' : '初期設定前'}</td><td>${l.createdAt ? ymd(l.createdAt.slice(0, 10)) : '—'}</td>
      <td>${!l.admin && html`<div class="row"><button data-mail="${l.id}">アドレスを変更</button><button data-active="${l.id}">${l.active ? '停止' : '再開'}</button></div>`}</td></tr>`)}</tbody></table></div>
    <h2>利用者を追加</h2><form id="add" class="panel"><div class="row"><label class="f grow">メールアドレス<input class="wide" type="email" name="email" required maxlength="254" autocomplete="off"></label><button class="primary">追加</button></div></form>
    <p>追加した人がログインできるように、Cloudflareの管理画面のAccessのポリシーにも同じメールアドレスを追加してください。</p>
    <p class="muted small">停止すると、その人は帳簿を開けなくなります。データは消えません。</p>`}`.s;
  const find = (id) => ledgers.find((l) => l.id === Number(id));
  if (ledgers) onSubmit($('#add'), (d) => saveUser({ email: d.email }, '利用者を追加しました'));
  $$('[data-active]').forEach((b) => b.addEventListener('click', async () => {
    const l = find(b.dataset.active);
    if (l.active && !await dialog(html`<h3>利用を停止しますか</h3><p>${l.email} は帳簿を開けなくなります。後から再開できます。</p>`, { ok: '停止する', danger: true })) return;
    await saveUser({ id: l.id, active: !l.active }, l.active ? '停止しました' : '再開しました');
  }));
  $$('[data-mail]').forEach((b) => b.addEventListener('click', async () => {
    const l = find(b.dataset.mail);
    const ok = await dialog(html`<h3>メールアドレスを変更</h3><p>${l.email} の帳簿を、新しいアドレスの人が使うようになります。同じ人のアドレスが変わったときだけ変更してください。</p>
      <label class="f">新しいメールアドレス<input type="email" name="email" required maxlength="254" autocomplete="off"></label>`, { ok: '変更する' });
    if (ok) await saveUser({ id: l.id, email: $('#dialog [name=email]').value }, 'メールアドレスを変更しました');
  }));
};

pages.backup = () => {
  const list = ledgers?.map((l) => (l.admin && mismatch && !l.backup?.mismatch ? { ...l, backup: { ...l.backup, mismatch } } : l)) ?? [];
  const bad = list.filter((l) => l.backup?.mismatch), stale = list.filter(isStale);
  // 全員分を1つの状態にまとめる。最終確認は、いちばん遅れている帳簿に合わせる
  const used = list.filter((l) => l.admin || l.count), at = (k) => used.map((l) => l.backup?.[k]).filter(Boolean).sort();
  const checked = at('checkedAt').length === used.length && at('checkedAt')[0], saved = at('savedAt').at(-1);
  const [cls, name] = bad.length ? ['bad', '控えと不一致'] : stale.length ? ['bad', '保存できていません'] : checked ? ['ok', '正常'] : ['', '次の自動実行を待っています'];
  main.innerHTML = html`<h1>バックアップ</h1><p>利用者全員のデータを、毎日 3:15 に自動で保存します。</p>${!ledgers && LIST_ERROR}
    ${stale.length > 0 && html`<div class="note bad">3日以上、自動バックアップを確認できていません${stale.length < used.length && `(${stale.map((l) => l.email).join('、')})`}。Cloudflareの管理画面でCronの実行履歴を確認してください。</div>`}
    ${bad.map((l) => html`<div class="note bad"><p>${l.email} の帳簿の操作ログの1〜${l.backup.mismatch.seq}番が、以前の控えと一致しません。データベースが直接書き換えられたか、過去の時点に戻された可能性があります。</p>
      ${l.backup.mismatch.key && html`<p>変わる前のバックアップ: ${l.backup.mismatch.key}</p>`}
      <p>解除する前に、<a href="#/docs/backup-restore?admin">復元手順</a>の「3. 控えと一致しないとき」で原因を調べてください。</p>
      <p><button class="danger" data-reset="${l.id}">警告を解除</button></p></div>`)}
    ${ledgers && html`<dl><dt>状態</dt><dd class="state ${cls}">${name}</dd><dt>最終確認</dt><dd>${checked ? dt(checked) : '—'}</dd><dt>最終保存</dt><dd>${saved ? dt(saved) : '—'}(変更があったときだけ保存)</dd></dl>`}
    <p class="row"><button class="primary" id="run">今すぐバックアップ</button></p>
    <p>保存先は、帳簿と同じCloudflareアカウントです。アカウントが使えなくなる場合に備え、Google Driveにも毎月保存してください(設定方法は<a href="https://github.com/hiro2tdn/aoiro-ledger#google-driveへの自動保存" target="_blank" rel="noopener">README</a>)。</p>`.s;
  $('#run').addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    try {
      for (const l of used) await api('/api/backup', { ledger: l.id });
      await load(); toast('バックアップしました'); route();
    } catch (e) { ev.target.disabled = false; alertBox(e.message); }
  });
  $$('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
    const id = Number(b.dataset.reset);
    const reason = await dialog(html`<h3>${ledgers.find((l) => l.id === id).email} の帳簿の警告を解除しますか</h3>
      <p>今の内容を新しい控えにします。解除の日時と理由は記録に残ります。</p>`, { ok: '解除する', danger: true, reason: true });
    if (!reason) return;
    try { await api('/api/backup', { ledger: id, reason }); await load(); toast('警告を解除しました'); route(); } catch (e) { alertBox(e.message); }
  }));
};
