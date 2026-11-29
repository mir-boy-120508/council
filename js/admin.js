/**
 * Countil 管理画面
 * 管理画面専用の処理をこのファイルに集約。
 * Firebase Firestore を使用し、localStorage の仮データには依存しません。
 */

import { auth, db } from '../js/firebase.js';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

const ROLE_LABELS = {
  student: '一般生徒',
  officer: '生徒会役員',
  teacher: '教職員',
  admin: '管理者'
};

const COLLECTIONS = {
  news: 'news',
  events: 'events',
  petitions: 'petitions',
  feedback: 'feedback',
  progress: 'progress',
  rules: 'schoolRules',
  users: 'users',
  logs: 'auditLogs',
  settings: 'systemSettings'
};

let currentProfile = null;
let cached = {};
let isInitialized = false;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHTML(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function dateText(value) {
  if (!value) return '—';
  if (value?.toDate) value = value.toDate();

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);

  return date.toLocaleString('ja-JP', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });
}

function dateOnly(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (value?.toDate) value = value.toDate();

  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toISOString().slice(0, 10);
}

function toast(message) {
  if (window.TachibanaUI?.showToast) {
    window.TachibanaUI.showToast(message);
    return;
  }

  let node = $('#admin-toast');

  if (!node) {
    node = document.createElement('div');
    node.id = 'admin-toast';
    node.style.cssText =
      'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:9999;background:#222;color:#fff;padding:12px 18px;border-radius:12px;box-shadow:0 4px 20px #0003;';
    document.body.appendChild(node);
  }

  node.textContent = message;
  node.hidden = false;

  clearTimeout(node._hideTimer);
  node._hideTimer = setTimeout(() => {
    node.hidden = true;
  }, 2600);
}

function setTableMessage(tbody, message, colspan = 5) {
  if (tbody) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${colspan}"
          style="text-align:center;color:var(--text-secondary);padding:24px;">
          ${escapeHTML(message)}
        </td>
      </tr>`;
  }
}

function canTeacher() {
  return ['teacher', 'admin'].includes(currentProfile?.role);
}

function canAdmin() {
  return currentProfile?.role === 'admin';
}

function canManage() {
  return ['officer', 'teacher', 'admin'].includes(currentProfile?.role);
}

async function readCollection(name, sortField = null) {
  const snap = await getDocs(collection(db, name));
  const rows = snap.docs.map(item => ({
    id: item.id,
    ...item.data()
  }));

  if (sortField) {
    rows.sort((a, b) => {
      const av = a[sortField]?.toDate
        ? a[sortField].toDate().getTime()
        : new Date(a[sortField] || 0).getTime();

      const bv = b[sortField]?.toDate
        ? b[sortField].toDate().getTime()
        : new Date(b[sortField] || 0).getTime();

      return bv - av;
    });
  }

  return rows;
}

// ---- 操作履歴 ----
async function audit(action, type, targetId = '') {
  const actor = auth.currentUser;
  if (!actor) return;

  try {
    await addDoc(collection(db, COLLECTIONS.logs), {
      actorUid: actor.uid,
      action,
      targetType: type,
      targetId: String(targetId || ''),
      details: '',
      timestamp: serverTimestamp()
    });
  } catch (error) {
    console.warn('操作履歴の記録に失敗しました', error);
  }
}

// ---- 共通保存 ----
async function saveDocument(collectionName, id, data, actionLabel) {
  const ref = id
    ? doc(db, collectionName, id)
    : doc(collection(db, collectionName));

  const payload = {
    ...data,
    updatedAt: serverTimestamp()
  };

  if (!id) {
    payload.createdAt = serverTimestamp();

    if (auth.currentUser) {
      payload.createdBy = auth.currentUser.uid;
    }
  }

console.log('--- Countil Firestore Debug ---');
console.log('Collection:', collectionName);
console.log('Document ID:', ref.id);
console.log('Auth UID:', auth.currentUser?.uid);
console.log('createdBy:', payload.createdBy);
console.log('Payload:', payload);
console.log('------------------------------');
  
  await setDoc(ref, payload, { merge: true });

  await audit(actionLabel, collectionName, ref.id);

  return ref.id;
}

async function removeDocument(collectionName, id, label) {
  if (!confirm(`「${label}」を削除しますか？\nこの操作は元に戻せません。`)) {
    return false;
  }

  await deleteDoc(doc(db, collectionName, id));
  await audit(`${label}を削除`, collectionName, id);

  toast('削除しました。');
  await refreshAll();

  return true;
}

// ---- ドロワー ----
function bindDrawerButtons() {
  $$('[data-toggle-drawer]').forEach(button => {
    button.addEventListener('click', () => {
      const drawer = document.getElementById(button.dataset.toggleDrawer);
      if (!drawer) return;

      const opening =
        drawer.hidden || getComputedStyle(drawer).display === 'none';

      drawer.hidden = !opening;
      drawer.classList.toggle('open', opening);

      if (opening) {
        drawer.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest'
        });
      }

      button.textContent = opening
        ? '閉じる'
        : (button.dataset.defaultLabel || '新規作成');
    });
  });
}

// ---- タブ ----
function bindTabs() {
  $$('.admin-tab-btn[data-tab]').forEach(button => {
    button.addEventListener('click', () => {
      const tab = button.dataset.tab;

      $$('.admin-tab-btn').forEach(item => {
        item.classList.remove('active');
      });

      $$('.admin-panel').forEach(panel => {
        panel.classList.remove('active');
      });

      button.classList.add('active');

      const panel = document.getElementById(`panel-${tab}`);
      if (panel) panel.classList.add('active');
    });
  });
}

// ---- ダッシュボード件数 ----
function setCount(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function updateCounts() {
  setCount('count-news', cached.news?.length || 0);
  setCount('count-events', cached.events?.length || 0);
  setCount('count-petitions', cached.petitions?.length || 0);

  setCount(
    'count-feedback',
    cached.feedback?.filter(item =>
      ['new', 'unreviewed'].includes(item.status)
    ).length || 0
  );

  setCount('count-progress', cached.progress?.length || 0);

  setCount(
    'count-rules',
    cached.rules?.filter(item =>
      item.status === 'pending_approval'
    ).length || 0
  );

  setCount('count-users', cached.users?.length || 0);
  setCount('count-logs', cached.logs?.length || 0);
}

// ---- フォーム ----
function resetForm(form) {
  form.reset();

  const idField = form.querySelector('[name="id"]');
  if (idField) idField.value = '';
}

function fillForm(form, item) {
  Object.entries(item).forEach(([key, value]) => {
    const field = form.elements.namedItem(key);
    if (!field) return;

    if (field.type === 'checkbox') {
      field.checked = Boolean(value);
    } else {
      field.value = value ?? '';
    }
  });

  const idField = form.querySelector('[name="id"]');
  if (idField) idField.value = item.id || '';
}

function openDrawer(form) {
  const drawer = form.closest('.admin-drawer');

  if (drawer) {
    drawer.hidden = false;
    drawer.classList.add('open');
  }

  form.scrollIntoView({
    behavior: 'smooth',
    block: 'center'
  });
}

// ============================================================
// NEWS
// ============================================================

function renderNews() {
  const tbody = $('#tbody-admin-news');
  if (!tbody) return;

  const items = cached.news || [];

  if (!items.length) {
    return setTableMessage(tbody, '登録されたお知らせはありません。');
  }

  tbody.innerHTML = items.map(item => `
    <tr>
      <td>${escapeHTML(dateOnly(item.publishedAt || item.createdAt))}</td>
      <td>${escapeHTML(item.category || 'お知らせ')}</td>
      <td>
        <strong>${escapeHTML(item.title)}</strong><br>
        <small>${escapeHTML(item.summary || '')}</small>
      </td>
      <td>${item.status === 'published' ? '公開中' : '下書き'}</td>
      <td class="admin-actions">
        <button class="btn-xs" data-edit-news="${escapeHTML(item.id)}">編集</button>
        <button class="btn-xs" data-toggle-news="${escapeHTML(item.id)}">
          ${item.status === 'published' ? '非公開' : '公開'}
        </button>
        <button class="btn-xs btn-xs-danger" data-delete-news="${escapeHTML(item.id)}">
          削除
        </button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-edit-news]').forEach(button => {
    button.onclick = () => {
      const item = items.find(row => row.id === button.dataset.editNews);
      if (!item) return;

      fillForm($('#form-admin-news'), item);
      openDrawer($('#form-admin-news'));
    };
  });

  tbody.querySelectorAll('[data-toggle-news]').forEach(button => {
    button.onclick = async () => {
      const item = items.find(row => row.id === button.dataset.toggleNews);
      if (!item) return;

      try {
        await updateDoc(doc(db, COLLECTIONS.news, item.id), {
          status: item.status === 'published' ? 'draft' : 'published',
          updatedAt: serverTimestamp()
        });

        await audit('お知らせ公開状態を変更', 'news', item.id);

        toast('公開状態を変更しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-delete-news]').forEach(button => {
    button.onclick = () => removeDocument(
      COLLECTIONS.news,
      button.dataset.deleteNews,
      'お知らせ'
    );
  });
}

function bindNewsForm() {
  const form = $('#form-admin-news');
  if (!form) return;

  form.addEventListener('submit', async event => {
    event.preventDefault();

    const data = Object.fromEntries(new FormData(form).entries());
    const id = data.id;
    delete data.id;

    data.title = (data.title || '').trim();
    data.summary = (data.summary || '').trim();
    data.body = (data.body || '').trim();

    data.publishedAt = id
      ? (cached.news.find(item => item.id === id)?.publishedAt
        || new Date().toISOString())
      : new Date().toISOString();

    try {
      await saveDocument(
        COLLECTIONS.news,
        id,
        data,
        id ? 'お知らせを更新' : 'お知らせを作成'
      );

      resetForm(form);
      toast('お知らせを保存しました。');
      await refreshAll();
    } catch (error) {
      showError(error);
    }
  });
}

// ============================================================
// EVENTS
// ============================================================

function renderEvents() {
  const tbody = $('#tbody-admin-events');
  if (!tbody) return;

  const items = cached.events || [];

  if (!items.length) {
    return setTableMessage(tbody, '登録されたイベントはありません。');
  }

  tbody.innerHTML = items.map(item => `
    <tr>
      <td>${escapeHTML(`${item.date || ''} ${item.time || ''}`)}</td>
      <td>${escapeHTML(item.location || '—')}</td>
      <td>
        <strong>${escapeHTML(item.title)}</strong><br>
        <small>${escapeHTML(item.summary || '')}</small>
      </td>
      <td>${escapeHTML(item.status || '開催予定')}</td>
      <td class="admin-actions">
        <button class="btn-xs" data-edit-event="${escapeHTML(item.id)}">編集</button>
        <button class="btn-xs" data-toggle-event="${escapeHTML(item.id)}">
          ${item.published === false ? '公開' : '非公開'}
        </button>
        <button class="btn-xs btn-xs-danger" data-delete-event="${escapeHTML(item.id)}">
          削除
        </button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-edit-event]').forEach(button => {
    button.onclick = () => {
      const item = items.find(row => row.id === button.dataset.editEvent);

      if (item) {
        fillForm($('#form-admin-events'), item);
        openDrawer($('#form-admin-events'));
      }
    };
  });

  tbody.querySelectorAll('[data-toggle-event]').forEach(button => {
    button.onclick = async () => {
      const item = items.find(row => row.id === button.dataset.toggleEvent);
      if (!item) return;

      try {
        const next = item.published === false;

        await updateDoc(doc(db, COLLECTIONS.events, item.id), {
          published: next,
          updatedAt: serverTimestamp()
        });

        await audit('イベント公開状態を変更', 'events', item.id);

        toast(next ? '公開しました。' : '非公開にしました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-delete-event]').forEach(button => {
    button.onclick = () => removeDocument(
      COLLECTIONS.events,
      button.dataset.deleteEvent,
      'イベント'
    );
  });
}

function bindEventsForm() {
  const form = $('#form-admin-events');
  if (!form) return;

  form.addEventListener('submit', async event => {
    event.preventDefault();

    const data = Object.fromEntries(new FormData(form).entries());
    const id = data.id;
    delete data.id;

    data.startAt = `${data.date || ''}T${data.time || '00:00'}`;
    data.published = true;

    try {
      await saveDocument(
        COLLECTIONS.events,
        id,
        data,
        id ? 'イベントを更新' : 'イベントを作成'
      );

      resetForm(form);
      toast('イベントを保存しました。');
      await refreshAll();
    } catch (error) {
      showError(error);
    }
  });
}

// ============================================================
// PETITIONS
// ============================================================

function renderPetitions() {
  const tbody = $('#tbody-admin-petitions');
  if (!tbody) return;

  const items = cached.petitions || [];

  if (!items.length) {
    return setTableMessage(tbody, '投稿された提案はありません。', 4);
  }

  tbody.innerHTML = items.map(item => `
    <tr>
      <td>
        <strong>${escapeHTML(item.title || 'タイトル未設定')}</strong><br>
        <small>${escapeHTML((item.description || '').slice(0, 90))}</small>
      </td>
      <td>${Number(item.signatureCount || 0)} / ${Number(item.targetCount || 0)}名</td>
      <td>
        ${escapeHTML(item.status || '募集中')}<br>
        ${item.published ? '公開中' : '非公開'}
      </td>
      <td class="admin-actions">
        <button class="btn-xs" data-petition-reply="${escapeHTML(item.id)}">
          説明を編集
        </button>
        <button class="btn-xs" data-petition-publish="${escapeHTML(item.id)}">
          ${item.published ? '非公開' : '公開'}
        </button>
        <button class="btn-xs" data-petition-progress="${escapeHTML(item.id)}">
          進捗へ登録
        </button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-petition-reply]').forEach(button => {
    button.onclick = async () => {
      const item = items.find(row => row.id === button.dataset.petitionReply);
      if (!item) return;

      const reply = prompt(
        '生徒会からの説明・検討コメント：',
        item.councilResponse || ''
      );

      if (reply === null) return;

      try {
        await updateDoc(doc(db, COLLECTIONS.petitions, item.id), {
          councilResponse: reply.trim(),
          updatedAt: serverTimestamp()
        });

        await audit('提案への説明を更新', 'petitions', item.id);

        toast('説明を更新しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-petition-publish]').forEach(button => {
    button.onclick = async () => {
      const item = items.find(row => row.id === button.dataset.petitionPublish);
      if (!item) return;

      try {
        await updateDoc(doc(db, COLLECTIONS.petitions, item.id), {
          published: !item.published,
          updatedAt: serverTimestamp()
        });

        await audit('提案公開状態を変更', 'petitions', item.id);

        toast('公開状態を変更しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-petition-progress]').forEach(button => {
    button.onclick = async () => {
      const item = items.find(row => row.id === button.dataset.petitionProgress);
      if (!item) return;

      try {
        await saveDocument(COLLECTIONS.progress, '', {
          title: item.title,
          summary: item.description || '',
          explanation:
            `提案・署名（賛同${Number(item.signatureCount || 0)}名）を受け、生徒会で検討を開始しました。`,
          outcomeReason: '',
          currentStage: 3,
          status: 'in_progress',
          published: true
        }, '提案を進捗管理へ登録');

        toast('活動の進捗に登録しました。');
        await refreshAll();

        const tab = $('[data-tab="progress"]');
        if (tab) tab.click();
      } catch (error) {
        showError(error);
      }
    };
  });
}

// ============================================================
// FEEDBACK
// ============================================================

function renderFeedback() {
  const tbody = $('#tbody-admin-feedback');
  if (!tbody) return;

  const items = cached.feedback || [];

  if (!items.length) {
    return setTableMessage(tbody, '受付した意見・質問はありません。');
  }

  tbody.innerHTML = items.map(item => `
    <tr>
      <td>${escapeHTML(dateText(item.createdAt))}</td>
      <td>${escapeHTML(item.category || '未分類')}</td>
      <td style="white-space:pre-wrap;max-width:460px;">
        ${escapeHTML(item.content || '')}<br>
        <small>回答希望：${item.wantsReply ? 'あり' : 'なし'}</small>
      </td>
      <td>
        <select class="btn-xs" data-feedback-status="${escapeHTML(item.id)}">
          <option value="unreviewed"
            ${['new','unreviewed'].includes(item.status) ? 'selected' : ''}>
            未確認
          </option>
          <option value="reviewing"
            ${item.status === 'reviewing' ? 'selected' : ''}>
            検討中
          </option>
          <option value="resolved"
            ${item.status === 'resolved' ? 'selected' : ''}>
            対応済み
          </option>
        </select>
      </td>
      <td>
        <button class="btn-xs" data-feedback-note="${escapeHTML(item.id)}">
          対応メモ
        </button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-feedback-status]').forEach(select => {
    select.onchange = async () => {
      try {
        await updateDoc(
          doc(db, COLLECTIONS.feedback, select.dataset.feedbackStatus),
          {
            status: select.value,
            updatedAt: serverTimestamp()
          }
        );

        await audit(
          '意見・質問の対応状況を変更',
          'feedback',
          select.dataset.feedbackStatus
        );

        toast('対応状況を更新しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-feedback-note]').forEach(button => {
    button.onclick = async () => {
      const item = items.find(row => row.id === button.dataset.feedbackNote);
      if (!item) return;

      const note = prompt(
        '内部対応メモ（管理者のみ閲覧）：',
        item.adminNote || ''
      );

      if (note === null) return;

      try {
        await updateDoc(doc(db, COLLECTIONS.feedback, item.id), {
          adminNote: note.trim(),
          updatedAt: serverTimestamp()
        });

        await audit('意見・質問の対応メモを更新', 'feedback', item.id);

        toast('メモを保存しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });
}

// ============================================================
// PROGRESS
// ============================================================

function renderProgress() {
  const tbody = $('#tbody-admin-progress');
  if (!tbody) return;

  const items = cached.progress || [];

  if (!items.length) {
    return setTableMessage(tbody, '進捗案件はありません。', 4);
  }

  const stageLabels = {
    1: '受付',
    2: '署名募集',
    3: '生徒会検討',
    4: '学校提出',
    5: '学校協議',
    6: '結果報告'
  };

  const statusLabels = {
    in_progress: '対応中',
    completed: '完了',
    not_realized: '実現せず',
    not_started: '未着手'
  };

  tbody.innerHTML = items.map(item => `
    <tr>
      <td>
        <strong>${escapeHTML(item.title)}</strong><br>
        <small>${escapeHTML(item.summary || '')}</small>
      </td>
      <td>${escapeHTML(stageLabels[item.currentStage] || item.currentStage || '未設定')}</td>
      <td>
        ${escapeHTML(statusLabels[item.status] || item.status || '未設定')}
        / ${item.published ? '公開' : '非公開'}
      </td>
      <td class="admin-actions">
        <button class="btn-xs" data-edit-progress="${escapeHTML(item.id)}">
          編集
        </button>
        <button class="btn-xs" data-toggle-progress="${escapeHTML(item.id)}">
          ${item.published ? '非公開' : '公開'}
        </button>
        <button class="btn-xs btn-xs-danger" data-delete-progress="${escapeHTML(item.id)}">
          削除
        </button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-edit-progress]').forEach(button => {
    button.onclick = () => {
      const item = items.find(row => row.id === button.dataset.editProgress);

      if (item) {
        fillForm($('#form-admin-progress'), item);
        openDrawer($('#form-admin-progress'));
      }
    };
  });

  tbody.querySelectorAll('[data-toggle-progress]').forEach(button => {
    button.onclick = async () => {
      const item = items.find(row => row.id === button.dataset.toggleProgress);
      if (!item) return;

      try {
        await updateDoc(doc(db, COLLECTIONS.progress, item.id), {
          published: !item.published,
          updatedAt: serverTimestamp()
        });

        await audit('進捗公開状態を変更', 'progress', item.id);

        toast('公開状態を変更しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-delete-progress]').forEach(button => {
    button.onclick = () => removeDocument(
      COLLECTIONS.progress,
      button.dataset.deleteProgress,
      '進捗案件'
    );
  });
}

function bindProgressForm() {
  const form = $('#form-admin-progress');
  if (!form) return;

  form.addEventListener('submit', async event => {
    event.preventDefault();

    const data = Object.fromEntries(new FormData(form).entries());
    const id = data.id;
    delete data.id;

    data.currentStage = Number(data.currentStage || 1);
    data.published = true;

    try {
      await saveDocument(
        COLLECTIONS.progress,
        id,
        data,
        id ? '進捗を更新' : '進捗を作成'
      );

      resetForm(form);
      toast('進捗を保存しました。');
      await refreshAll();
    } catch (error) {
      showError(error);
    }
  });
}

// ============================================================
// SCHOOL RULES
// ============================================================

function renderRules() {
  const tbody = $('#tbody-admin-rules');
  if (!tbody) return;

  const items = cached.rules || [];

  if (!items.length) {
    return setTableMessage(tbody, '校内ルールは登録されていません。', 4);
  }

  tbody.innerHTML = items.map(item => `
    <tr>
      <td>${escapeHTML(item.category || '未分類')}</td>
      <td>
        <strong>${escapeHTML(item.title)}</strong><br>
        <small>${escapeHTML(item.summary || '')}</small>
      </td>
      <td>
        ${item.status === 'approved'
          ? '承認済・公開'
          : '教職員の承認待ち'}
      </td>
      <td class="admin-actions">
        <button class="btn-xs" data-edit-rule="${escapeHTML(item.id)}"
          ${item.status === 'approved' && !canTeacher() ? 'disabled' : ''}>
          編集
        </button>

        ${item.status !== 'approved' && canTeacher()
          ? `<button class="btn-xs" data-approve-rule="${escapeHTML(item.id)}">承認・公開</button>`
          : ''}

        ${canTeacher()
          ? `<button class="btn-xs btn-xs-danger" data-delete-rule="${escapeHTML(item.id)}">削除</button>`
          : ''}
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-edit-rule]').forEach(button => {
    button.onclick = () => {
      const item = items.find(row => row.id === button.dataset.editRule);

      if (item) {
        fillForm($('#form-admin-rules'), item);
        openDrawer($('#form-admin-rules'));
      }
    };
  });

  tbody.querySelectorAll('[data-approve-rule]').forEach(button => {
    button.onclick = async () => {
      if (!confirm('この規定案を承認し、公開しますか？')) return;

      try {
        await updateDoc(
          doc(db, COLLECTIONS.rules, button.dataset.approveRule),
          {
            status: 'approved',
            approvedBy: auth.currentUser.uid,
            approvedAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          }
        );

        await audit(
          '校内ルールを承認・公開',
          'schoolRules',
          button.dataset.approveRule
        );

        toast('承認・公開しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-delete-rule]').forEach(button => {
    button.onclick = () => removeDocument(
      COLLECTIONS.rules,
      button.dataset.deleteRule,
      '校内ルール'
    );
  });
}

function bindRulesForm() {
  const form = $('#form-admin-rules');
  if (!form) return;

  form.addEventListener('submit', async event => {
    event.preventDefault();

    const data = Object.fromEntries(new FormData(form).entries());
    const id = data.id;
    delete data.id;

    if (!id) data.status = 'pending_approval';
    if (!canTeacher()) data.status = 'pending_approval';

    if (data.status === 'approved' && !canTeacher()) {
      alert('承認・公開は教職員または管理者のみ行えます。');
      return;
    }

    try {
      await saveDocument(
        COLLECTIONS.rules,
        id,
        data,
        id ? '校内ルール案を更新' : '校内ルール案を作成'
      );

      resetForm(form);
      toast('ルール案を保存しました。');
      await refreshAll();
    } catch (error) {
      showError(error);
    }
  });
}

// ============================================================
// USERS / ROLES
// ============================================================

function renderUsers() {
  const tbody = $('#tbody-admin-users');
  if (!tbody) return;

  if (!canTeacher()) {
    setTableMessage(
      tbody,
      'アカウント管理は教職員・管理者のみ利用できます。',
      5
    );
    return;
  }

  const items = cached.users || [];

  if (!items.length) {
    return setTableMessage(tbody, 'ユーザーが登録されていません。', 5);
  }

  tbody.innerHTML = items.map(user => `
    <tr>
      <td>${escapeHTML(user.displayName || '名前未設定')}</td>
      <td>${escapeHTML(user.email || user.studentId || '—')}</td>
      <td>${escapeHTML(ROLE_LABELS[user.role] || user.role || '未設定')}</td>
      <td>
        ${escapeHTML(dateText(user.updatedAt || user.createdAt))}<br>
        ${user.active ? '有効' : '停止中'}
      </td>
      <td class="admin-actions">
        <select class="btn-xs" data-user-role="${escapeHTML(user.id)}"
          ${user.id === auth.currentUser?.uid ? 'disabled' : ''}>
          ${Object.entries(ROLE_LABELS).map(([role, label]) => `
            <option value="${role}" ${user.role === role ? 'selected' : ''}>
              ${label}
            </option>
          `).join('')}
        </select>

        ${user.id !== auth.currentUser?.uid
          ? `<button class="btn-xs" data-user-active="${escapeHTML(user.id)}">${user.active ? '停止' : '有効化'}</button>`
          : '<small>現在のアカウント</small>'}
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('[data-user-role]').forEach(select => {
    select.onchange = async () => {
      const targetId = select.dataset.userRole;

      if (select.value === 'admin' && !canAdmin()) {
        alert('管理者権限への変更はシステム管理者のみ可能です。');
        await refreshAll();
        return;
      }

      try {
        await updateDoc(doc(db, COLLECTIONS.users, targetId), {
          role: select.value,
          updatedAt: serverTimestamp()
        });

        await audit(
          `ユーザー権限を${ROLE_LABELS[select.value]}に変更`,
          'users',
          targetId
        );

        toast('権限を変更しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });

  tbody.querySelectorAll('[data-user-active]').forEach(button => {
    button.onclick = async () => {
      const target = items.find(user => user.id === button.dataset.userActive);
      if (!target) return;

      try {
        await updateDoc(doc(db, COLLECTIONS.users, target.id), {
          active: !target.active,
          updatedAt: serverTimestamp()
        });

        await audit(
          `ユーザーアカウントを${target.active ? '停止' : '有効化'}`,
          'users',
          target.id
        );

        toast('アカウント状態を変更しました。');
        await refreshAll();
      } catch (error) {
        showError(error);
      }
    };
  });
}

// ============================================================
// ACCESS SCHEDULE
// ============================================================

async function loadSchedule() {
  const form = $('#form-admin-schedule');
  if (!form) return;

  const settingsSnap = await getDoc(
    doc(db, COLLECTIONS.settings, 'accessControl')
  );

  const settings = settingsSnap.exists()
    ? settingsSnap.data()
    : {};

  const values = {
    enabled: settings.enabled ?? false,
    weekdaysOnly: settings.weekdaysOnly ?? true,
    restrictedStart: settings.restrictedStart || '08:15',
    restrictedEnd: settings.restrictedEnd || '16:00',
    lunchBreakStart: settings.lunchBreakStart || '12:30',
    lunchBreakEnd: settings.lunchBreakEnd || '13:00',
    emergencyOverride: settings.emergencyOverride ?? false,
    overrideReason: settings.overrideReason || ''
  };

  Object.entries(values).forEach(([name, value]) => {
    const field = form.elements.namedItem(name);
    if (!field) return;

    if (field.type === 'checkbox') {
      field.checked = Boolean(value);
    } else {
      field.value = value;
    }
  });

  if (!canTeacher()) {
    [...form.elements].forEach(field => {
      field.disabled = true;
    });

    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.hidden = true;
  }
}

function bindScheduleForm() {
  const form = $('#form-admin-schedule');
  if (!form) return;

  form.addEventListener('submit', async event => {
    event.preventDefault();

    if (!canTeacher()) {
      return alert('この設定は教職員または管理者のみ変更できます。');
    }

    const data = Object.fromEntries(new FormData(form).entries());

    for (const name of [
      'enabled',
      'weekdaysOnly',
      'emergencyOverride'
    ]) {
      data[name] = form.elements.namedItem(name).checked;
    }

    try {
      await setDoc(
        doc(db, COLLECTIONS.settings, 'accessControl'),
        {
          ...data,
          updatedAt: serverTimestamp(),
          updatedBy: auth.currentUser.uid
        },
        { merge: true }
      );

      await audit(
        'アクセス時間制限設定を更新',
        'systemSettings',
        'accessControl'
      );

      toast('設定を保存しました。');
    } catch (error) {
      showError(error);
    }
  });
}

// ============================================================
// AUDIT LOG DISPLAY
// ============================================================

function renderLogs() {
  const tbody = $('#tbody-admin-logs');
  if (!tbody) return;

  if (!canTeacher()) {
    return setTableMessage(
      tbody,
      '操作履歴の閲覧は教職員・管理者のみです。',
      4
    );
  }

  const items = (cached.logs || []).slice(0, 100);

  if (!items.length) {
    return setTableMessage(tbody, '操作履歴はまだありません。', 4);
  }

  tbody.innerHTML = items.map(item => `
    <tr>
      <td>${escapeHTML(dateText(item.timestamp || item.createdAt))}</td>
      <td>${escapeHTML(item.actorDisplayName || item.actorEmail || item.actorUid || '不明')}</td>
      <td>${escapeHTML(item.action || '操作')}</td>
      <td>
        ${escapeHTML(item.targetType || '')}
        ${escapeHTML(item.targetId || '')}
      </td>
    </tr>
  `).join('');
}

// ============================================================
// ERROR HANDLING
// ============================================================

function showError(error) {
  console.error(error);

  const message = error?.code === 'permission-denied'
    ? 'Firestoreのアクセス権限がありません。Firebase Rulesを確認してください。'
    : (error?.message || '処理に失敗しました。');

  alert(message);
}

// ============================================================
// INITIALIZATION
// ============================================================

export async function initAdminPage() {
  if (isInitialized) return;

  isInitialized = true;

  if (!db || !auth.currentUser) {
    isInitialized = false;
    alert('Firebaseの認証状態を確認できません。ログインし直してください。');
    return;
  }

  try {
    const profileSnap = await getDoc(
      doc(db, COLLECTIONS.users, auth.currentUser.uid)
    );

    if (!profileSnap.exists()) {
      throw new Error('ユーザー情報が見つかりません。');
    }

    currentProfile = profileSnap.data();

    if (currentProfile.active !== true || !canManage()) {
      throw new Error('管理画面のアクセス権限がありません。');
    }

    const meta = $('#admin-user-meta');

    if (meta) {
      meta.textContent =
        `${currentProfile.displayName || auth.currentUser.email} | ${ROLE_LABELS[currentProfile.role] || currentProfile.role}`;
    }

    bindTabs();
    bindDrawerButtons();
    bindNewsForm();
    bindEventsForm();
    bindProgressForm();
    bindRulesForm();
    bindScheduleForm();

    await refreshAll();
  } catch (error) {
    isInitialized = false;
    showError(error);
  }
}

// ============================================================
// REFRESH
// ============================================================

export async function refreshAll() {
  try {
    const jobs = [
      readCollection(COLLECTIONS.news, 'publishedAt'),
      readCollection(COLLECTIONS.events, 'startAt'),
      readCollection(COLLECTIONS.petitions, 'createdAt'),
      readCollection(COLLECTIONS.feedback, 'createdAt'),
      readCollection(COLLECTIONS.progress, 'updatedAt'),
      readCollection(COLLECTIONS.rules, 'updatedAt')
    ];

    if (canTeacher()) {
      jobs.push(
        readCollection(COLLECTIONS.users, 'updatedAt'),
        readCollection(COLLECTIONS.logs, 'timestamp')
      );
    } else {
      jobs.push(
        Promise.resolve([]),
        Promise.resolve([])
      );
    }

    const [
      news,
      events,
      petitions,
      feedback,
      progress,
      rules,
      users,
      logs
    ] = await Promise.all(jobs);

    cached = {
      news,
      events,
      petitions,
      feedback,
      progress,
      rules,
      users,
      logs
    };

    updateCounts();

    renderNews();
    renderEvents();
    renderPetitions();
    renderFeedback();
    renderProgress();
    renderRules();
    renderUsers();
    renderLogs();

    await loadSchedule();
  } catch (error) {
    console.error('管理データの読み込みエラー', error);

    const notice = document.createElement('div');
    notice.className = 'inline-notice';
    notice.textContent =
      '管理データを読み込めませんでした。Firestore Rulesと接続設定を確認してください。';

    const root = $('#admin-app');

    if (root && !root.querySelector('[data-admin-load-error]')) {
      notice.dataset.adminLoadError = 'true';
      root.prepend(notice);
    }
  }
}
