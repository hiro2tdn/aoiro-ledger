// 初期科目・税区分・決算書の行定義
const A = (code, name, category, kessan, extra = {}) =>
  ({ code: String(code), name, category, kessan, role: null, defaultTax: 'none', active: true, ...extra });

export const CATEGORIES = { asset: '資産', liability: '負債', equity: '純資産', revenue: '収益', expense: '費用' };
export const CODE_HEAD = { asset: '1', liability: '2', equity: '3', revenue: '4', expense: '5' };

// 決算書(一般用)の行。番号は令和7年分までの様式に基づく参考値。
export const PL_EXPENSES = [
  ['tax', '⑧ 租税公課'], ['freight', '⑨ 荷造運賃'], ['utility', '⑩ 水道光熱費'], ['travel', '⑪ 旅費交通費'],
  ['comm', '⑫ 通信費'], ['ad', '⑬ 広告宣伝費'], ['entertain', '⑭ 接待交際費'], ['insurance', '⑮ 損害保険料'],
  ['repair', '⑯ 修繕費'], ['supplies', '⑰ 消耗品費'], ['depr', '⑱ 減価償却費'], ['welfare', '⑲ 福利厚生費'],
  ['salary', '⑳ 給料賃金'], ['outsource', '㉑ 外注工賃'], ['interest', '㉒ 利子割引料'], ['rent', '㉓ 地代家賃'],
  ['baddebt', '㉔ 貸倒金'], ['free', '㉕〜㉚ 任意科目'], ['misc', '㉛ 雑費'],
];
export const PL_REVENUES = [['sales', '① 売上(収入)金額'], ['miscinc', '① のうち雑収入']];
export const BS_ASSETS = [
  ['cash', '現金'], ['checking', '当座預金'], ['time', '定期預金'], ['otherdep', 'その他の預金'], ['notes', '受取手形'],
  ['ar', '売掛金'], ['securities', '有価証券'], ['inventory', '棚卸資産'], ['prepaid', '前払金'], ['loan', '貸付金'],
  ['building', '建物'], ['bldgequip', '建物附属設備'], ['machine', '機械装置'], ['vehicle', '車両運搬具'],
  ['tools', '工具 器具 備品'], ['land', '土地'], ['freeasset', '(空欄に科目名を記入)'], ['drawings', '事業主貸'],
];
export const BS_LIABS = [
  ['notespay', '支払手形'], ['ap', '買掛金'], ['borrow', '借入金'], ['accrued', '未払金'], ['advance', '前受金'],
  ['deposit', '預り金'], ['freeliab', '(空欄に科目名を記入)'], ['allowance', '貸倒引当金'], ['contrib', '事業主借'], ['capital', '元入金'],
];
export const KESSAN_BY_CATEGORY = {
  asset: BS_ASSETS, liability: BS_LIABS, equity: [['capital', '元入金']],
  revenue: PL_REVENUES, expense: [['purchase', '③ 仕入金額'], ...PL_EXPENSES],
};

export const ACCOUNTS = [
  A(101, '現金', 'asset', 'cash'), A(102, '当座預金', 'asset', 'checking'), A(103, '定期預金', 'asset', 'time'),
  A(104, '普通預金', 'asset', 'otherdep'), A(111, '売掛金', 'asset', 'ar'), A(121, '前払金', 'asset', 'prepaid'),
  A(131, '建物', 'asset', 'building'), A(132, '建物附属設備', 'asset', 'bldgequip'), A(133, '機械装置', 'asset', 'machine'),
  A(134, '車両運搬具', 'asset', 'vehicle'), A(135, '工具器具備品', 'asset', 'tools'),
  A(151, '仮払消費税', 'asset', 'freeasset', { role: 'input_tax' }),
  A(190, '事業主貸', 'asset', 'drawings', { role: 'drawings' }),
  A(201, '買掛金', 'liability', 'ap'), A(202, '借入金', 'liability', 'borrow'), A(203, '未払金', 'liability', 'accrued'),
  A(204, '前受金', 'liability', 'advance'), A(205, '預り金', 'liability', 'deposit'),
  A(211, '仮受消費税', 'liability', 'freeliab', { role: 'output_tax' }),
  A(212, '未払消費税', 'liability', 'freeliab', { role: 'tax_payable' }),
  A(290, '事業主借', 'liability', 'contrib', { role: 'contrib' }),
  A(301, '元入金', 'equity', 'capital', { role: 'capital' }),
  A(401, '売上', 'revenue', 'sales', { defaultTax: 's10' }),
  A(402, '雑収入', 'revenue', 'miscinc', { role: 'misc_income' }),
  A(501, '仕入', 'expense', 'purchase', { defaultTax: 'p10' }),
  A(511, '租税公課', 'expense', 'tax'), A(512, '荷造運賃', 'expense', 'freight', { defaultTax: 'p10' }),
  A(513, '水道光熱費', 'expense', 'utility', { defaultTax: 'p10' }), A(514, '旅費交通費', 'expense', 'travel', { defaultTax: 'p10' }),
  A(515, '通信費', 'expense', 'comm', { defaultTax: 'p10' }), A(516, '広告宣伝費', 'expense', 'ad', { defaultTax: 'p10' }),
  A(517, '接待交際費', 'expense', 'entertain', { defaultTax: 'p10' }), A(518, '損害保険料', 'expense', 'insurance'),
  A(519, '修繕費', 'expense', 'repair', { defaultTax: 'p10' }), A(520, '消耗品費', 'expense', 'supplies', { defaultTax: 'p10' }),
  A(521, '減価償却費', 'expense', 'depr'), A(522, '福利厚生費', 'expense', 'welfare'),
  A(523, '給料賃金', 'expense', 'salary'), A(524, '外注工賃', 'expense', 'outsource', { defaultTax: 'p10' }),
  A(525, '利子割引料', 'expense', 'interest'), A(526, '地代家賃', 'expense', 'rent'), A(527, '貸倒金', 'expense', 'baddebt'),
  A(531, '新聞図書費', 'expense', 'free', { defaultTax: 'p10' }), A(532, '支払手数料', 'expense', 'free', { defaultTax: 'p10' }),
  A(591, '雑費', 'expense', 'misc', { role: 'misc_expense', defaultTax: 'p10' }),
];

// システム関係書類の〔 〕に差し込む、利用者が知っている項目。保存先などシステムの管理に関する内容は書類に直接書く。
// name は書類の中の〔 〕の名前と同じにする
export const DOC_FIELDS = [
  { key: 'startDate', name: '備付開始日', type: 'date', hint: '優良な電子帳簿として帳簿を付け始めた日。届出書と同じ日' },
  { key: 'useDate', name: '利用開始日', type: 'date', hint: 'このアプリを使い始めた日' },
  { key: 'createdDate', name: '作成日', type: 'date', hint: 'システム概要書を作成した日' },
  { key: 'ruleDate', name: '制定日', type: 'date', hint: '運用規程を定めた日' },
  { key: 'manager', name: '責任者', hint: '氏名' },
];

export const TAX_CODES = {
  none: { name: '対象外' },
  exempt_period: { name: '対象外(免税期間の売上)' },
  s10: { name: '課税売上10%', type: 'sale', pct: 10 },
  s8: { name: '課税売上8%(軽減)', type: 'sale', pct: 8 },
  s_export: { name: '免税売上(輸出等)' },
  s_nontax: { name: '非課税売上' },
  p10: { name: '課税仕入10%', type: 'purchase', pct: 10 },
  p8: { name: '課税仕入8%(軽減)', type: 'purchase', pct: 8 },
};

export const SCHEMES = {
  '2wari': { name: '2割特例', deduct: 80, from: 2023, to: 2026, baseLimit: 10_000_000 },
  '3wari': { name: '3割特例', deduct: 70, from: 2027, to: 2028, baseLimit: 10_000_000 },
  // みなし仕入率は事業の種類で決まる
  kani90: { name: '簡易課税(第1種 卸売業・みなし仕入率90%)', deduct: 90, from: 1989, to: 9999, baseLimit: 50_000_000 },
  kani80: { name: '簡易課税(第2種 小売業など・みなし仕入率80%)', deduct: 80, from: 1989, to: 9999, baseLimit: 50_000_000 },
  kani70: { name: '簡易課税(第3種 製造業・建設業など・みなし仕入率70%)', deduct: 70, from: 1989, to: 9999, baseLimit: 50_000_000 },
  kani60: { name: '簡易課税(第4種 飲食店業など・みなし仕入率60%)', deduct: 60, from: 1989, to: 9999, baseLimit: 50_000_000 },
  kani50: { name: '簡易課税(第5種 サービス業など・みなし仕入率50%)', deduct: 50, from: 1989, to: 9999, baseLimit: 50_000_000 },
  kani40: { name: '簡易課税(第6種 不動産業・みなし仕入率40%)', deduct: 40, from: 1989, to: 9999, baseLimit: 50_000_000 },
  exempt: { name: '免税事業者', deduct: 100, from: 0, to: 9999 },
};
export const defaultScheme = (y) => (y <= 2026 ? '2wari' : 'kani50');
