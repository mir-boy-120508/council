import { store } from '../store.js';
import { db } from '../firebase.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { getCurrentUser, isStaffRole } from '../auth.js';

export const DEFAULT_FEATURES = { petitions: false, feedback: false, tests: true };
export const FEATURE_META = {
  petitions: { label: '提案・署名', paths: ['petitions.html'], nav: true },
  feedback: { label: '意見・質問', paths: ['feedback.html'], nav: true },
  tests: { label: '検証機能', paths: ['admin/tests/index.html'], nav: false }
};
// 公開設定をFirestoreから同期し、従来画面のローカル状態にも反映します。
export async function syncRemoteSiteSettings() {
  try {
    const [featureSnap, accessSnap] = await Promise.all([
      getDoc(doc(db, 'systemSettings', 'siteControl')),
      getDoc(doc(db, 'systemSettings', 'accessControl'))
    ]);
    const state = store.getState();
    if (featureSnap.exists()) state.featureFlags = { ...DEFAULT_FEATURES, ...(featureSnap.data().features || {}) };
    if (accessSnap.exists()) state.accessControl = { ...state.accessControl, ...accessSnap.data() };
    store.saveState(state);
  } catch (error) {
    // Firebase settings unavailable: keep last local cache and don't break public pages.
    console.warn('公開設定の同期に失敗しました。保存済み設定を使用します。', error);
  }
}


export function getSiteSettings() {
  const state = store.getState();
  return {
    features: { ...DEFAULT_FEATURES, ...(state.featureFlags || {}) },
    access: state.accessControl || {},
    roles: state.customRoles || []
  };
}
export function isFeatureEnabled(key) {
  return Boolean(getSiteSettings().features[key]);
}
export function isAdminUser() {
  const user = getCurrentUser();
  return Boolean(user && isStaffRole(user.role));
}
export function saveSiteSettings(mutator, auditLabel = 'サイト設定を更新') {
  const state = store.getState();
  mutator(state);
  state.auditLogs = state.auditLogs || [];
  const user = getCurrentUser();
  state.auditLogs.unshift({ id: `log-${Date.now()}`, actorUid: user?.uid || 'local-admin', action: auditLabel, targetType: 'settings', targetId: '-', createdAt: new Date().toISOString() });
  store.saveState(state);
  return state;
}
export function applyFeatureVisibility() {
  const settings = getSiteSettings();
  document.querySelectorAll('[data-feature]').forEach(el => {
    const key = el.getAttribute('data-feature');
    if (!settings.features[key]) el.hidden = true;
  });
}
export function checkRouteAllowed(pathname = location.pathname) {
  const path = pathname.split('/').filter(Boolean).join('/');
  if (path === 'petitions.html' && !isFeatureEnabled('petitions')) return { allowed: false, reason: '提案・署名機能は現在準備中です。' };
  if (path === 'feedback.html' && !isFeatureEnabled('feedback')) return { allowed: false, reason: '意見・質問機能は現在準備中です。' };
  if (path.startsWith('admin/tests') && !isFeatureEnabled('tests')) return { allowed: false, reason: '検証機能は現在非公開です。' };
  return { allowed: true };
}
