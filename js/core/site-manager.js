import { getCurrentUser, isStaffRole } from '../auth.js';
import { getSiteSettings, checkRouteAllowed } from './site-control.js';
import { evaluateAccessPolicy } from '../access-control.js';

const EXEMPT = new Set(['login.html', 'privacy.html', 'error.html', '404.html']);

export function enforceSitePolicy() {
  const pathname = location.pathname.split('/').filter(Boolean).join('/') || 'index.html';
  if (pathname.startsWith('admin/')) {
    const user = getCurrentUser();
    if (!user || !isStaffRole(user.role)) {
      location.replace('../login.html?return=admin');
      return false;
    }
    return true;
  }
  if (EXEMPT.has(pathname)) return true;

  const feature = checkRouteAllowed(pathname);
  if (!feature.allowed) {
    location.replace(`error.html?reason=feature&message=${encodeURIComponent(feature.reason)}`);
    return false;
  }

  const user = getCurrentUser();
  const policy = evaluateAccessPolicy(getSiteSettings().access, user?.role || 'guest');
  if (!policy.allowed) {
    location.replace(`error.html?reason=schedule&message=${encodeURIComponent(policy.reason)}`);
    return false;
  }
  return true;
}
