import { store } from '../store.js';
import { getCurrentUser, isStaffRole } from '../auth.js';
import { checkRouteAllowed } from './site-control.js';

const EXEMPT = ['login.html','privacy.html','error.html','admin.html','admin/index.html'];
export function enforceSitePolicy() {
  const pathname = location.pathname.replace(/^\//,'');
  if (pathname.startsWith('admin/')) {
    const user = getCurrentUser();
    if (!user || !isStaffRole(user.role)) {
      location.replace('../login.html?return=admin');
      return false;
    }
    const feature = checkRouteAllowed(pathname);
    if (!feature.allowed) {
      location.replace('../../error.html?reason=feature');
      return false;
    }
    return true;
  }
  const route = checkRouteAllowed(pathname || 'index.html');
  if (!route.allowed) {
    location.replace(`error.html?reason=feature&message=${encodeURIComponent(route.reason)}`);
    return false;
  }
  if (EXEMPT.includes(pathname)) return true;
  const policy = store.checkAccessSchedule();
  const user = getCurrentUser();
  if (!policy.allowed && !(user && isStaffRole(user.role))) {
    location.replace(`error.html?reason=schedule&message=${encodeURIComponent(policy.reason)}`);
    return false;
  }
  return true;
}
