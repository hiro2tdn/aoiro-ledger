import { ACCOUNTS } from '../public/shared/master.js';

/** 初期設定と同じ操作 */
export const setupOps = (y, scheme = '3wari') => [
  { kind: 'settings', op: 'create', data: { businessName: 'テスト商店' } }, { kind: 'year', op: 'create', key: String(y), data: { scheme } },
  ...ACCOUNTS.map((a) => ({ kind: 'account', op: 'create', key: a.code, data: a })),
];
