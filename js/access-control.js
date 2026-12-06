const ROLE_LABELS = { officer: '生徒会', teacher: '教職員', admin: '管理者' };

function tokyoDateParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const value = (type) => parts.find(part => part.type === type)?.value || '00';
  const dateKey = `${value('year')}-${value('month')}-${value('day')}`;
  const currentMinutes = Number(value('hour')) * 60 + Number(value('minute'));
  const weekday = new Date(`${dateKey}T12:00:00+09:00`).getUTCDay();
  return { dateKey, currentMinutes, weekday };
}

function timeToMinutes(value, fallback) {
  const [hours, minutes] = String(value || fallback).split(':').map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    const [fallbackHours, fallbackMinutes] = fallback.split(':').map(Number);
    return fallbackHours * 60 + fallbackMinutes;
  }
  return hours * 60 + minutes;
}

export function evaluateAccessPolicy(schedule = {}, role = 'guest', date = new Date()) {
  const config = schedule || {};
  if (['officer', 'teacher', 'admin'].includes(role)) {
    return { allowed: true, restricted: false, reason: `${ROLE_LABELS[role]}権限により制限対象外です。`, mode: config.mode || 'all_student_pages' };
  }
  if (config.enabled === false || config.emergencyOverride === true) {
    return { allowed: true, restricted: false, reason: config.overrideReason || '現在、時間帯制限は適用されていません。', mode: config.mode || 'all_student_pages' };
  }

  const { currentMinutes, weekday } = tokyoDateParts(date);
  if (config.weekdaysOnly !== false && (weekday === 0 || weekday === 6)) {
    return { allowed: true, restricted: false, reason: '休日のため利用可能です。', mode: config.mode || 'all_student_pages' };
  }

  const morning = timeToMinutes(config.morningStart, '08:15');
  const lunchStart = timeToMinutes(config.lunchStart, '13:15');
  const lunchEnd = timeToMinutes(config.lunchEnd, '13:55');
  const afterSchool = timeToMinutes(config.afterSchoolStart, '16:00');
  const allowed = currentMinutes < morning
    || (currentMinutes >= lunchStart && currentMinutes < lunchEnd)
    || currentMinutes >= afterSchool;
  const reason = allowed
    ? '現在は利用可能な時間帯です。'
    : `現在は授業時間帯のため、一般生徒のアクセスを制限しています。昼休み（${config.lunchStart || '13:15'}〜${config.lunchEnd || '13:55'}）または放課後（${config.afterSchoolStart || '16:00'}以降）にご利用ください。`;
  return { allowed, restricted: !allowed, reason, mode: config.mode || 'all_student_pages' };
}
