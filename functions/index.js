const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');

admin.initializeApp();
const db = admin.firestore();
const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
const STAFF_ROLES = ['officer', 'teacher', 'admin'];

async function loadActiveProfile(uid) {
  const snap = await db.doc(`users/${uid}`).get();
  if (!snap.exists || snap.data().active !== true) {
    throw new HttpsError('permission-denied', '有効なアカウントを確認できません。');
  }
  return snap.data();
}

async function assertFeatureEnabled(featureId) {
  const snap = await db.doc('systemSettings/siteControl').get();
  const features = snap.exists ? (snap.data().features || {}) : {};
  const defaultValue = !['petitions', 'feedback'].includes(featureId);
  if ((features[featureId] ?? defaultValue) !== true) {
    throw new HttpsError('failed-precondition', 'この機能は現在受け付けていません。');
  }
}

/** 現在時刻はAsia/Tokyoで評価。一般生徒の受付操作はサーバー側でも制限する。 */
async function assertAccessAllowed(role) {
  if (STAFF_ROLES.includes(role)) return;
  const settingsSnap = await db.doc('systemSettings/accessControl').get();
  const ac = settingsSnap.exists ? settingsSnap.data() : {};
  if (ac.enabled === false || ac.emergencyOverride === true) return;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date());
  const value = (key) => parts.find(part => part.type === key)?.value || '00';
  const date = `${value('year')}-${value('month')}-${value('day')}`;
  const currentMinutes = Number(value('hour')) * 60 + Number(value('minute'));
  const weekday = new Date(`${date}T12:00:00+09:00`).getUTCDay();
  if (ac.weekdaysOnly !== false && (weekday === 0 || weekday === 6)) return;

  const toMinutes = (time, fallback) => {
    const [hours, minutes] = String(time || fallback).split(':').map(Number);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
      const [fallbackHours, fallbackMinutes] = fallback.split(':').map(Number);
      return fallbackHours * 60 + fallbackMinutes;
    }
    return hours * 60 + minutes;
  };
  const morning = toMinutes(ac.morningStart, '08:15');
  const lunchStart = toMinutes(ac.lunchStart, '13:15');
  const lunchEnd = toMinutes(ac.lunchEnd, '13:55');
  const afterSchool = toMinutes(ac.afterSchoolStart, '16:00');
  const allowed = currentMinutes < morning
    || (currentMinutes >= lunchStart && currentMinutes < lunchEnd)
    || currentMinutes >= afterSchool;
  if (!allowed) {
    throw new HttpsError('failed-precondition', `時間帯アクセス制限中です。昼休み（${ac.lunchStart || '13:15'}〜${ac.lunchEnd || '13:55'}）または放課後（${ac.afterSchoolStart || '16:00'}以降）にご利用ください。`);
  }
}

exports.createPetition = onCall({ region: 'asia-northeast1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'ログインが必要です。');
  const profile = await loadActiveProfile(request.auth.uid);
  await assertFeatureEnabled('petitions');
  await assertAccessAllowed(profile.role);

  const title = String(request.data.title || '').trim();
  const description = String(request.data.description || '').trim();
  const category = String(request.data.category || '学校生活').trim();
  const targetCount = Math.max(10, Math.min(500, Math.round((Number(request.data.targetCount) || 30) / 10) * 10));
  const showProposerName = request.data.showProposerName === true;
  if (title.length < 4 || title.length > 80) throw new HttpsError('invalid-argument', '提案タイトルは4〜80文字で入力してください。');
  if (description.length < 15 || description.length > 800) throw new HttpsError('invalid-argument', '提案内容は15〜800文字で入力してください。');
  if (category.length > 40) throw new HttpsError('invalid-argument', '分野の指定が正しくありません。');

  const ref = await db.collection('petitions').add({
    title, category, description,
    proposerUid: request.auth.uid,
    proposerDisplayName: showProposerName ? String(profile.displayName || '在校生') : '非公開',
    showProposerName,
    targetCount, signatureCount: 0,
    status: 'open', published: false,
    councilResponse: '',
    createdAt: timestamp(), updatedAt: timestamp()
  });
  await db.collection('auditLogs').add({
    actorUid: request.auth.uid, action: '提案を受け付け', targetType: 'petitions', targetId: ref.id,
    details: '新規提案（公開前の確認待ち）', timestamp: timestamp()
  });
  return { ok: true, petitionId: ref.id };
});

exports.submitFeedback = onCall({ region: 'asia-northeast1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'ログインが必要です。');
  const profile = await loadActiveProfile(request.auth.uid);
  await assertFeatureEnabled('feedback');
  await assertAccessAllowed(profile.role);

  const category = String(request.data.category || '学校生活').trim();
  const content = String(request.data.content || '').trim();
  const wantsReply = request.data.wantsReply === true;
  if (content.length < 8 || content.length > 1000) throw new HttpsError('invalid-argument', '内容は8〜1,000文字で入力してください。');
  if (category.length > 60) throw new HttpsError('invalid-argument', '区分の指定が正しくありません。');

  const ref = await db.collection('feedback').add({
    category, content, wantsReply,
    senderUid: request.auth.uid,
    status: 'unreviewed', adminNote: '',
    createdAt: timestamp(), updatedAt: timestamp()
  });
  await db.collection('auditLogs').add({
    actorUid: request.auth.uid, action: '意見・質問を受け付け', targetType: 'feedback', targetId: ref.id,
    details: '非公開の意見・質問', timestamp: timestamp()
  });
  return { ok: true, feedbackId: ref.id };
});

/** 署名の重複を防止し、署名数更新を単一トランザクションで実行する。 */
exports.submitPetitionSignature = onCall({ region: 'asia-northeast1' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'ログインが必要です。');
  const profile = await loadActiveProfile(request.auth.uid);
  await assertFeatureEnabled('petitions');
  await assertAccessAllowed(profile.role);

  const petitionId = String(request.data.petitionId || '').trim();
  if (!petitionId) throw new HttpsError('invalid-argument', '提案IDが指定されていません。');
  const petitionRef = db.doc(`petitions/${petitionId}`);
  const signatureRef = petitionRef.collection('signatures').doc(request.auth.uid);

  await db.runTransaction(async (transaction) => {
    const [petitionSnap, signatureSnap] = await Promise.all([
      transaction.get(petitionRef), transaction.get(signatureRef)
    ]);
    if (!petitionSnap.exists || petitionSnap.data().published !== true) {
      throw new HttpsError('not-found', '公開中の提案が見つかりません。');
    }
    const petition = petitionSnap.data();
    if (!['open', 'active'].includes(petition.status)) {
      throw new HttpsError('failed-precondition', 'この提案の署名受付は終了しています。');
    }
    if (signatureSnap.exists) throw new HttpsError('already-exists', 'この提案にはすでに署名済みです。');

    const nextCount = Number(petition.signatureCount || 0) + 1;
    const goal = Number(petition.targetCount || 30);
    const nextStatus = nextCount >= goal ? 'threshold_reached' : petition.status;
    transaction.create(signatureRef, { userUid: request.auth.uid, createdAt: timestamp() });
    transaction.update(petitionRef, { signatureCount: nextCount, status: nextStatus, updatedAt: timestamp() });
  });
  return { ok: true };
});
