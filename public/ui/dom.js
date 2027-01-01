// 画面の部品のうち、帳簿の内容を使わないもの: テンプレート、金額と日付の表示、ダイアログ、日付の入力欄
import * as C from '../shared/core.js';

export class Safe { constructor(s) { this.s = s; } }
export const esc = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(esc).join('')
  : v == null || v === false ? '' : String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`));
export const html = (parts, ...vals) => new Safe(parts.reduce((a, p, i) => a + esc(vals[i - 1]) + p));
export const yen = (n) => (n == null ? '' : n.toLocaleString('ja-JP'));
export const nz = (n) => (n ? yen(n) : '');
export const ymd = C.showDate;
export const dt = (at) => ymd(at.slice(0, 16)).replace('T', ' ');
export const parseAmount = (s) => { const t = String(s).normalize('NFKC').replace(/[,\s円¥]/g, ''); return t === '' ? null : /^\d+$/.test(t) ? Number(t) : NaN; };
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const main = $('#main');

let toastTimer;
export function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 4000); }
export function dialog(body, { ok = 'OK', cancel = true, danger = false, reason = false } = {}) {
  const d = $('#dialog');
  d.innerHTML = html`<form method="dialog">${body}
    ${reason && html`<label class="f">理由(必須)<input name="reason" required maxlength="200" autofocus></label>`}
    <div class="row">${cancel && html`<button value="" formnovalidate>やめる</button>`}<button class="${danger ? 'danger' : 'primary'}" value="ok">${ok}</button></div></form>`.s;
  d.returnValue = '';
  d.showModal();
  return new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'ok' ? (reason ? $('[name=reason]', d).value.trim() : true) : null), { once: true }));
}
export const alertBox = (m) => dialog(html`<p class="pre">${m}</p>`, { cancel: false });
export function download(name, content, type = 'text/csv;charset=utf-8') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
/** 送信ボタンの二度押しを防ぎつつ処理する */
export const onSubmit = (form, fn) => form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const b = $$('button', form).filter((x) => !x.disabled);
  b.forEach((x) => { x.disabled = true; });
  try { await fn(Object.fromEntries(new FormData(form))); } finally { b.forEach((x) => { x.disabled = false; }); }
});

export const opts = (pairs, sel) => pairs.map(([v, t]) => html`<option value="${v}" ${new Safe(v === sel ? 'selected' : '')}>${t}</option>`);
export const warnBox = (list, cls = 'warn') => list.length > 0 && html`<div class="note ${cls}"><ul>${list.map((w) => html`<li>${w}</li>`)}</ul></div>`;
/**
 * 日付の入力欄。ブラウザ標準の欄は言語設定によって月/日/年になるため、年/月/日の文字入力とカレンダーを組み合わせる。
 * 送信する値は標準の欄(YYYY-MM-DD)が持ち、文字入力はそこへ写す。
 */
export const dateInput = (name, value, { id, describedby, min, max, required, readonly } = {}) =>
  html`<span class="date"><input type="text" class="ymd" ${id && new Safe(`id="${id}"`)} ${describedby && new Safe(`aria-describedby="${describedby}"`)} inputmode="text" maxlength="20" placeholder="年/月/日" value="${ymd(value)}" ${required && new Safe('required')} ${readonly && new Safe('readonly')}>
  <button type="button" class="cal" aria-label="カレンダーから選ぶ" ${readonly && new Safe('disabled')}></button><input type="date" name="${name}" value="${value}" min="${min}" max="${max}" tabindex="-1" aria-hidden="true"></span>`;
const dateParts = (el) => { const box = el.closest?.('.date'); return box && { text: $('.ymd', box), native: $('[type=date]', box) }; };
document.addEventListener('input', (ev) => {
  const p = dateParts(ev.target);
  if (!p) return;
  if (ev.target === p.native) { p.text.value = ymd(p.native.value); p.text.setCustomValidity(''); return; }
  const v = C.parseDate(p.text.value), { min, max } = p.native, out = v && ((min && v < min) || (max && v > max));
  p.text.setCustomValidity(!p.text.value.trim() || (v && !out) ? '' : v ? `${ymd(min)} から ${ymd(max)} までの日付を入力してください` : '日付は 2027/01/31 の形で入力してください');
  p.native.value = v && !out ? v : '';
}, true);
document.addEventListener('focusout', (ev) => { const p = dateParts(ev.target); if (p && ev.target === p.text && p.native.value) p.text.value = ymd(p.native.value); });
document.addEventListener('click', (ev) => {
  if (!ev.target.matches?.('button.cal')) return;
  const { native } = dateParts(ev.target);
  try { native.showPicker(); } catch { native.focus(); native.click(); }
});
