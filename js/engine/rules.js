// 문항 상태 기계(learn_spec 3장). 한 번의 시도가 문항 진도를 어떻게 바꾸는지만 다룬다.
// 날짜는 전부 학습일 번호(정수)다.

// 단 → 더할 학습일 수. 4단은 숙달이라 정기 출제가 없다.
export const LADDER = { 1: 1, 2: 2, 3: 4 };
export const LEECH_AT = 3;

const BIT = { first: 1, correct: 2, clean: 4, peeked: 8, guessed: 16 };

export const STATUS_LABEL = {
  new: '새 문항',
  relearn: '오늘 다시',
  box1: '복습 1단',
  box2: '복습 2단',
  box3: '복습 3단',
  mastered: '숙달',
};

export function newItem(rev) {
  return {
    box: 0, // 0 = 아직 안 봄, 1·2·3 = 복습 단, 4 = 숙달
    dueDay: null,
    relearnPending: false,
    relearnAt: null, // '오늘 다시'가 된 시각. 다음 세션 맨 앞에 낼 순서를 정한다
    lastAttemptDay: null,
    firstDay: null,
    lapseDay: null,
    notCleanDay: null, // 마지막으로 깨끗하지 않았던 날(오늘 틀린 문항 · 최종 점검 · 워밍업 목록)
    lapses: 0,
    leech: false,
    seenCount: 0,
    wrongCount: 0,
    peekCount: 0,
    guessCount: 0,
    starred: false,
    doubt: false,
    rev: rev ?? 1,
    attempts: [],
  };
}

export function statusOf(item) {
  if (!item) return 'new';
  if (item.relearnPending) return 'relearn';
  if (item.box <= 0) return 'new';
  if (item.box >= 4) return 'mastered';
  return `box${item.box}`;
}

// 이 문항을 지금 내면 어떤 시도인가.
//   new      처음 보는 문항
//   review   예정된 복습의 그날 첫 시도
//   reask    오늘 깨끗하지 않아 다시 내는 것
//   practice 예정에 없는 연습(맞혀도 단을 올리지 않는다)
export function classify(item, today) {
  if (item.relearnPending) return 'reask';
  if (item.box === 0) return 'new';
  const due = item.box <= 3 && item.dueDay != null && item.dueDay <= today;
  if (due && item.lastAttemptDay !== today) return 'review';
  return 'practice';
}

// lapses는 '첫 노출 뒤로 깨끗하지 않았던 학습일 수'라서 하루에 한 번만, 첫 노출 날은 빼고 센다.
function addLapse(item, today) {
  if (item.firstDay === today || item.lapseDay === today) return;
  item.lapses += 1;
  item.lapseDay = today;
  if (item.lapses >= LEECH_AT) item.leech = true;
}

function setRelearn(item, ts) {
  if (!item.relearnPending) item.relearnAt = ts;
  item.relearnPending = true;
}

function promote(item, today) {
  // 자주 틀리는 문항은 맞혀도 단을 올리지 않고 시험 전날까지 매일 한 번 낸다.
  if (item.leech) {
    item.dueDay = today + 1;
    return;
  }
  if (item.box >= 3) {
    item.box = 4;
    item.dueDay = null;
    return;
  }
  item.box += 1;
  item.dueDay = today + LADDER[item.box];
}

function record(item, a) {
  const firstOfDay = item.lastAttemptDay !== a.today;
  item.seenCount += 1;
  if (!a.correct) item.wrongCount += 1;
  if (a.peeked) item.peekCount += 1;
  if (a.guessed) item.guessCount += 1;
  item.lastAttemptDay = a.today;
  if (!a.clean) item.notCleanDay = a.today;
  const bits =
    (firstOfDay ? BIT.first : 0) |
    (a.correct ? BIT.correct : 0) |
    (a.clean ? BIT.clean : 0) |
    (a.peeked ? BIT.peeked : 0) |
    (a.guessed ? BIT.guessed : 0);
  const ms = Number.isFinite(a.latencyMs) ? Math.max(0, Math.round(a.latencyMs)) : null;
  // [시각, 학습일, 모드, 종류, 비트, 고른 보기, 응답 ms, 보기 순서, 해설까지 본 ms]
  item.attempts.push([a.ts, a.today, a.mode, a.kind, bits, a.selectedId ?? null, ms, a.order ?? '', null]);
  return firstOfDay;
}

// 학습 세션의 시도 하나를 반영한다. kind는 classify()가 낸 값.
export function applyAttempt(item, a) {
  const firstExposure = item.seenCount === 0;
  const wasLeech = item.leech;
  const clean = a.correct && !a.peeked && !a.guessed;
  if (firstExposure) item.firstDay = a.today;

  if (a.kind === 'new') {
    if (clean) {
      item.box = 1;
      item.dueDay = a.today + LADDER[1];
    } else setRelearn(item, a.ts);
  } else if (a.kind === 'review') {
    if (clean) promote(item, a.today);
    else {
      addLapse(item, a.today);
      setRelearn(item, a.ts);
    }
  } else if (a.kind === 'reask') {
    if (clean) {
      item.relearnPending = false;
      item.relearnAt = null;
      item.box = 1;
      item.dueDay = a.today + LADDER[1];
    }
  } else if (!a.correct) {
    addLapse(item, a.today);
    setRelearn(item, a.ts);
  }

  const firstOfDay = record(item, { ...a, clean });
  return { clean, firstOfDay, firstExposure, becameLeech: !wasLeech && item.leech };
}

// 모의고사 채점(learn_spec 3.4). marked = '다시 보기' 표시.
// 안 답한 문항(selectedId 없음)은 시도로 치지 않는다. 점수에서는 오답이지만 문항 진도는 손대지 않는다(12-10 변경).
export function applyMockAttempt(item, a) {
  if (a.selectedId == null) return { clean: false, firstExposure: false, becameLeech: false };
  const firstExposure = item.seenCount === 0;
  const attemptedToday = item.lastAttemptDay === a.today;
  const wasLeech = item.leech;
  if (firstExposure) item.firstDay = a.today;

  if (a.correct) {
    // 표시했거나 오늘 이미 푼 문항은 날짜를 바꾼 인출이 아니므로 단을 올리지 않는다.
    if (!a.marked && !attemptedToday && !item.relearnPending) promote(item, a.today);
  } else {
    addLapse(item, a.today);
    item.box = 1;
    item.dueDay = a.today + LADDER[1];
  }

  const clean = a.correct && !a.marked;
  record(item, { ...a, kind: 'mock', clean, peeked: false, guessed: false });
  return { clean, firstExposure, becameLeech: !wasLeech && item.leech };
}

// 학습일이 바뀌면 못 끝낸 '오늘 다시' 문항은 1단으로 두고 새 날의 복습 대상으로 만든다.
export function rolloverItem(item, newDay) {
  if (!item.relearnPending) return false;
  item.relearnPending = false;
  item.relearnAt = null;
  item.box = 1;
  item.dueDay = newDay;
  return true;
}

// [찍었음]은 이미 반영한 정답을 되돌려야 해서, 답하기 직전 값을 떠 둔다.
const SCALARS = [
  'box', 'dueDay', 'relearnPending', 'relearnAt', 'lastAttemptDay', 'firstDay', 'lapseDay',
  'notCleanDay', 'lapses', 'leech', 'seenCount', 'wrongCount', 'peekCount', 'guessCount',
];

export function snapshot(item) {
  const s = {};
  for (const k of SCALARS) s[k] = item[k];
  return s;
}

export function restore(item, snap) {
  for (const k of SCALARS) if (k in snap) item[k] = snap[k];
}

export function readAttempt(a) {
  const bits = a[4] | 0;
  return {
    at: a[0],
    day: a[1],
    mode: a[2],
    kind: a[3],
    firstOfDay: !!(bits & BIT.first),
    correct: !!(bits & BIT.correct),
    clean: !!(bits & BIT.clean),
    peeked: !!(bits & BIT.peeked),
    guessed: !!(bits & BIT.guessed),
    selectedId: a[5],
    latencyMs: a[6],
    order: a[7],
    totalMs: a[8] ?? null,
  };
}

export function isValidAttempt(a) {
  return (
    Array.isArray(a) && a.length >= 8 && Number.isFinite(a[0]) && Number.isInteger(a[1]) &&
    typeof a[2] === 'string' && typeof a[3] === 'string' && Number.isInteger(a[4])
  );
}
