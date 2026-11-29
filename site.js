// error.html 専用の軽量ナビゲーション制御。
// 本体の各ページは js/common.js が共通ナビゲーションを管理します。
document.addEventListener('DOMContentLoaded', () => {
  const toggleBtn = document.getElementById('mobileMenuToggle');
  const drawer = document.getElementById('mobileDrawer');
  if (toggleBtn && drawer) {
    toggleBtn.addEventListener('click', () => {
      const isOpen = drawer.classList.toggle('open');
      toggleBtn.setAttribute('aria-expanded', String(isOpen));
      toggleBtn.textContent = isOpen ? '閉じる' : 'メニュー';
    });
  }
  // error pageにも初版の機能フラグを反映
  try { const state=JSON.parse(localStorage.getItem('tachibana_sc_platform_v1')||'{}'); const flags=state.featureFlags||{}; document.querySelectorAll('[data-feature]').forEach(el=>{if(!flags[el.dataset.feature])el.remove();}); } catch {}
  const params=new URLSearchParams(location.search); const message=params.get('message'); const notice=document.getElementById('error-reason'); if(notice&&message)notice.textContent=message;
  const currentFile = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.main-nav a, .mobile-drawer a').forEach(link => {
    if (link.getAttribute('href') === currentFile) link.setAttribute('aria-current', 'page');
  });
});

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
