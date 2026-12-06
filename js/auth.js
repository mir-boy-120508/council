import { auth } from './firebase.js';
import { signOut } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';

export const ROLE_LABELS = {
  student: '一般生徒',
  officer: '生徒会役員',
  teacher: '教職員',
  admin: '管理者'
};

let currentProfile = null;

export function setCurrentUserProfile(user, profile) {
  if (!user || !profile || profile.active !== true) {
    currentProfile = null;
    return null;
  }
  currentProfile = {
    uid: user.uid,
    email: user.email || profile.email || '',
    displayName: profile.displayName || user.email || 'ログインユーザー',
    role: profile.role || 'student',
    active: true
  };
  return currentProfile;
}

// A cached profile is never treated as a login unless Firebase Auth has a user.
export function getCurrentUser() {
  if (!auth.currentUser || currentProfile?.uid !== auth.currentUser.uid) return null;
  return currentProfile;
}

export function isStaffRole(role) {
  return ['officer', 'teacher', 'admin'].includes(role);
}

export function getRoleLabel(role) {
  return ROLE_LABELS[role] || '未設定';
}

export async function logoutUser() {
  currentProfile = null;
  if (auth.currentUser) await signOut(auth);
}
