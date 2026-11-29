const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

/**
 * 授業時間帯アクセス制限チェック（日本時間 Asia/Tokyo）
 */
async function assertAccessAllowed(uid, role) {
  if (["officer", "teacher", "admin"].includes(role)) return;
  const settingsSnap = await db.doc("systemSettings/accessControl").get();
  if (!settingsSnap.exists) return;
  const ac = settingsSnap.data();
  if (!ac.enabled || ac.emergencyOverride) return;
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (key) => parts.find(p => p.type === key)?.value || "00";
  const ymd = `${get("year")}-${get("month")}-${get("day")}`;
  const current = Number(get("hour")) * 60 + Number(get("minute"));
  const exception = (ac.exceptions || []).find(item => item.date === ymd);
  if (exception?.allowAll === true) return;
  if (exception?.blockAll === true) throw new HttpsError("failed-precondition", exception.label || "本日はアクセス制限されています。");
  if (exception?.start && exception?.end) {
    const toMin = value => { const [h, m] = value.split(":").map(Number); return h * 60 + m; };
    if (current >= toMin(exception.start) && current < toMin(exception.end)) return;
  }
  const weekday = new Date(`${ymd}T12:00:00+09:00`).getDay();
  if (ac.weekdaysOnly !== false && (weekday === 0 || weekday === 6)) return;
  const toMin = (value, fallback) => { const [h, m] = (value || fallback).split(":").map(Number); return h * 60 + m; };
  const morning = toMin(ac.morningStart, "08:15");
  const lunchStart = toMin(ac.lunchStart, "13:15");
  const lunchEnd = toMin(ac.lunchEnd, "13:55");
  const afterSchool = toMin(ac.afterSchoolStart, "16:00");
  if (current < morning || (current >= lunchStart && current < lunchEnd) || current >= afterSchool) return;
  throw new HttpsError("failed-precondition", `時間帯アクセス制限中です。昼休み（${ac.lunchStart || "13:15"}〜${ac.lunchEnd || "13:55"}）または16:00以降にご利用ください。`);
}

/**
 * 重複防止付きオンライン署名トランザクション（仕様書 7-3）
 */
exports.submitPetitionSignature = onCall({ region: "asia-northeast1" }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "ログインが必要です。");
  }
  const uid = request.auth.uid;
  const petitionId = String(request.data.petitionId || "");
  if (!petitionId) {
    throw new HttpsError("invalid-argument", "提案IDが指定されていません。");
  }

  const userSnap = await db.doc(`users/${uid}`).get();
  if (!userSnap.exists || !userSnap.data().active) {
    throw new HttpsError("permission-denied", "有効な生徒アカウントが確認できません。");
  }
  const role = userSnap.data().role;
  await assertAccessAllowed(uid, role);

  const petitionRef = db.doc(`petitions/${petitionId}`);
  const sigRef = petitionRef.collection("signatures").doc(uid);

  await db.runTransaction(async (tx) => {
    const [petSnap, sigSnap] = await Promise.all([tx.get(petitionRef), tx.get(sigRef)]);
    if (!petSnap.exists) {
      throw new HttpsError("not-found", "対象の提案が見つかりません。");
    }
    if (petSnap.data().status === "closed") {
      throw new HttpsError("failed-precondition", "この提案の署名募集は終了しています。");
    }
    if (sigSnap.exists) {
      throw new HttpsError("already-exists", "この提案にはすでに署名済みです。");
    }

    const nextCount = (petSnap.data().signatureCount || 0) + 1;
    const nextStatus =
      nextCount >= (petSnap.data().targetCount || 50) && petSnap.data().status === "open"
        ? "threshold_reached"
        : petSnap.data().status;

    tx.set(sigRef, {
      userUid: uid,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
    tx.update(petitionRef, {
      signatureCount: nextCount,
      status: nextStatus,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });

  return { ok: true };
});

/**
 * 権限変更・Custom Claims付与（教職員・システム管理者専用 — 仕様書 7-4）
 */
exports.setUserRole = onCall({ region: "asia-northeast1" }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "ログインが必要です。");
  }
  const callerSnap = await db.doc(`users/${request.auth.uid}`).get();
  const callerRole = callerSnap.exists ? callerSnap.data().role : "";
  if (callerRole !== "teacher" && callerRole !== "admin") {
    throw new HttpsError("permission-denied", "権限変更は教職員またはシステム管理者のみ実行できます。");
  }

  const targetUid = String(request.data.targetUid || "");
  const newRole = String(request.data.role || "");
  const allowedRoles = callerRole === "admin"
    ? ["student", "officer", "teacher", "admin"]
    : ["student", "officer"];

  if (!targetUid || !allowedRoles.includes(newRole)) {
    throw new HttpsError("invalid-argument", "不正なユーザーIDまたは権限指定です。");
  }

  await admin.auth().setCustomUserClaims(targetUid, { role: newRole });
  await db.doc(`users/${targetUid}`).update({
    role: newRole,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
  await db.collection("auditLogs").add({
    actorUid: request.auth.uid,
    action: `権限を ${newRole} に変更`,
    targetType: "users",
    targetId: targetUid,
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { ok: true };
});
