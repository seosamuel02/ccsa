// 모의고사(learn_spec 10장): 문항 구성, 타이머, 채점과 일정 반영.
// 진행 중인 모의고사는 state.mock에, 끝난 결과는 state.mocks에 들어간다.

import { dayStr } from './days.js';
import { applyMockAttempt } from './rules.js';
import { makeOrder, encodeOrder, decodeOrder, shuffleArray } from './shuffle.js';
import { optionsInOrder } from './questions.js';

const FULL = 100;
const MINI = 50;
const MS_PER_QUESTION = 63000; // 105분 ÷ 100문항
export const PASS_PCT = 70;
export const TARGET_PCT = 90;
export const VARIANTS = ['A', 'B', 'mini'];

export function mockNote(core) {
  return `이 점수는 문제집 ${core.all.length}문항 안에서의 점수입니다. 실제 시험에는 처음 보는 문제가 섞입니다.`;
}

const seenKeys = (core) => core.qs.filter((q) => (core.state.items[q.key]?.seenCount || 0) > 0).map((q) => q.key);

// 주제 비율대로 n개를 무작위로 뽑는다(나머지는 소수 부분이 큰 주제부터).
function stratified(core, keys, n) {
  if (keys.length <= n) return keys.slice();
  const groups = new Map();
  for (const k of keys) {
    const t = core.byKey.get(k).topic;
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(k);
  }
  const parts = [...groups.values()].map((g) => {
    const exact = (g.length * n) / keys.length;
    return { g, take: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let left = n - parts.reduce((s, p) => s + p.take, 0);
  for (const p of parts.slice().sort((a, b) => b.frac - a.frac)) {
    if (left <= 0) break;
    if (p.take < p.g.length) {
      p.take += 1;
      left -= 1;
    }
  }
  return parts.flatMap((p) => shuffleArray(p.g, core.random).slice(0, p.take));
}

// 아직 안 본 문항은 모의고사에 넣지 않는다(첫 노출은 해설이 바로 나오는 일반 세션에서).
export function composeMock(core, variant) {
  const seen = seenKeys(core);
  if (variant === 'mini') return stratified(core, seen, MINI);
  const lastA = core.state.mocks.filter((m) => m.variant === 'A').at(-1);
  if (variant === 'A' || !lastA) return stratified(core, seen, FULL);

  // B = A에 안 나온 문항 + A에서 틀렸거나 표시한 문항(모자라면 A에서 오래 걸린 순).
  const inA = new Set(lastA.items.map((i) => i.key));
  const fresh = seen.filter((k) => !inA.has(k));
  if (fresh.length >= FULL) return stratified(core, fresh, FULL);
  const fromA = lastA.items.filter((i) => core.studyKeys.has(i.key));
  const slowFirst = (x, y) => y.timeMs - x.timeMs;
  const refill = [
    ...fromA.filter((i) => !i.correct),
    ...fromA.filter((i) => i.correct && i.marked),
    ...fromA.filter((i) => i.correct && !i.marked).sort(slowFirst),
  ];
  return [...fresh, ...refill.slice(0, FULL - fresh.length).map((i) => i.key)];
}

export function mockPlan(core, variant) {
  const total = composeMock(core, variant).length;
  const studied = seenKeys(core).length;
  return {
    variant,
    total,
    limitMs: total * MS_PER_QUESTION,
    unseen: core.qs.length - studied,
    ready: total > 0,
    hasA: core.state.mocks.some((m) => m.variant === 'A'),
  };
}

export function startMockData(core, variant) {
  const keys = shuffleArray(composeMock(core, variant), core.random);
  if (keys.length === 0) return null;
  const ts = core.ts();
  return {
    id: `m${ts.toString(36)}${Math.floor(core.random() * 46656).toString(36)}`,
    variant,
    startedAt: ts,
    limitMs: keys.length * MS_PER_QUESTION,
    idx: null, // 지금 보고 있는 문항
    at: null, // 그 문항을 보기 시작한 시각
    q: keys.map((key) => ({
      key,
      order: encodeOrder(makeOrder(core.byKey.get(key), core.random, null)),
      sel: null,
      marked: false,
      timeMs: 0,
      firstAt: null, // 처음 답을 고른 시점(시작부터 지난 ms)
    })),
  };
}

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}

// 저장된 결과(문항은 key) → 화면에 주는 결과(문항은 qid)
export function resultView(core, r, full = true) {
  const idOf = (key) => core.byKey.get(key)?.id ?? key;
  const base = {
    id: r.id,
    variant: r.variant,
    day: dayStr(r.day),
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    durationMs: r.durationMs,
    limitMs: r.limitMs,
    timedOut: r.timedOut,
    total: r.total,
    correct: r.correct,
    pct: r.pct,
    passPct: PASS_PCT,
    targetPct: TARGET_PCT,
    unanswered: r.unanswered,
  };
  if (!full) return base;
  return {
    ...base,
    medianMs: r.medianMs,
    checkpoints: r.checkpoints.map((c) => ({ ...c })),
    byTopic: r.byTopic.map((t) => ({ ...t, ...core.topicLabel(t.topic) })),
    items: r.items.map((i, index) => ({
      index,
      qid: idOf(i.key),
      selectedId: i.sel,
      correctId: i.correctId,
      correct: i.correct,
      marked: i.marked,
      timeMs: i.timeMs,
    })),
    wrong: r.wrong.map(idOf),
    marked: r.marked.map(idOf),
    note: mockNote(core),
  };
}

export function openMock(core, data) {
  const live = () => core.state.mock === data;
  const endsAt = data.startedAt + data.limitMs;
  const clock = () => Math.min(core.ts(), endsAt); // 시간이 끝난 뒤의 체류는 세지 않는다

  function settleTime() {
    const now = clock();
    if (data.idx != null && data.at != null) data.q[data.idx].timeMs += Math.max(0, now - data.at);
    data.at = now;
  }

  function check(i) {
    if (!Number.isInteger(i) || i < 0 || i >= data.q.length) throw core.error('bad-index', `없는 문항 번호: ${i}`);
  }

  function view(i) {
    const row = data.q[i];
    const q = core.byKey.get(row.key);
    return {
      index: i,
      qid: q.id,
      stemEn: q.stemEn,
      options: optionsInOrder(q, decodeOrder(row.order)).map((o) => ({ id: o.id, textEn: o.textEn })),
      selectedId: row.sel,
      marked: row.marked,
    };
  }

  function submit() {
    if (!live()) return null;
    settleTime();
    core.tick(); // 채점은 제출한 학습일 기준
    const day = core.day;
    const ts = core.ts();
    const endedAt = Math.min(ts, endsAt);
    const mode = `mock${data.variant === 'mini' ? 'Mini' : data.variant}`;
    const perTopic = new Map();
    const items = [];
    for (const row of data.q) {
      const q = core.byKey.get(row.key);
      if (!q || !core.studyKeys.has(row.key)) continue;
      const correct = row.sel != null && row.sel === q.correctId;
      // 안 답한 문항은 점수 · 오답 목록에서는 오답이지만 문항 진도(복습 일정)는 그대로 둔다(rules.js applyMockAttempt).
      applyMockAttempt(core.item(row.key), {
        mode,
        correct,
        marked: row.marked,
        selectedId: row.sel,
        latencyMs: row.timeMs,
        order: row.order,
        ts,
        today: day,
      });
      const t = perTopic.get(q.topic) || { topic: q.topic, total: 0, correct: 0 };
      t.total += 1;
      if (correct) t.correct += 1;
      perTopic.set(q.topic, t);
      items.push({ key: row.key, sel: row.sel, correctId: q.correctId, correct, marked: row.marked, timeMs: row.timeMs, firstAt: row.firstAt });
    }
    const total = items.length;
    const right = items.filter((i) => i.correct).length;
    const result = {
      id: data.id,
      variant: data.variant,
      day,
      startedAt: data.startedAt,
      endedAt,
      durationMs: endedAt - data.startedAt,
      limitMs: data.limitMs,
      timedOut: ts >= endsAt,
      total,
      correct: right,
      pct: total ? Math.round((right / total) * 1000) / 10 : 0,
      unanswered: items.filter((i) => i.sel == null).length,
      medianMs: median(items.map((i) => i.timeMs).filter((ms) => ms > 0)),
      // 25 · 50 · 75% 지점 문항에 처음 답한 시각(시작부터 지난 ms). 안 풀었으면 null
      checkpoints: [25, 50, 75].map((p) => {
        const at = Math.max(1, Math.round((total * p) / 100));
        return { at, elapsedMs: items[at - 1] ? items[at - 1].firstAt : null };
      }),
      byTopic: [...core.topics.keys()]
        .filter((id) => perTopic.has(id))
        .map((id) => {
          const t = perTopic.get(id);
          return { ...t, rate: t.correct / t.total };
        }),
      items: items.map(({ firstAt, ...rest }) => rest),
      wrong: items.filter((i) => !i.correct).map((i) => i.key),
      marked: items.filter((i) => i.marked).map((i) => i.key),
    };
    core.state.mocks.push(result);
    core.state.mock = null;
    core.afterAttempt();
    core.save();
    return resultView(core, result);
  }

  return {
    info: () => ({
      id: data.id,
      variant: data.variant,
      total: data.q.length,
      limitMs: data.limitMs,
      startedAt: data.startedAt,
      endsAt,
      index: data.idx,
    }),
    remainingMs: () => (live() ? Math.max(0, endsAt - core.ts()) : 0),
    goto(i) {
      if (!live()) return null;
      check(i);
      settleTime();
      data.idx = i;
      core.save();
      return view(i);
    },
    question(i) {
      check(i);
      return view(i);
    },
    select(i, optionId) {
      if (!live()) return null;
      check(i);
      const row = data.q[i];
      // 시간이 끝난 뒤에는 답을 바꿀 수 없다.
      if (core.ts() >= endsAt) return view(i);
      const q = core.byKey.get(row.key);
      const id = optionId == null ? null : String(optionId);
      if (id != null && !q.options.some((o) => o.id === id)) throw core.error('bad-option', `보기에 없는 값: ${optionId}`);
      row.sel = id;
      if (id != null && row.firstAt == null) row.firstAt = clock() - data.startedAt;
      core.save();
      return view(i);
    },
    mark(i, on) {
      if (!live()) return null;
      check(i);
      data.q[i].marked = on === undefined ? !data.q[i].marked : !!on;
      core.save();
      return view(i);
    },
    overview: () => data.q.map((row, index) => ({ index, answered: row.sel != null, marked: row.marked })),
    unanswered: () => data.q.flatMap((row, i) => (row.sel == null ? [i] : [])),
    marked: () => data.q.flatMap((row, i) => (row.marked ? [i] : [])),
    submit,
  };
}
