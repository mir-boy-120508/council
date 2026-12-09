
import { auth, authPersistence, db, functions } from './firebase.js';
import { setCurrentUserProfile } from './auth.js';
import {
  onAuthStateChanged, signInWithEmailAndPassword, signOut
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  collection, doc, getDoc, getDocs, query, where, limit,
  addDoc, runTransaction, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { httpsCallable } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js';

export const STAGE_LABELS = [
  '1. 受付', '2. 署名・賛同の募集', '3. 生徒会での検討',
  '4. 学校への提出', '5. 学校との協議', '6. 結果の報告'
];

function normalizeValue(value) {
  if (value && typeof value.toDate === 'function') return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeValue(item)]));
  }
  return value;
}

function recordsFromSnapshot(snapshot) {
  return snapshot.docs.map((item) => ({ id: item.id, ...normalizeValue(item.data()) }));
}

function sortByDate(rows, key, direction = 'desc') {
  return rows.sort((a, b) => {
    const av = new Date(a[key] || 0).getTime() || 0;
    const bv = new Date(b[key] || 0).getTime() || 0;
    return direction === 'asc' ? av - bv : bv - av;
  });
}

export function formatDate(value) {
  if (!value) return '日付未設定';
  const date = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return '日付未設定';
  return date.toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' });
}

export function formatDateTime(value) {
  if (!value) return '日時未設定';
  const date = value?.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return '日時未設定';
  return date.toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
}

async function callFunction(name, data = {}) {
  await authPersistence;
  if (!auth.currentUser) throw new Error('ログインが必要です。');
  const callable = httpsCallable(functions, name);
  const result = await callable(data);
  return result.data;
}

async function requireActiveUser() {
  await authPersistence;

  const user = auth.currentUser;
  if (!user) throw new Error('ログインが必要です。');

  const profileSnap = await getDoc(doc(db, 'users', user.uid));

  if (!profileSnap.exists() || profileSnap.data().active !== true) {
    throw new Error('有効な学校アカウントを確認できません。');
  }

  return {
    user,
    profile: profileSnap.data()
  };
}

export const Backend = {
  isReady() {
    return Boolean(db && auth);
  },

  async refreshSession() {
    await authPersistence;
    const user = auth.currentUser;
    if (!user) {
      setCurrentUserProfile(null, null);
      return null;
    }
    try {
      const profileSnap = await getDoc(doc(db, 'users', user.uid));
      if (!profileSnap.exists() || profileSnap.data().active !== true) {
        setCurrentUserProfile(null, null);
        await signOut(auth);
        return null;
      }
      return setCurrentUserProfile(user, profileSnap.data());
    } catch (error) {
      setCurrentUserProfile(null, null);
      console.error('Firebaseユーザープロフィールを確認できませんでした。', error);
      await signOut(auth).catch(() => {});
      return null;
    }
  },

  onAuthChanged(callback) {
    let disposed = false;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setCurrentUserProfile(null, null);
        if (!disposed) callback(null, null);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        const profile = snap.exists() ? snap.data() : null;
        if (!profile || profile.active !== true) {
          setCurrentUserProfile(null, null);
          await signOut(auth);
          if (!disposed) callback(null, null);
          return;
        }
        const current = setCurrentUserProfile(user, profile);
        if (!disposed) callback(user, current);
      } catch (error) {
        console.error('ユーザー情報の取得に失敗しました。', error);
        setCurrentUserProfile(null, null);
        if (!disposed) callback(null, null, error);
      }
    });
    return () => { disposed = true; unsubscribe(); };
  },

  async login(email, password) {
    await authPersistence;
    return signInWithEmailAndPassword(auth, String(email || '').trim(), password);
  },

  async logout() {
    setCurrentUserProfile(null, null);
    return signOut(auth);
  },

  async getPublishedNews(maxCount = 50) {
    const q = query(collection(db, 'news'), where('status', '==', 'published'), limit(maxCount));
    return sortByDate(recordsFromSnapshot(await getDocs(q)), 'publishedAt');
  },

  async getPublishedEvents() {
    const q = query(collection(db, 'events'), where('published', '==', true));
    return sortByDate(recordsFromSnapshot(await getDocs(q)), 'startAt', 'asc');
  },

  async getPublicProgress() {
    const q = query(collection(db, 'progress'), where('published', '==', true));
    return sortByDate(recordsFromSnapshot(await getDocs(q)), 'updatedAt');
  },

  async getPublicPetitions() {
    const q = query(collection(db, 'petitions'), where('published', '==', true));
    return sortByDate(recordsFromSnapshot(await getDocs(q)), 'createdAt');
  },

  async getApprovedSchoolRules() {
    const q = query(collection(db, 'schoolRules'), where('status', '==', 'approved'));
    const rows = recordsFromSnapshot(await getDocs(q));
    return rows.sort((a, b) => String(a.category || '').localeCompare(String(b.category || ''), 'ja'));
  },

  async hasUserSigned(petitionId, userUid = auth.currentUser?.uid) {
    if (!userUid || !auth.currentUser || auth.currentUser.uid !== userUid) return false;
    const snap = await getDoc(doc(db, 'petitions', petitionId, 'signatures', userUid));
    return snap.exists();
  },

  // Firestore transaction: one account can sign each petition only once.
  async signPetition(petitionId) {
    const { user } = await requireActiveUser();

    const petitionRef = doc(db, 'petitions', petitionId);
    const signatureRef = doc(db, 'petitions', petitionId, 'signatures', user.uid);

    await runTransaction(db, async (transaction) => {
      const [petitionSnap, signatureSnap] = await Promise.all([
        transaction.get(petitionRef),
        transaction.get(signatureRef)
      ]);

      if (!petitionSnap.exists() || petitionSnap.data().published !== true) {
        throw new Error('公開中の提案が見つかりません。');
      }

      const petition = petitionSnap.data();

      if (!['open', 'active'].includes(petition.status)) {
        throw new Error('この提案の署名受付は終了しています。');
      }

      if (signatureSnap.exists()) {
        throw new Error('この提案にはすでに署名済みです。');
      }

      const nextCount = Number(petition.signatureCount || 0) + 1;
      const goal = Number(petition.targetCount || 30);
      const nextStatus = nextCount >= goal
        ? 'threshold_reached'
        : petition.status;

      transaction.set(signatureRef, {
        userUid: user.uid,
        createdAt: serverTimestamp()
      });

      transaction.update(petitionRef, {
        signatureCount: nextCount,
        status: nextStatus,
        updatedAt: serverTimestamp()
      });
    });

    return { ok: true };
  },

  // Create a proposal directly in Firestore.
  async createPetition({
    title,
    category,
    description,
    targetCount = 30,
    showProposerName = false
  }) {
    const { user, profile } = await requireActiveUser();

    const cleanTitle = String(title || '').trim();
    const cleanDescription = String(description || '').trim();
    const cleanCategory = String(category || '学校生活').trim();

    if (cleanTitle.length < 4 || cleanTitle.length > 80) {
      throw new Error('提案タイトルは4〜80文字で入力してください。');
    }

    if (cleanDescription.length < 15 || cleanDescription.length > 800) {
      throw new Error('提案内容は15〜800文字で入力してください。');
    }

    if (cleanCategory.length > 40) {
      throw new Error('分野の指定が正しくありません。');
    }

    const normalizedTarget = Math.max(
      10,
      Math.min(500, Math.round((Number(targetCount) || 30) / 10) * 10)
    );

    const showName = Boolean(showProposerName);

    const ref = await addDoc(collection(db, 'petitions'), {
      title: cleanTitle,
      category: cleanCategory,
      description: cleanDescription,
      proposerUid: user.uid,
      proposerDisplayName: showName
        ? String(profile.displayName || '在校生')
        : '非公開',
      showProposerName: showName,
      targetCount: normalizedTarget,
      signatureCount: 0,
      status: 'open',
      published: false,
      councilResponse: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    return { ok: true, petitionId: ref.id };
  },

  // Feedback still uses the existing callable Cloud Function.
  async submitFeedback({ category, content, wantsReply }) {
    return callFunction('submitFeedback', {
      category: String(category || '学校生活'),
      content: String(content || '').trim(),
      wantsReply: Boolean(wantsReply)
    });
  }
};
