// 학습일 계산. 달력 날짜를 정수 '일 번호'로 다뤄 간격을 덧셈으로 센다.

const MS_DAY = 86400000;

// 새벽 4시 전에 푼 것은 전날 학습으로 친다(learn_spec 3.1).
export const DAY_START_HOUR = 4;

export function ymdToDayNum(y, m, d) {
  return Math.floor(Date.UTC(y, m - 1, d) / MS_DAY);
}

export function studyDayNum(date) {
  const t = new Date(date.getTime() - DAY_START_HOUR * 3600000);
  return ymdToDayNum(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

export function dayStr(n) {
  if (n == null || !Number.isFinite(n)) return null;
  return new Date(n * MS_DAY).toISOString().slice(0, 10);
}

export function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
  if (!m) return null;
  const n = ymdToDayNum(+m[1], +m[2], +m[3]);
  // 02-30처럼 달력에 없는 날짜는 다른 날로 굴러가므로 되돌려 비교해 거른다.
  return dayStr(n) === `${m[1]}-${m[2]}-${m[3]}` ? n : null;
}

// 'YYYY-MM-DDTHH:mm' (기기 현지 시각) → { day, text } | null
export function parseExamAt(s) {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(String(s ?? ''));
  if (!m) return null;
  const day = parseDay(m[1]);
  if (day == null || +m[2] > 23 || +m[3] > 59) return null;
  return { day, text: `${m[1]}T${m[2]}:${m[3]}` };
}

export function mmdd(n) {
  const s = dayStr(n);
  return s ? s.slice(5) : '';
}

export function weekdayKo(n) {
  return '일월화수목금토'[new Date(n * MS_DAY).getUTCDay()];
}
