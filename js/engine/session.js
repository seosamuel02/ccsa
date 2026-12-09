// 학습 세션: 예정 문항 대기열과 같은 세션 재출제 대기열(learn_spec 4.2 · 4.3 · 5장).
// 세션 데이터(data)는 state.session에 그대로 들어가 답할 때마다 저장된다.

import { dayStr } from './days.js';
import { classify, applyAttempt, snapshot, restore, statusOf, STATUS_LABEL } from './rules.js';
import { makeOrder, encodeOrder, decodeOrder } from './shuffle.js';
import { optionsInOrder } from './questions.js';
import { dayStatus, estimateMinutes } from './plan.js';

const REASK_GAP = 8; // 틀린 문항은 다른 문항 8개가 지나간 뒤에 다시 낸다
const END_GAP = 3; // 예정 문항이 끝난 뒤에는 3개 이상 지난 것만 낸다(방금 본 해설을 되뇌는 것을 막음)
const REASK_MAX = 3; // 한 세션에서 같은 문항을 다시 내는 횟수 상한
const FAST_MS = 3000;
const CARD_MS_CAP = 5 * 60000; // 화면을 켜 둔 채 자리를 뜬 시간이 예상 시간에 섞이지 않게
const KEEP_SAMPLES = 50;

export function newSessionData(core, { mode, size, topic, mockId, queue }) {
  const ts = core.ts();
  return {
    id: `s${ts.toString(36)}${Math.floor(core.random() * 46656).toString(36)}`,
    mode,
    topic: topic ?? null,
    mockId: mockId ?? null,
    size,
    day: core.day,
    startedAt: ts,
    endedAt: null,
    endedBy: null,
    queue, // 아직 안 낸 예정 문항
    planned: queue.length,
    doneMain: 0,
    shown: 0, // 지금까지 낸 카드 수(재출제 포함)
    reask: [], // { key, readyAt, lastShown } 틀린 순서대로
    reaskCounts: {},
    carried: [], // 이 세션에서 못 끝내 다음 세션 맨 앞으로 넘긴 문항
    cur: null,
    results: [],
  };
}

function pickNext(s) {
  // 1) 대기가 끝난 재출제 문항(가장 오래된 것부터) 2) 예정 문항 3) 남은 재출제 문항
  let i = s.reask.findIndex((r) => r.readyAt <= s.shown);
  if (i < 0 && s.queue.length) return { key: s.queue.shift(), main: true };
  if (i < 0) i = s.reask.findIndex((r) => s.shown - r.lastShown >= END_GAP);
  if (i < 0) return null;
  const [r] = s.reask.splice(i, 1);
  return { key: r.key, main: false };
}

// 세션 데이터만으로 만드는 요약(끝난 뒤에도 값이 변하지 않는 부분). 이 모양 그대로 저장되므로
// 문항 글은 넣지 않고 번호만 둔다. 화면에 줄 때 withRemaining이 메모리의 문항에서 글을 채운다.
export function summarizeStatic(core, data) {
  const of = (kind) => data.results.filter((r) => r.kind === kind);
  const review = of('review');
  const fresh = of('new');
  const practice = of('practice');
  const wrong = [];
  const seen = new Set();
  for (const r of data.results) {
    if (r.clean || seen.has(r.key)) continue;
    seen.add(r.key);
    const q = core.byKey.get(r.key);
    if (q) wrong.push({ qid: q.id, kind: r.kind });
  }
  return {
    mode: data.mode,
    startedAt: data.startedAt,
    endedAt: data.endedAt,
    ended: data.endedAt != null,
    endedBy: data.endedBy,
    reviewFirst: { correct: review.filter((r) => r.clean).length, total: review.length },
    newCount: fresh.length,
    newClean: fresh.filter((r) => r.clean).length,
    relearned: of('reask').filter((r) => r.clean).length,
    carried: new Set([...data.carried, ...data.reask.map((r) => r.key)]).size,
    practice: { correct: practice.filter((r) => r.correct).length, total: practice.length },
    wrong,
  };
}

export function withRemaining(core, summary) {
  const { due, main, goalMet } = dayStatus(core);
  const wrong = [];
  for (const w of summary.wrong || []) {
    const q = core.byKey.get(String(w.qid));
    if (q) wrong.push({ qid: q.id, stemEn: q.stemEn, kind: w.kind });
  }
  return {
    ...summary,
    wrong,
    remaining: { ...due, estMinutes: estimateMinutes(core.state, due) },
    main: { ...main },
    goalMet,
  };
}

// 세션을 닫는다. 다시 못 낸 문항은 '오늘 다시'로 남아 다음 세션 맨 앞에 나온다.
export function endSessionData(core, data, reason) {
  if (data.endedAt != null) return;
  for (const r of data.reask) if (!data.carried.includes(r.key)) data.carried.push(r.key);
  data.reask = [];
  data.cur = null;
  data.endedAt = core.ts();
  data.endedBy = reason;
  core.state.lastSummary = summarizeStatic(core, data);
  if (core.state.session === data) core.state.session = null;
}

export function openSession(core, data) {
  const live = () => core.state.session === data && data.endedAt == null;

  function closeCard(cur) {
    // 카드 한 장에 쓴 시간(해설 읽기 포함)을 모아 예상 시간 계산에 쓴다.
    const a = cur.answered;
    const totalMs = Math.min(Math.max(0, core.ts() - cur.at), CARD_MS_CAP);
    const item = core.state.items[cur.key];
    const last = item && item.attempts.at(-1);
    if (last && last[0] === a.at) last[8] = totalMs;
    const t = core.state.timing;
    const push = (name, v) => {
      t[name].push(v);
      if (t[name].length > KEEP_SAMPLES) t[name].splice(0, t[name].length - KEEP_SAMPLES);
    };
    if (cur.kind === 'new') {
      push('new', totalMs);
      push('missNew', a.clean ? 0 : 1);
    } else if (cur.kind === 'review') {
      push('review', totalMs);
      push('missReview', a.clean ? 0 : 1);
    } else if (cur.kind === 'reask') push('reask', totalMs);
  }

  function advance() {
    for (;;) {
      const pick = pickNext(data);
      if (!pick) {
        endSessionData(core, data, 'done');
        return null;
      }
      const q = core.byKey.get(pick.key);
      // 저장해 둔 세션을 이어 가는데 그사이 데이터에서 빠진 문항이면 건너뛴다.
      if (!q || !core.studyKeys.has(pick.key)) {
        if (pick.main) data.planned -= 1;
        continue;
      }
      const item = core.item(pick.key);
      const kind = classify(item, data.day);
      if (!pick.main && kind !== 'reask') continue;
      data.shown += 1;
      if (!pick.main) data.reaskCounts[pick.key] = (data.reaskCounts[pick.key] || 0) + 1;
      const last = item.attempts.at(-1);
      data.cur = {
        key: pick.key,
        kind,
        main: pick.main,
        status: statusOf(item),
        order: encodeOrder(makeOrder(q, core.random, last ? last[7] : null)),
        peeked: false,
        at: core.ts(),
        answered: null,
        resultAt: null,
        queued: false,
      };
      return data.cur;
    }
  }

  // 채점 뒤 세션 쪽 장부를 맞춘다. [찍었음]으로 같은 카드를 다시 채점할 때도 부른다.
  function settle(cur, item) {
    const a = cur.answered;
    const entry = { key: cur.key, kind: cur.kind, main: cur.main, correct: a.correct, clean: a.clean };
    if (cur.resultAt == null) {
      cur.resultAt = data.results.length;
      data.results.push(entry);
      if (cur.main) data.doneMain += 1;
    } else data.results[cur.resultAt] = entry;

    if (item.relearnPending && !cur.queued) {
      cur.queued = true;
      if ((data.reaskCounts[cur.key] || 0) >= REASK_MAX) data.carried.push(cur.key);
      else data.reask.push({ key: cur.key, readyAt: data.shown + REASK_GAP, lastShown: data.shown });
    }
  }

  // 예정 문항을 푼 순서대로: ok 깨끗한 정답 · mid 맞혔지만 깨끗하지 않음 · no 오답.
  // 옛 판에서 풀던 세션에는 예정 문항 표시가 없어 가릴 수 없으므로 done(결과 모름)으로 준다.
  function cells() {
    if (data.results.some((r) => typeof r.main !== 'boolean')) return Array(data.doneMain).fill('done');
    return data.results.filter((r) => r.main).map((r) => (r.clean ? 'ok' : r.correct ? 'mid' : 'no'));
  }

  function progress() {
    const mainLeft = data.queue.length > 0 || (data.cur != null && data.cur.main);
    return {
      done: data.doneMain,
      total: data.planned,
      shown: data.shown,
      reaskLeft: data.reask.length,
      phase: mainLeft || data.endedAt != null ? 'main' : 'reask',
      cells: cells(),
    };
  }

  function cardView() {
    const cur = data.cur;
    if (!live() || !cur) return null;
    const q = core.byKey.get(cur.key);
    const item = core.item(cur.key);
    return {
      qid: q.id,
      kind: cur.kind,
      main: cur.main, // 예정 문항(진행 칸 하나를 차지)인지. false = 이 세션에서 틀려 다시 나온 카드
      status: cur.status,
      statusLabel: STATUS_LABEL[cur.status],
      leech: item.leech,
      starred: item.starred,
      doubt: item.doubt,
      ...core.topicOf(q),
      stemEn: q.stemEn,
      options: optionsInOrder(q, decodeOrder(cur.order)).map((o) => ({ id: o.id, textEn: o.textEn })),
      shuffled: q.shuffle.mode !== 'none',
      peeked: cur.peeked,
      answered: cur.answered != null,
      progress: progress(),
    };
  }

  function buildFeedback() {
    const cur = data.cur;
    if (!cur || !cur.answered) return null;
    const a = cur.answered;
    const q = core.byKey.get(cur.key);
    const item = core.item(cur.key);
    const options = optionsInOrder(q, decodeOrder(cur.order));
    const selected = q.options.find((o) => o.id === a.selectedId);
    const right = q.options.find((o) => o.id === q.correctId);
    const status = statusOf(item);
    return {
      qid: q.id,
      kind: cur.kind,
      main: cur.main,
      correct: a.correct,
      clean: a.clean,
      peeked: cur.peeked,
      guessed: a.guessed,
      selectedId: a.selectedId,
      correctId: q.correctId,
      firstExposure: a.firstExposure,
      fast: !a.correct && a.latencyMs < FAST_MS,
      latencyMs: a.latencyMs,
      whySelectedKo: a.correct ? null : selected.whyKo,
      whyCorrectKo: right.whyKo,
      ...core.topicOf(q),
      topics: q.topics.slice(),
      starred: item.starred,
      doubt: item.doubt,
      stemEn: q.stemEn,
      stemKo: q.stemKo,
      stemKoShort: q.stemKoShort,
      options: options.map((o) => ({
        id: o.id,
        origKey: o.id,
        textEn: o.textEn,
        textKo: o.textKo,
        textKoShort: o.textKoShort,
        whyKo: o.whyKo,
        isCorrect: o.id === q.correctId,
        isSelected: o.id === a.selectedId,
      })),
      explainKo: q.explainKo,
      explainEn: q.explainEn,
      verify: q.verify == null ? null : structuredClone(q.verify),
      flags: q.flags.slice(),
      notes: q.notes,
      glossary: q.glossary.map((g) => ({ ...g })),
      similar: core.similarOf(q),
      willReask: item.relearnPending,
      canMarkGuessed: a.correct && !cur.peeked && !a.guessed,
      after: {
        status,
        statusLabel: STATUS_LABEL[status],
        box: item.box,
        dueDay: dayStr(item.dueDay),
        dueInDays: item.dueDay == null ? null : item.dueDay - (cur.day ?? data.day),
        leech: item.leech,
        becameLeech: a.becameLeech,
        mastered: status === 'mastered',
      },
    };
  }

  function grade(cur, guessed) {
    const a = cur.answered;
    const item = core.item(cur.key);
    const res = applyAttempt(item, {
      kind: cur.kind,
      mode: data.mode,
      correct: a.correct,
      peeked: cur.peeked,
      guessed,
      selectedId: a.selectedId,
      latencyMs: a.latencyMs,
      order: cur.order,
      ts: a.at,
      today: cur.day ?? data.day,
    });
    a.clean = res.clean;
    a.guessed = guessed;
    a.firstExposure = res.firstExposure;
    a.becameLeech = res.becameLeech;
    settle(cur, item);
    core.afterAttempt();
    core.save();
  }

  const api = {
    info: () => ({
      id: data.id,
      mode: data.mode,
      topic: data.topic,
      size: data.size,
      startedAt: data.startedAt,
      planned: data.planned,
    }),

    current: cardView,
    progress,

    peek() {
      const cur = data.cur;
      if (!live() || !cur) return null;
      const q = core.byKey.get(cur.key);
      if (!cur.answered && !cur.peeked) {
        cur.peeked = true;
        core.save();
      }
      return {
        stemKo: q.stemKo,
        stemKoShort: q.stemKoShort,
        optionsKo: Object.fromEntries(q.options.map((o) => [o.id, o.textKo])),
        optionsKoShort: Object.fromEntries(q.options.map((o) => [o.id, o.textKoShort])),
      };
    },

    answer(optionId, opts) {
      const cur = data.cur;
      if (!live() || !cur) return null;
      if (cur.answered) return buildFeedback(); // 두 번 탭
      const q = core.byKey.get(cur.key);
      const id = String(optionId);
      if (!q.options.some((o) => o.id === id)) throw core.error('bad-option', `보기에 없는 값: ${optionId}`);
      // 답을 받기 전에 날짜부터 맞춘다. 전날 띄워 둔 카드(밤새 켜 둔 화면, 새벽 4시를 넘긴 카드)에 온 답은
      // 새 날의 시도다. 전날 것으로 적으면 같은 자리에서 그 문항이 오늘 복습으로 또 나와 이틀 치로 쳐진다.
      // 세션은 이 카드까지만 받고 next()에서 닫힌다.
      core.tick(data);
      if (core.day !== data.day) {
        const item = core.item(cur.key);
        cur.kind = classify(item, core.day);
        cur.status = statusOf(item);
      }
      cur.day = core.day;
      const ts = core.ts();
      const given = opts && Number.isFinite(opts.latencyMs) && opts.latencyMs >= 0 ? opts.latencyMs : ts - cur.at;
      cur.answered = {
        selectedId: id,
        correct: id === q.correctId,
        clean: false,
        guessed: false,
        latencyMs: Math.round(given),
        firstExposure: false,
        becameLeech: false,
        before: snapshot(core.item(cur.key)),
        at: ts,
      };
      grade(cur, false);
      return buildFeedback();
    },

    feedback: () => (live() ? buildFeedback() : null),

    markGuessed() {
      const cur = data.cur;
      if (!live() || !cur || !cur.answered) return null;
      const a = cur.answered;
      if (!a.correct || cur.peeked || a.guessed) return null;
      // 이미 반영한 깨끗한 정답을 되돌리고 '찍었음'으로 다시 채점한다.
      const item = core.item(cur.key);
      item.attempts.pop();
      restore(item, a.before);
      grade(cur, true);
      return buildFeedback();
    },

    next() {
      if (!live()) return null;
      const cur = data.cur;
      if (cur && !cur.answered) return cardView();
      if (cur) closeCard(cur);
      data.cur = null;
      // 학습일은 카드 사이에서만 넘긴다. 날짜가 바뀌었으면 tick이 이 세션을 닫는다.
      core.tick();
      if (!live()) {
        core.save();
        return null;
      }
      const card = advance();
      core.save();
      return card ? cardView() : null;
    },

    summary: () => withRemaining(core, summarizeStatic(core, data)),
  };

  // 이어 가려는 세션의 지금 카드가 그사이 데이터에서 빠졌으면 다음 카드로 넘어간다.
  if (live() && data.cur && !core.studyKeys.has(data.cur.key)) {
    if (data.cur.main && !data.cur.answered) data.planned -= 1;
    data.cur = null;
  }
  if (live() && !data.cur) {
    advance();
    core.save();
  }
  return api;
}
