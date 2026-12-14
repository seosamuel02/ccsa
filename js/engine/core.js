// 엔진 내부 공용부: 문항 · 상태 · 시계 · 저장. 다른 모듈은 이 core 객체 하나를 받아 쓴다.
// core.state는 가져오기 때 통째로 바뀌므로 모듈들은 값을 잡아 두지 말고 매번 core.state로 읽는다.

import { studyDayNum } from './days.js';
import { normalizeQuestions, intakeOrder } from './questions.js';
import { newItem, rolloverItem, LADDER } from './rules.js';
import { freshState, sanitizeState, stampOfState } from './state.js';
import { dayStatus } from './plan.js';
import { endSessionData } from './session.js';

const SAVE_MESSAGES = {
  quota: '저장 공간이 가득 차서 기록을 저장하지 못했습니다. 설정에서 기록을 내보내 두세요.',
  unavailable: '이 브라우저 설정에서는 기록을 저장할 수 없습니다.',
  stale: '다른 탭에서 기록이 바뀌었습니다. 이 탭을 새로 고쳐 주세요.',
  unknown: '기록을 저장하지 못했습니다.',
};

export function engineError(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}

function saveErrorCode(e) {
  const name = e && e.name;
  const code = e && e.code;
  if (code === 'stale') return 'stale';
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014) return 'quota';
  if (name === 'SecurityError' || name === 'InvalidStateError') return 'unavailable';
  return 'unknown';
}

const tuneInt = (v) => (Number.isInteger(v) && v >= 0 ? v : undefined);

export function createCore({ questions, store, now, random, onSaveStatus, onExternalChange, config } = {}) {
  if (!store || typeof store.load !== 'function' || typeof store.save !== 'function') {
    throw engineError('no-store', 'store.load · store.save가 필요합니다.');
  }
  const norm = normalizeQuestions(questions);
  if (norm.study.length === 0) throw engineError('bad-questions', '문항 데이터가 비어 있거나 형식이 맞지 않습니다.');
  const clock = typeof now === 'function' ? now : () => new Date();

  const core = {
    all: norm.all, // 전체 문항(찾아보기)
    qs: norm.study, // 학습 대상(중복 문항 제외)
    byKey: norm.byKey,
    topics: norm.topics,
    problems: norm.problems,
    intake: intakeOrder(norm.study, norm.topics),
    studyKeys: new Set(norm.study.map((q) => q.key)),
    state: null,
    day: 0,
    random: typeof random === 'function' ? random : Math.random,
    // 시험 · 모의 실행에서 값을 바꿔 보려고 받는다. 앱은 넘기지 않고 plan.js의 기본값을 쓴다.
    tuning: {
      frontloadExtra: tuneInt(config && config.frontloadExtra),
      frontloadDays: tuneInt(config && config.frontloadDays),
    },
    error: engineError,
    saveState: { ok: true, code: null, message: null },
    loadProblem: null,
    clockBack: false,
    clock,
    // 이 엔진(탭)의 표시. 저장할 때마다 기록에 적어, 같은 seq를 다른 탭이 썼는지도 가릴 수 있게 한다.
    writer: `${Date.now().toString(36)}${Math.floor(Math.random() * 0x7fffffff).toString(36)}`,
    // stamp = 이 엔진이 마지막으로 읽었거나 저장에 성공한 기록의 판 표시.
    // issued = 쓰려고 낸 판 표시들(비동기 저장소에서 아직 끝나지 않은 쓰기를 내 것으로 알아보려고 둔다).
    // 저장소의 판 표시가 어느 쪽도 아니면 밖에서(다른 탭) 기록이 바뀐 것이다 → stale
    sync: { stamp: null, issued: [], stale: false, told: false },
  };

  // 저장소에 지금 들어 있는 기록의 판 표시. 어댑터에 stamp()가 없으면 통째로 읽어서 만든다.
  function storedStamp() {
    if (typeof store.stamp === 'function') return store.stamp();
    return stampOfState(store.load());
  }

  // 밖에서 바뀌었는지 본다. 한 번 바뀐 것으로 판정되면 이 엔진은 더는 저장하지 않는다(다른 탭의 기록이 정본).
  core.checkOutside = () => {
    if (core.sync.stale) return true;
    let stored;
    try {
      stored = storedStamp();
    } catch {
      return false; // 읽지 못하면 판단하지 않는다(쓰기에서 실패로 드러난다)
    }
    // 저장소가 통째로 비어 있으면(브라우저가 지웠거나 방금 비워진 경우) 막지 않는다.
    // 이때는 메모리의 기록이 하나 남은 사본일 수 있어, 다시 써 넣는 쪽이 안전하다.
    if (stored == null) return false;
    if (stored !== core.sync.stamp && !core.sync.issued.includes(stored)) core.sync.stale = true;
    return core.sync.stale;
  };

  // 기록에 찍는 시각은 뒤로 가지 않게 한다(기기 시계가 거꾸로 가도 순서와 경과 시간이 깨지지 않게).
  core.ts = () => {
    const t = clock().getTime();
    if (t > core.state.clock.ts) core.state.clock.ts = t;
    return core.state.clock.ts;
  };

  core.item = (key) => {
    let it = core.state.items[key];
    if (!it) {
      const q = core.byKey.get(key);
      it = core.state.items[key] = newItem(q ? q.rev : 1);
    }
    return it;
  };

  core.topicLabel = (id) => {
    const t = core.topics.get(id);
    return { topicKo: t ? t.ko : id, topicEn: t ? t.en : id };
  };
  core.topicOf = (q) => ({ topic: q.topic, ...core.topicLabel(q.topic) });
  core.similarOf = (q) =>
    q.similar.map((k) => {
      const s = core.byKey.get(k);
      return { qid: s.id, stemEn: s.stemEn, confusable: q.confusable.includes(k) };
    });

  function setSaveResult(err) {
    const code = err ? saveErrorCode(err) : null;
    const next = { ok: !err, code, message: err ? SAVE_MESSAGES[code] : null };
    const changed = next.ok !== core.saveState.ok || next.code !== core.saveState.code;
    core.saveState = next;
    if (changed && typeof onSaveStatus === 'function') {
      try {
        onSaveStatus({ ...next });
      } catch {
        // 화면 쪽 콜백이 던져도 학습은 계속한다.
      }
    }
  }

  function refuseStale() {
    setSaveResult({ code: 'stale' });
    if (!core.sync.told && typeof onExternalChange === 'function') {
      core.sync.told = true;
      try {
        onExternalChange();
      } catch {
        // 화면 쪽 콜백이 던져도 학습은 계속한다.
      }
    }
  }

  // 저장이 실패해도 던지지 않는다. 메모리의 상태로 계속 돌고, 실패는 saveState와 콜백으로 알린다.
  // 저장 직전에 저장소의 판 표시를 견줘, 다른 탭이 그사이 쓴 기록이면 덮어쓰지 않는다.
  core.save = () => {
    const st = core.state;
    if (core.checkOutside()) {
      refuseStale();
      return false;
    }
    st.seq += 1;
    st.savedAt = st.clock.ts;
    st.writer = core.writer;
    const stamp = stampOfState(st);
    core.sync.issued.push(stamp);
    if (core.sync.issued.length > 16) core.sync.issued.shift();
    const saved = () => {
      core.sync.stamp = stamp;
      setSaveResult(null);
    };
    try {
      const r = store.save(st);
      if (r && typeof r.then === 'function') r.then(saved, (e) => setSaveResult(e || new Error('save')));
      else saved();
      return true;
    } catch (e) {
      setSaveResult(e || new Error('save'));
      return false;
    }
  };

  // 학습일을 지금 시각에 맞춘다. 날짜는 앞으로만 간다.
  // 바뀌었으면 못 끝낸 '오늘 다시'를 새 날의 1단 복습으로 넘기고 풀던 세션을 닫는다.
  // keep = 지금 답을 받고 있는 세션. 날짜가 바뀌어도 그 카드 한 장까지는 열어 둔다(session.js answer).
  core.tick = (keep) => {
    const date = clock();
    const st = core.state;
    const deviceDay = studyDayNum(date);
    const t = date.getTime();
    if (t > st.clock.ts) st.clock.ts = t;
    core.clockBack = deviceDay < st.clock.day;
    let changed = false;
    if (deviceDay > st.clock.day) {
      for (const it of Object.values(st.items)) rolloverItem(it, deviceDay);
      st.clock.day = deviceDay;
      // 기기 연동: '오늘 다시'를 넘긴 학습일(앱을 연 날)을 적어 둔다. 합칠 때 넘긴 날을 똑같이 맞추려고 쓴다(merge.js).
      (st.openDays ||= []).push(deviceDay);
      if (st.openDays.length > 400) st.openDays.splice(0, st.openDays.length - 400);
      changed = true;
    }
    core.day = st.clock.day;
    // 전날 시작한 세션은 닫는다(날짜가 바뀐 뒤 마지막 한 장을 받은 세션도 다음 tick에서 여기로 온다).
    if (st.session && st.session !== keep && st.session.day !== st.clock.day) {
      endSessionData(core, st.session, 'day-changed');
      changed = true;
    }
    if (changed) core.save();
    return core.day;
  };

  // 답한 뒤마다: 첫 학습일을 적고, 오늘 목표를 채웠으면 적어 둔다(달력은 지난 날의 남은 양을 다시 알 수 없다).
  core.afterAttempt = () => {
    const st = core.state;
    const day = core.day;
    if (st.startDay == null || day < st.startDay) st.startDay = day;
    if (dayStatus(core).goalMet) (st.daily[day] ||= { goalMet: false, bonusNew: 0 }).goalMet = true;
  };

  // 저장된 rev와 문항의 rev가 다르면(정답이 바뀐 문항) 그 문항을 새 문항으로 되돌리고 알림 목록에 올린다.
  core.reconcileRevs = () => {
    const st = core.state;
    let changed = false;
    for (const q of core.all) {
      const it = st.items[q.key];
      if (!it || String(it.rev) === String(q.rev)) continue;
      const touched = it.seenCount > 0 || it.box > 0 || it.relearnPending;
      const fresh = newItem(q.rev);
      fresh.starred = it.starred;
      fresh.doubt = it.doubt;
      st.items[q.key] = fresh;
      changed = true;
      if (touched) {
        st.revChanges = st.revChanges.filter((c) => c.key !== q.key);
        st.revChanges.push({ key: q.key, fromRev: it.rev, toRev: q.rev, day: st.clock.day });
      }
    }
    // 풀던 세션이 옛 문항 상태를 들고 있을 수 있으니 닫는다(답한 것은 문항에 이미 반영돼 있다).
    if (changed && st.session) endSessionData(core, st.session, 'discarded');
    // 데이터에서 빠진 문항은 풀던 모의고사에서도 뺀다(줄 번호가 밀리므로 보고 있던 위치는 잊는다).
    if (st.mock && st.mock.q.some((row) => !core.studyKeys.has(row.key))) {
      st.mock.q = st.mock.q.filter((row) => core.studyKeys.has(row.key));
      st.mock.idx = null;
      st.mock.at = null;
      if (st.mock.q.length === 0) st.mock = null;
      changed = true;
    }
    return changed;
  };

  // 기기 날짜를 믿고 다시 맞춘다. 날짜를 미래로 잘못 맞췄다가 되돌린 경우의 탈출구.
  core.resync = () => {
    const date = clock();
    const st = core.state;
    const deviceDay = studyDayNum(date);
    const t = date.getTime();
    const ahead = st.clock.ts - t; // 기록 시각이 앞서 있던 만큼
    if (deviceDay < st.clock.day) {
      // 미래 날짜로 찍힌 기록을 오늘로 당긴다. 안 그러면 '오늘 이미 풀었음'과 먼 복습일이 남는다.
      const pull = (v) => (v != null && v > deviceDay ? deviceDay : v);
      for (const it of Object.values(st.items)) {
        it.lastAttemptDay = pull(it.lastAttemptDay);
        it.firstDay = pull(it.firstDay);
        it.lapseDay = pull(it.lapseDay);
        it.notCleanDay = pull(it.notCleanDay);
        if (it.dueDay != null && LADDER[it.box] && it.dueDay > deviceDay + LADDER[it.box]) {
          it.dueDay = deviceDay + LADDER[it.box];
        }
        for (const a of it.attempts) {
          if (a[1] > deviceDay) a[1] = deviceDay;
          if (a[0] > t) {
            // 처음 찍힌 시각은 9번에 남긴다(기기 연동이 같은 시도를 알아보게).
            if (!Number.isFinite(a[9])) a[9] = a[0];
            a[0] = t;
          }
        }
      }
      for (const k of Object.keys(st.daily)) {
        if (+k <= deviceDay) continue;
        if (st.daily[k].goalMet) (st.daily[deviceDay] ||= { goalMet: false, bonusNew: 0 }).goalMet = true;
        delete st.daily[k];
      }
      if (st.startDay != null && st.startDay > deviceDay) st.startDay = deviceDay;
      if (Array.isArray(st.openDays)) st.openDays = st.openDays.filter((d) => d <= deviceDay);
      if (st.session) endSessionData(core, st.session, 'discarded');
    }
    if (st.mock && ahead > 0) st.mock.startedAt -= ahead;
    st.clock = { day: deviceDay, ts: t };
    core.tick();
    core.save();
  };

  let needsResave = false;

  function loadState() {
    const date = clock();
    const ts = date.getTime();
    const day = studyDayNum(date);
    let raw = null;
    try {
      raw = store.load();
    } catch {
      core.loadProblem = 'corrupt';
    }
    if (store.problem) core.loadProblem = store.problem;
    if (raw != null) {
      const res = sanitizeState(raw, ts, day);
      if (res.ok) {
        needsResave = res.cleaned === true;
        return res.state;
      }
      // 못 쓰는 기록을 덮어쓰기 전에 따로 남겨 달라고 한다.
      try {
        if (typeof store.keepCorrupt === 'function') store.keepCorrupt();
      } catch {
        // 남기지 못해도 앱은 연다.
      }
      core.loadProblem = res.error === 'bad-version' ? 'newer-version' : 'corrupt';
    }
    return freshState(ts, day);
  }

  core.state = loadState();
  try {
    core.sync.stamp = storedStamp();
  } catch {
    core.sync.stamp = null;
  }
  // 저장 공간이 가득 찬 채로 열렸으면(읽기만 됨) 처음부터 저장 실패로 알린다.
  if (store.status === 'full') core.saveState = { ok: false, code: 'quota', message: SAVE_MESSAGES.quota };
  core.day = core.state.clock.day;
  const revChanged = core.reconcileRevs();
  core.tick();
  // 정답이 바뀐 문항을 되돌렸거나, 옛 판이 남긴 문항 글을 걸러 냈으면 곧바로 저장소에도 반영한다.
  if (revChanged || needsResave) core.save();
  return core;
}
