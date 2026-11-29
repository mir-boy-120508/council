import { store } from './store.js';
import { auth } from './firebase.js';
import { signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';

export const ROLE_LABELS = {
  student: '一般生徒',
  officer: '生徒会役員',
  teacher: '教職員',
  admin: 'システム管理者'
};

export function getCurrentUser() {
  return store.getCurrentUser();
}

export function isStaffRole(role) {
  if (['officer', 'teacher', 'admin'].includes(role)) return true;
  const state = store.getState();
  return Number(state.customRoles?.find(r => r.id === role)?.level || 0) >= 2;
}
export function getRoleLabel(role) {
  return ROLE_LABELS[role] || store.getState().customRoles?.find(r => r.id === role)?.label || role;
}

export async function logoutUser() {
  store.logout();
  try { await signOut(auth); } catch (error) { console.warn('Firebaseログアウトに失敗しました', error); }
}

// ローカル試作：メールアドレスに紐づく登録ユーザーの権限を取得します。
// 利用者がログイン画面でロールを選ぶことはできません。本番認証ではありません。
export function loginLocalAccount({ displayName, email } = {}) {
  const state = store.loadState();
  const normalized = String(email || '').trim().toLowerCase();
  const account = state.users.find(user => String(user.email || '').toLowerCase() === normalized && user.active);
  if (!account) throw new Error('このメールアドレスは試作環境に登録されていません。管理画面でユーザーを登録してください。');
  if (displayName && displayName.trim()) account.displayName = displayName.trim();
  store.saveState(state);
  return store.loginAs(account.uid, false);
}
