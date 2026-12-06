import { auth, authPersistence, db } from '../js/firebase.js';
import { onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, addDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

const page = document.body.dataset.managementPage || location.pathname.split('/')[2];
const guard = document.getElementById('management-guard');
const app = document.getElementById('management-app');
const $ = selector => document.querySelector(selector);
const ROLE_LABELS = { student: '一般生徒', officer: '生徒会役員', teacher: '教職員', admin: '管理者' };

function showMessage(text, tone = 'warning') {
  guard.hidden = false;
  guard.className = `inline-notice ${tone === 'success' ? 'is-success' : 'is-warning'}`;
  guard.textContent = text;
}

function escapeHTML(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

async function writeAudit(action, targetType, targetId = '-') {
  if (!auth.currentUser) return;
  try {
    await addDoc(collection(db, 'auditLogs'), {
      actorUid: auth.currentUser.uid,
      actorEmail: auth.currentUser.email || '',
      action,
      targetType,
      targetId: String(targetId || '-'),
      details: '',
      timestamp: serverTimestamp()
    });
  } catch (error) {
    console.warn('監査ログの記録に失敗しました。', error);
  }
}

function minutesFromTime(value, fallback) {
  const [hour, minute] = String(value || fallback).split(':').map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    const [fallbackHour, fallbackMinute] = fallback.split(':').map(Number);
    return fallbackHour * 60 + fallbackMinute;
  }
  return hour * 60 + minute;
}

async function requireProfile(user) {
  const snap = await getDoc(doc(db, 'users', user.uid));
  if (!snap.exists() || snap.data().active !== true) {
    await signOut(auth);
    location.replace('../../login.html');
    return null;
  }
  const profile = snap.data();
  if (!['admin', 'teacher', 'officer'].includes(profile.role)) {
    location.replace('../../index.html');
    return null;
  }
  if (['access', 'features', 'roles'].includes(page) && !['admin', 'teacher'].includes(profile.role)) {
    showMessage('このページは教職員・管理者のみ利用できます。');
    return null;
  }
  if (page === 'roles' && profile.role !== 'admin') {
    showMessage('ロール管理は管理者のみ利用できます。');
    return null;
  }
  if (page === 'tests') {
    const siteSnap = await getDoc(doc(db, 'systemSettings', 'siteControl'));
    const enabled = siteSnap.exists() ? (siteSnap.data().features?.tests ?? true) : true;
    if (!enabled) {
      showMessage('検証・テスト機能は現在非公開です。');
      return null;
    }
  }
  return profile;
}

async function setupAccess(profile) {
  const form = $('#access-form');
  const snap = await getDoc(doc(db, 'systemSettings', 'accessControl'));
  const data = snap.exists() ? snap.data() : {};
  const defaults = {
    enabled: true, weekdaysOnly: true, morningStart: '08:15',
    lunchStart: '13:15', lunchEnd: '13:55', afterSchoolStart: '16:00',
    emergencyOverride: false, overrideReason: ''
  };
  for (const [key, fallback] of Object.entries(defaults)) {
    const field = form.elements.namedItem(key);
    if (field.type === 'checkbox') field.checked = data[key] ?? fallback;
    else field.value = data[key] ?? fallback;
  }
  if (profile.role === 'officer') {
    [...form.elements].forEach(field => { field.disabled = true; });
    return;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const next = Object.fromEntries(new FormData(form).entries());
    for (const key of ['enabled', 'weekdaysOnly', 'emergencyOverride']) next[key] = form.elements.namedItem(key).checked;
    next.morningStartMinutes = minutesFromTime(next.morningStart, '08:15');
    next.lunchStartMinutes = minutesFromTime(next.lunchStart, '13:15');
    next.lunchEndMinutes = minutesFromTime(next.lunchEnd, '13:55');
    next.afterSchoolStartMinutes = minutesFromTime(next.afterSchoolStart, '16:00');
    try {
      await setDoc(doc(db, 'systemSettings', 'accessControl'), {
        ...next, updatedAt: serverTimestamp(), updatedBy: auth.currentUser.uid
      }, { merge: true });
      await writeAudit('アクセス制限設定を更新', 'systemSettings', 'accessControl');
      showMessage('アクセス制限を保存しました。', 'success');
    } catch (error) {
      showMessage(`保存できませんでした（${error.code || error.message}）。`);
    }
  });
}

async function setupFeatures(profile) {
  const form = $('#features-form');
  const snap = await getDoc(doc(db, 'systemSettings', 'siteControl'));
  const features = snap.exists() ? (snap.data().features || {}) : {};
  for (const key of ['petitions', 'feedback', 'tests']) {
    form.elements.namedItem(key).checked = features[key] ?? (key === 'tests');
  }
  if (profile.role === 'officer') {
    [...form.elements].forEach(field => { field.disabled = true; });
    return;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const next = {};
    for (const key of ['petitions', 'feedback', 'tests']) next[key] = form.elements.namedItem(key).checked;
    try {
      await setDoc(doc(db, 'systemSettings', 'siteControl'), {
        features: next, updatedAt: serverTimestamp(), updatedBy: auth.currentUser.uid
      }, { merge: true });
      await writeAudit('機能公開設定を更新', 'systemSettings', 'siteControl');
      showMessage('機能公開設定を保存しました。', 'success');
    } catch (error) {
      showMessage(`保存できませんでした（${error.code || error.message}）。`);
    }
  });
}

async function setupRoles(profile) {
  const tbody = $('#roles-table');
  try {
    const snap = await getDocs(collection(db, 'users'));
    const users = snap.docs.map(item => ({ id: item.id, ...item.data() }));
    if (!users.length) {
      tbody.innerHTML = '<tr><td colspan="5">登録ユーザーはありません。</td></tr>';
      return;
    }
    tbody.innerHTML = users.map(user => {
      const self = user.id === auth.currentUser.uid;
      const canEditTarget = !self && (profile.role === 'admin' || ['student', 'officer'].includes(user.role));
      const allowedRoles = profile.role === 'admin' ? Object.entries(ROLE_LABELS) : Object.entries(ROLE_LABELS).filter(([role]) => ['student', 'officer'].includes(role));
      const roleControl = canEditTarget
        ? `<select class="btn-xs" data-role="${escapeHTML(user.id)}">${allowedRoles.map(([role, label]) => `<option value="${role}" ${user.role === role ? 'selected' : ''}>${label}</option>`).join('')}</select>`
        : `<span>${escapeHTML(ROLE_LABELS[user.role] || user.role || '未設定')}</span>`;
      const canChangeActive = canEditTarget;
      const activeControl = canChangeActive
        ? `<button class="btn-xs" data-active="${escapeHTML(user.id)}">${user.active ? '停止' : '有効化'}</button>`
        : '<small>変更不可</small>';
      return `<tr><td>${escapeHTML(user.displayName || '名前未設定')}</td><td>${escapeHTML(user.email || '—')}</td><td>${roleControl}</td><td>${user.active ? '有効' : '停止'}</td><td>${activeControl}</td></tr>`;
    }).join('');

    tbody.querySelectorAll('[data-role]').forEach(select => select.addEventListener('change', async () => {
      try {
        await updateDoc(doc(db, 'users', select.dataset.role), { role: select.value, updatedAt: serverTimestamp() });
        await writeAudit(`ユーザー権限を${ROLE_LABELS[select.value]}に変更`, 'users', select.dataset.role);
        showMessage('ロールを更新しました。', 'success');
        await setupRoles(profile);
      } catch (error) {
        showMessage(`ロールを更新できませんでした（${error.code || error.message}）。`);
      }
    }));
    tbody.querySelectorAll('[data-active]').forEach(button => button.addEventListener('click', async () => {
      const target = users.find(user => user.id === button.dataset.active);
      if (!target) return;
      try {
        await updateDoc(doc(db, 'users', target.id), { active: !target.active, updatedAt: serverTimestamp() });
        await writeAudit(`アカウントを${target.active ? '停止' : '有効化'}`, 'users', target.id);
        await setupRoles(profile);
      } catch (error) {
        showMessage(`アカウント状態を変更できませんでした（${error.code || error.message}）。`);
      }
    }));
  } catch (error) {
    tbody.innerHTML = `<tr><td colspan="5">取得に失敗しました：${escapeHTML(error.code || error.message)}</td></tr>`;
  }
}

function setupTests(profile) {
  $('#run-tests').addEventListener('click', async () => {
    const output = $('#test-results');
    output.innerHTML = '';
    const tests = [
      ['Firebase Auth', () => Boolean(auth.currentUser)],
      ['Firestore接続', async () => { await getDoc(doc(db, 'systemSettings', 'accessControl')); return true; }],
      ['プロフィール', async () => { const snap = await getDoc(doc(db, 'users', auth.currentUser.uid)); return snap.exists() && snap.data().active === true; }],
      ['管理ページ権限', () => ['admin', 'teacher', 'officer'].includes(profile.role)]
    ];
    for (const [label, check] of tests) {
      let passed = false;
      let detail = '';
      try {
        passed = await check();
        detail = passed ? '確認できました' : '条件を満たしていません';
      } catch (error) {
        detail = error.code || error.message;
      }
      const row = document.createElement('div');
      row.className = `test-result ${passed ? 'pass' : 'fail'}`;
      row.textContent = `${passed ? '✓' : '!'} ${label} — ${detail}`;
      output.append(row);
    }
  });
}

await authPersistence;
onAuthStateChanged(auth, async user => {
  if (!user) {
    location.replace('../../login.html?return=admin');
    return;
  }
  try {
    const profile = await requireProfile(user);
    if (!profile) return;
    guard.hidden = true;
    app.hidden = false;
    $('#management-user').textContent = `${profile.displayName || user.email} · ${ROLE_LABELS[profile.role] || profile.role}`;
    if (page === 'access') await setupAccess(profile);
    if (page === 'features') await setupFeatures(profile);
    if (page === 'roles') await setupRoles(profile);
    if (page === 'tests') setupTests(profile);
  } catch (error) {
    console.error(error);
    showMessage(`認証・権限確認に失敗しました（${error.code || error.message}）。`);
  }
});

document.getElementById('management-logout')?.addEventListener('click', async () => {
  await signOut(auth);
  location.replace('../../login.html');
});
