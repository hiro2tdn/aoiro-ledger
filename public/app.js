// 画面の入口。各ファイルは読み込まれたときに、自分の画面を router.js の pages に登録する
import { html, main } from './ui/dom.js';
import { load } from './ui/store.js';
import { route } from './ui/router.js';
import './pages/entry.js';
import './pages/books.js';
import './pages/closing.js';
import './pages/settings.js';
import './pages/data.js';
import './pages/docs.js';
import './pages/admin.js';

load().then(route, (e) => { main.innerHTML = html`<h1>帳簿を開けません</h1><div class="note bad pre">${e.message}</div>`.s; });
