
import { getCurrentUser, isStaffRole, logoutUser, getRoleLabel } from './auth.js';
import { authPersistence } from './firebase.js';
import { Backend } from './firebase-service.js';
import {
  isFeatureEnabled,
  getSiteSettings,
  applyFeatureVisibility,
  syncRemoteSiteSettings
} from './core/site-control.js';
import { enforceSitePolicy } from './core/site-manager.js';
import { evaluateAccessPolicy } from './access-control.js';

window.TachibanaUI = { escapeHtml, showToast };

const NAV_ITEMS = [
  { href: 'index.html', label: 'ホーム' },
  { href: 'newsroom.html', label: 'お知らせ' },
  { href: 'events.html', label: 'イベント' },
  { href: 'progress.html', label: '活動の進捗' },
  { href: 'school-rules.html', label: '校内のきまり' }
];

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMultiline(str) {
  return escapeHtml(str).replace(/\n/g, '<br>');
}

export function statusDot(label, tone = 'neutral') {
  const cls = tone === 'active' ? 'is-active'
    : tone === 'pending' ? 'is-pending'
    : tone === 'accent' ? 'is-accent'
    : tone === 'danger' ? 'is-danger'
    : '';

  return `<span class="status-inline"><span class="status-dot ${cls}" aria-hidden="true"></span>${escapeHtml(label)}</span>`;
}

export function showToast(message) {
  let toast = document.getElementById('global-toast');

  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'global-toast';
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  toast.classList.add('show');

  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 3200);
}

/**
 * ナビゲーションの描画
 * Firebaseの通信完了を待たずに呼び出せる。
 */
function renderNavigation(activePage, user, inAdmin, navItems) {
  const prefix = inAdmin ? '../' : '';
  const adminHome = inAdmin ? '../index.html' : 'admin/index.html';

  const items = navItems.map(item => ({
    ...item,
    href: item.href.startsWith('../') || item.href.startsWith('http')
      ? item.href
      : `${prefix}${item.href}`
  }));

  const headerEl = document.getElementById('site-header');
  if (!headerEl) return;

  const navLinksHtml = items.map(item => {
    const current = item.href === activePage ? ' aria-current="page"' : '';
    return `<a href="${item.href}"${current}>${item.label}</a>`;
  }).join('');

  const authHtml = user
    ? `
      <span class="nav-user-name desktop-only">${escapeHtml(user.displayName)}（${getRoleLabel(user.role)}）</span>
      ${isStaffRole(user.role) ? `<a href="${adminHome}" class="nav-link-action desktop-only">管理画面</a>` : ''}
      <button type="button" id="nav-logout-btn" class="nav-link-muted desktop-only">ログアウト</button>
    `
    : `<a href="${prefix}login.html" class="nav-link-action desktop-only">ログイン</a>`;

  const mobileAuthHtml = user
    ? `
      <div style="font-size:0.875rem;color:var(--text-secondary);">ログイン中：<strong>${escapeHtml(user.displayName)}</strong>（${getRoleLabel(user.role)}）</div>
      ${isStaffRole(user.role) ? `<a href="${adminHome}" class="btn btn-primary" style="width:100%;">管理画面を開く</a>` : ''}
      <button type="button" id="mobile-logout-btn" class="btn btn-secondary" style="width:100%;">ログアウト</button>
    `
    : `<a href="${prefix}login.html" class="btn btn-primary" style="width:100%;">ログインする</a>`;

  headerEl.className = 'site-header';

  headerEl.innerHTML = `
    <div class="nav-inner">
      <a href="${prefix}index.html" class="brand" aria-label="橘中学校 生徒会公式プラットフォーム ホーム">
        <span>橘中学校</span>
        <span class="brand-sub">生徒会</span>
      </a>

      <nav class="primary-nav" aria-label="メインナビゲーション">
        ${navLinksHtml}
      </nav>

      <div class="nav-actions">
        ${authHtml}
        <button type="button" class="mobile-menu-toggle" id="mobile-menu-btn"
          aria-expanded="false" aria-controls="mobile-drawer"
          aria-label="メニューを開く">
          <span class="hamburger-lines" aria-hidden="true"><i></i><i></i><i></i></span>
        </button>
      </div>
    </div>

    <div class="mobile-drawer" id="mobile-drawer" aria-label="モバイルナビゲーション">
      <div class="mobile-drawer-links">
        ${items.map(item => {
          const current = item.href === activePage ? ' aria-current="page"' : '';
          return `<a href="${item.href}"${current}><span>${item.label}</span><span aria-hidden="true">→</span></a>`;
        }).join('')}
      </div>

      <div class="mobile-drawer-footer">
        ${mobileAuthHtml}
      </div>
    </div>
  `;

  // メニューをヘッダーの外へ移動する
  // backdrop-filter などによる fixed の表示領域制限を回避する
  const drawerElement = headerEl.querySelector('#mobile-drawer');

  if (drawerElement) {
    document.body.appendChild(drawerElement);
  }

  const menuBtn = document.getElementById('mobile-menu-btn');
  const drawer = document.getElementById('mobile-drawer');

  const closeDrawer = () => {
    drawer?.classList.remove('open');
    menuBtn?.setAttribute('aria-expanded', 'false');

    if (menuBtn) {
      menuBtn.innerHTML =
        '<span class="hamburger-lines" aria-hidden="true"><i></i><i></i><i></i></span>';
    }
  };

  menuBtn?.addEventListener('click', () => {
    const isOpen = drawer.classList.toggle('open');

    menuBtn.setAttribute('aria-expanded', String(isOpen));

    menuBtn.innerHTML = isOpen
      ? '<span class="hamburger-close">×</span>'
      : '<span class="hamburger-lines" aria-hidden="true"><i></i><i></i><i></i></span>';
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer?.classList.contains('open')) {
      closeDrawer();
      menuBtn?.focus();
    }
  });

  const handleLogout = async () => {
    await logoutUser();
    showToast('ログアウトしました。');

    setTimeout(() => {
      location.href = `${prefix}index.html`;
    }, 200);
  };

  document.getElementById('nav-logout-btn')
    ?.addEventListener('click', handleLogout);

  document.getElementById('mobile-logout-btn')
    ?.addEventListener('click', handleLogout);
}

/**
 * フッター描画
 */
function renderFooter(user, items, inAdmin) {
  const footerEl = document.getElementById('site-footer');
  if (!footerEl) return;

  const prefix = inAdmin ? '../' : '';
  const policy = evaluateAccessPolicy(
    getSiteSettings().access,
    user?.role || 'guest'
  );

  footerEl.className = 'site-footer';

  footerEl.innerHTML = `
    <div class="container">
      <div class="footer-head">
        <div>
          <strong style="color:var(--text-primary);font-size:0.95rem;">橘中学校 生徒会公式プラットフォーム</strong>
          <div style="margin-top:4px;">生徒の声を可視化し、学校生活の改善へつなげる公式窓口</div>
        </div>
        <div>${statusDot(!policy.allowed ? '現在はアクセス制限時間' : 'サイト公開中', !policy.allowed ? 'pending' : 'active')}</div>
      </div>

      <nav class="footer-nav" aria-label="フッターナビゲーション">
        ${items.map(i => `<a href="${i.href}">${i.label}</a>`).join('')}
        <a href="${prefix}privacy.html">プライバシー・個人情報保護方針</a>
      </nav>

      <div class="footer-foot">
        <span>平日 08:15〜16:00（昼休み 13:15〜13:55 を除く）は一般生徒のアクセスを制限しています。</span>
        <span>© 橘中学校 生徒会執行部</span>
      </div>
    </div>
  `;
}

/**
 * 共通レイアウト初期化
 */
export async function initCommonLayout(activePage) {
  const inAdmin = location.pathname.includes('/admin/');
  const prefix = inAdmin ? '../' : '';

  // ① 最初に基本ナビゲーションを描画する
  // Firebaseの通信を待たない
  const initialItems = [...NAV_ITEMS];

  renderNavigation(
    activePage,
    null,
    inAdmin,
    initialItems
  );

  // フッターも初期状態で描画する
  renderFooter(null, initialItems.map(item => ({
    ...item,
    href: item.href.startsWith('../') || item.href.startsWith('http')
      ? item.href
      : `${prefix}${item.href}`
  })), inAdmin);

  // ② ここからFirebase・認証情報を取得する
  try {
    await authPersistence;

    await Backend.refreshSession();
    await syncRemoteSiteSettings();

    // ③ 公開設定を反映
    if (!enforceSitePolicy()) return;

    applyFeatureVisibility();

    // ④ 最新のログイン情報を取得
    const user = getCurrentUser();

    // ⑤ 有効な機能に応じてナビゲーションを更新
    const navItems = [...NAV_ITEMS];

    if (isFeatureEnabled('petitions')) {
      navItems.splice(4, 0, {
        href: `${prefix}petitions.html`,
        label: '提案・署名'
      });
    }

    if (isFeatureEnabled('feedback')) {
      navItems.splice(isFeatureEnabled('petitions') ? 5 : 4, 0, {
        href: `${prefix}feedback.html`,
        label: '意見・質問'
      });
    }

    // ⑥ 認証・公開設定反映後のナビゲーションに更新
    renderNavigation(
      activePage,
      user,
      inAdmin,
      navItems
    );

    const items = navItems.map(item => ({
      ...item,
      href: item.href.startsWith('../') || item.href.startsWith('http')
        ? item.href
        : `${prefix}${item.href}`
    }));

    renderFooter(user, items, inAdmin);

  } catch (error) {
    console.error('共通レイアウトの初期化に失敗しました:', error);
    showToast('一部の情報を取得できませんでした。');
  }
}

export function setupReveal() {
  const targets = document.querySelectorAll('.reveal');
  if (!targets.length) return;

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.06 });

  targets.forEach(el => observer.observe(el));
}
