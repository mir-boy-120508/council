
import { db } from '../firebase.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

export const DEFAULT_FEATURES = { news: true, events: true, progress: true, schoolRules: true, petitions: false, feedback: false, tests: true };
export const DEFAULT_ACCESS = {
  enabled: true, weekdaysOnly: true, morningStart: '08:15', lunchStart: '13:15',
  lunchEnd: '13:55', afterSchoolStart: '16:00', emergencyOverride: false, overrideReason: ''
};

let remoteSettings = { features: { ...DEFAULT_FEATURES }, access: { ...DEFAULT_ACCESS }, roles: [] };

export async function syncRemoteSiteSettings() {
  try {
    const [featureSnap, accessSnap] = await Promise.all([
      getDoc(doc(db, 'systemSettings', 'siteControl')),
      getDoc(doc(db, 'systemSettings', 'accessControl'))
    ]);
    const remoteFeatures = featureSnap.exists() ? featureSnap.data().features || {} : {};
    remoteSettings = {
      features: { ...DEFAULT_FEATURES, ...remoteFeatures },
      access: { ...DEFAULT_ACCESS, ...(accessSnap.exists() ? accessSnap.data() : {}) },
      roles: []
    };
    return true;
  } catch (error) {
    // Fail closed for optional submission features; server Functions enforce sensitive writes.
    remoteSettings = { features: { ...DEFAULT_FEATURES }, access: { ...DEFAULT_ACCESS }, roles: [] };
    console.warn('Firebase公開設定を取得できませんでした。初期設定を使用します。', error);
    return false;
  }
}

export function getSiteSettings() {
  return {
    features: { ...remoteSettings.features },
    access: { ...remoteSettings.access },
    roles: [...remoteSettings.roles]
  };
}

export function isFeatureEnabled(key) {
  return remoteSettings.features[key] === true;
}

export function applyFeatureVisibility() {
  document.querySelectorAll('[data-feature]').forEach((element) => {
    const key = element.getAttribute('data-feature');
    element.hidden = !isFeatureEnabled(key);
  });
}

export function checkRouteAllowed(pathname = location.pathname) {
  // 拡張子あり・なしの両方のURLに対応する。
  const path = String(pathname || '')
    .split('?')[0]
    .split('#')[0]
    .split('/')
    .filter(Boolean)
    .join('/');
  const page = path.split('/').pop() || 'index.html';

  if (['petitions', 'petitions.html'].includes(page) && !isFeatureEnabled('petitions')) {
    return { allowed: false, reason: '提案・署名機能は現在非公開です。' };
  }

  if (['feedback', 'feedback.html'].includes(page) && !isFeatureEnabled('feedback')) {
    return { allowed: false, reason: '意見・質問機能は現在非公開です。' };
  }

  if (path.startsWith('admin/tests') && !isFeatureEnabled('tests')) {
    return { allowed: false, reason: '検証機能は現在非公開です。' };
  }

  return { allowed: true };
}
