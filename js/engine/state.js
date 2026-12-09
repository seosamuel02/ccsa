// 저장하는 상태의 모양, 기본값, 읽을 때의 검증, 내보내기 · 가져오기 글.

import { dayStr, parseDay, parseExamAt } from './days.js';
import { newItem, isValidAttempt, LEECH_AT } from './rules.js';

export const APP_ID = 'ccsa-memo';
export const STATE_VERSION = 1;
export const SESSION_SIZES = [10, 20, 30, 40];

export const DEFAULT_SETTINGS = Object.freeze({
  examAt: '2026-12-22T13:30',
  restDays: [],
  newCapPerDay: 45,
  sessionSize: 20,
  answerMode: 'instant',
  recallFirst: false,
  ui: {},
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const int = (v, lo, hi, dflt) => (Number.isInteger(v) && v >= lo && v <= hi ? v : dflt);
const dayOrNull = (v) => (Number.isInteger(v) && v > 0 && v < 100000 ? v : null);
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

export function freshState(ts, day) {
  return {
    app: APP_ID,
    v: STATE_VERSION,
    createdAt: ts,
    savedAt: ts,
    seq: 0,
    clock: { day, ts },
    startDay: null,
    settings: structuredClone(DEFAULT_SETTINGS),
    items: {},
    daily: {},
    timing: { new: [], review: [], reask: [], missNew: [], missReview: [] },
    session: null,
    lastSummary: null,
    mock: null,
    mocks: [],
    revChanges: [],
  };
}

// patch에서 아는 키와 맞는 값만 받아 새 설정을 만든다.
export function mergeSettings(current, patch) {
  const out = structuredClone({ ...DEFAULT_SETTINGS, ...current });
  if (!isObj(patch)) return out;
  if ('examAt' in patch) {
    const e = parseExamAt(patch.examAt);
    if (e) out.examAt = e.text;
  }
  if (Array.isArray(patch.restDays)) {
    const days = patch.restDays.map(parseDay).filter((d) => d != null);
    out.restDays = [...new Set(days)].sort((a, b) => a - b).map(dayStr);
  }
  if ('newCapPerDay' in patch) out.newCapPerDay = int(patch.newCapPerDay, 1, 500, out.newCapPerDay);
  if (SESSION_SIZES.includes(patch.sessionSize)) out.sessionSize = patch.sessionSize;
  if (patch.answerMode === 'instant' || patch.answerMode === 'confirm') out.answerMode = patch.answerMode;
  if (typeof patch.recallFirst === 'boolean') out.recallFirst = patch.recallFirst;
  if (isObj(patch.ui)) out.ui = { ...out.ui, ...structuredClone(patch.ui) };
  return out;
}

function cleanItem(raw, clockDay) {
  const it = newItem(raw.rev);
  it.box = int(raw.box, 0, 4, 0);
  it.dueDay = dayOrNull(raw.dueDay);
  it.relearnPending = raw.relearnPending === true;
  it.relearnAt = Number.isFinite(raw.relearnAt) ? raw.relearnAt : null;
  it.lastAttemptDay = dayOrNull(raw.lastAttemptDay);
  it.firstDay = dayOrNull(raw.firstDay);
  it.lapseDay = dayOrNull(raw.lapseDay);
  it.notCleanDay = dayOrNull(raw.notCleanDay);
  it.lapses = count(raw.lapses);
  it.leech = raw.leech === true || it.lapses >= LEECH_AT;
  it.seenCount = count(raw.seenCount);
  it.wrongCount = count(raw.wrongCount);
  it.peekCount = count(raw.peekCount);
  it.guessCount = count(raw.guessCount);
  it.starred = raw.starred === true;
  it.doubt = raw.doubt === true;
  it.attempts = Array.isArray(raw.attempts) ? raw.attempts.filter(isValidAttempt) : [];
  // 복습 단인데 날짜가 없으면 영영 안 나오므로 지금 바로 복습 대상으로 둔다.
  if (it.box >= 1 && it.box <= 3 && it.dueDay == null) it.dueDay = clockDay;
  if (it.box === 0 || it.box === 4) it.dueDay = null;
  if (it.relearnPending && it.relearnAt == null) it.relearnAt = 0;
  return it;
}

// 풀던 세션 · 모의고사는 모양이 조금이라도 어긋나면 버린다. 답한 것은 문항 쪽에 이미 반영돼 있어 잃는 것이 없다.
function cleanSession(raw) {
  if (!isObj(raw) || typeof raw.mode !== 'string' || !Number.isInteger(raw.day)) return null;
  if (![raw.queue, raw.reask, raw.results, raw.carried].every(Array.isArray)) return null;
  if (!isObj(raw.reaskCounts) || raw.endedAt != null) return null;
  if (![raw.planned, raw.doneMain, raw.shown].every(Number.isInteger)) return null;
  if (!raw.queue.every((k) => typeof k === 'string') || !raw.carried.every((k) => typeof k === 'string')) return null;
  if (!raw.reask.every((r) => isObj(r) && typeof r.key === 'string' && Number.isFinite(r.readyAt) && Number.isFinite(r.lastShown))) return null;
  const cur = raw.cur;
  if (cur != null) {
    if (!isObj(cur) || typeof cur.key !== 'string' || typeof cur.kind !== 'string' || typeof cur.order !== 'string') return null;
    if (cur.answered != null && (!isObj(cur.answered) || !isObj(cur.answered.before))) return null;
  }
  return raw;
}

function cleanMock(raw) {
  if (!isObj(raw) || !Array.isArray(raw.q) || raw.q.length === 0) return null;
  if (!Number.isFinite(raw.startedAt) || !Number.isFinite(raw.limitMs) || typeof raw.variant !== 'string') return null;
  const okRow = (x) =>
    isObj(x) && typeof x.key === 'string' && typeof x.order === 'string' && Number.isFinite(x.timeMs) &&
    (x.sel == null || typeof x.sel === 'string');
  if (!raw.q.every(okRow)) return null;
  if (raw.idx != null && !(Number.isInteger(raw.idx) && raw.idx >= 0 && raw.idx < raw.q.length)) return null;
  return raw;
}

const numbers = (arr, max) => (Array.isArray(arr) ? arr.filter(Number.isFinite).slice(-max) : []);

// 저장소나 가져오기에서 온 객체를 믿을 수 있는 상태로 바꾼다. 못 쓰겠으면 ok:false.
export function sanitizeState(raw, ts, day) {
  if (!isObj(raw) || !isObj(raw.items)) return { ok: false, error: 'bad-shape' };
  if (raw.app !== APP_ID) return { ok: false, error: 'not-ccsa' };
  if (!Number.isInteger(raw.v) || raw.v < 1) return { ok: false, error: 'bad-shape' };
  if (raw.v > STATE_VERSION) return { ok: false, error: 'bad-version' };

  const st = freshState(ts, day);
  st.createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : ts;
  st.seq = count(raw.seq);
  if (isObj(raw.clock)) {
    st.clock.day = dayOrNull(raw.clock.day) ?? day;
    st.clock.ts = Number.isFinite(raw.clock.ts) ? raw.clock.ts : ts;
  }
  st.startDay = dayOrNull(raw.startDay);
  st.settings = mergeSettings(DEFAULT_SETTINGS, raw.settings);
  for (const [key, item] of Object.entries(raw.items)) {
    if (isObj(item)) st.items[key] = cleanItem(item, st.clock.day);
  }
  if (isObj(raw.daily)) {
    for (const [k, v] of Object.entries(raw.daily)) {
      if (dayOrNull(+k) == null || !isObj(v)) continue;
      st.daily[k] = { goalMet: v.goalMet === true, bonusNew: count(v.bonusNew) };
    }
  }
  if (isObj(raw.timing)) {
    for (const k of Object.keys(st.timing)) st.timing[k] = numbers(raw.timing[k], 50);
  }
  st.session = cleanSession(raw.session);
  st.lastSummary = isObj(raw.lastSummary) ? raw.lastSummary : null;
  st.mock = cleanMock(raw.mock);
  st.mocks = Array.isArray(raw.mocks)
    ? raw.mocks.filter((m) => isObj(m) && typeof m.id === 'string' && Array.isArray(m.items))
    : [];
  st.revChanges = Array.isArray(raw.revChanges) ? raw.revChanges.filter(isObj) : [];
  return { ok: true, state: st };
}

export function exportObject(state, ts, questionCount) {
  // 풀던 세션 · 모의고사는 다른 기기에서 이어 갈 수 없으니 싣지 않는다('오늘 다시' 표시는 문항에 남아 있다).
  const copy = structuredClone({ ...state, session: null, mock: null, lastSummary: null });
  return {
    app: APP_ID,
    kind: 'export',
    v: STATE_VERSION,
    exportedAt: ts,
    day: dayStr(state.clock.day),
    questions: questionCount,
    state: copy,
  };
}

const IMPORT_MESSAGES = {
  empty: '붙여 넣은 내용이 비어 있습니다.',
  'not-json': '기록 글이 중간에 잘렸거나 바뀌었습니다. 전체를 다시 복사해 붙여 넣어 주세요.',
  'not-ccsa': '이 앱에서 내보낸 기록이 아닙니다.',
  'bad-version': '더 새 버전의 앱에서 내보낸 기록입니다. 앱을 먼저 새 버전으로 바꿔 주세요.',
  'bad-shape': '기록의 모양이 맞지 않아 가져올 수 없습니다.',
  'needs-async': '압축된 기록입니다. importStateAsync로 가져와야 합니다.',
};

export function importFailure(error) {
  return { ok: false, error, message: IMPORT_MESSAGES[error] || IMPORT_MESSAGES['bad-shape'] };
}

// 내보낸 글(JSON) → { ok, state, summary }
export function parseImport(text, ts, day) {
  const src = String(text ?? '').trim();
  if (!src) return importFailure('empty');
  let obj;
  try {
    obj = JSON.parse(src);
  } catch {
    return importFailure('not-json');
  }
  if (!isObj(obj)) return importFailure('bad-shape');
  if (obj.app !== APP_ID) return importFailure('not-ccsa');
  const raw = obj.kind === 'export' ? obj.state : obj;
  const res = sanitizeState(raw, ts, day);
  if (!res.ok) return importFailure(res.error);
  const items = Object.values(res.state.items);
  return {
    ok: true,
    state: res.state,
    summary: {
      exportedAt: Number.isFinite(obj.exportedAt) ? obj.exportedAt : null,
      day: dayStr(res.state.clock.day),
      items: items.filter((it) => it.seenCount > 0).length,
      attempts: items.reduce((n, it) => n + it.attempts.length, 0),
      mocks: res.state.mocks.length,
    },
  };
}
