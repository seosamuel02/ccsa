// 오늘 할 일: 하루 신규 할당량, 복습 · 다시 목록, 세션 조립, 예상 시간(learn_spec 4장 · 9장 · 11장).

import { mmdd, parseDay, parseExamAt } from './days.js';
import { shuffleArray } from './shuffle.js';
import { SESSION_SIZES } from './state.js';

export const CATCHUP_PER_DAY = 40;
// 신규 앞당김: 학습을 시작한 날부터 사흘 동안 하루 할당을 10개 더 준다(초반에는 복습이 적어 시간이 남고 뒤에 몰리므로).
// 10은 모의 실행으로 5 · 8 · 10을 견줘 고른 값이다(하루 최고 부하가 가장 낮고, 시간이 모자란 사용자의 미노출이 가장 적음).
export const FRONTLOAD_DAYS = 3;
export const FRONTLOAD_EXTRA = 10;
export const WARMUP_MAX = 30; // 당일 오전 워밍업 상한(learn_spec 11장)

export function examDayOf(state) {
  return (parseExamAt(state.settings.examAt) || parseExamAt('2026-12-22T13:30')).day;
}

export function isRestDay(state, day) {
  return state.settings.restDays.some((s) => parseDay(s) === day);
}

// 단계는 날짜가 아니라 D-n으로 정한다(learn_spec 9.1).
export function phaseOf(dDay) {
  if (dDay < 0) return 'after';
  if (dDay === 0) return 'examDay';
  if (dDay === 1) return 'final';
  if (dDay <= 3) return 'mock';
  if (dDay <= 5) return 'consolidate';
  return 'intake';
}

// 홈에 띄우는 날짜별 안내 한 줄. unseen = 아직 안 본 문항 수.
export function guideOf(state, day, unseen = 0) {
  const exam = examDayOf(state);
  const dDay = exam - day;
  const mocks = `${mmdd(exam - 3)}, ${mmdd(exam - 2)}에 모의고사 1회씩`;
  switch (phaseOf(dDay)) {
    case 'intake':
      return unseen > 0 ? `${mmdd(exam - 6)}까지 새 문항 투입` : '새 문항은 모두 봤습니다 · 복습을 이어 갑니다';
    case 'consolidate':
      return unseen > 0 ? `남은 새 문항 ${unseen}개 먼저 · ${mocks}` : `복습과 약점 연습 · ${mocks}`;
    case 'mock':
      return `${unseen > 0 ? `남은 새 문항 ${unseen}개 먼저` : '복습 이어 가기'} · 모의고사 ${dDay === 3 ? 'A' : 'B'}는 원할 때`;
    case 'final':
      return '오늘은 최종 점검';
    case 'examDay':
      return unseen > 0 ? `남은 새 문항 ${unseen}개 먼저 · 워밍업은 약점 탭에` : '오전 워밍업 30문항 이하 · 시험 전에는 앱을 닫습니다';
    default:
      return '시험일이 지났습니다';
  }
}

const isNew = (it) => !it || (it.box === 0 && !it.relearnPending);
const isDue = (it, day) =>
  it.box >= 1 && it.box <= 3 && it.dueDay != null && it.dueDay <= day && it.lastAttemptDay !== day;

// 문항 전체를 한 번 훑어 오늘의 세 대기열을 만든다.
//   unseen  아직 안 본 문항(투입 순서)
//   carry   '오늘 다시'가 남은 문항(먼저 틀린 것부터)
//   due     오늘 복습할 문항(단 낮은 순 → 예정일 이른 순 → 많이 틀린 순)
export function scanDay(core) {
  const { state, day } = core;
  const unseen = [];
  const carry = [];
  const due = [];
  let introduced = 0;
  for (const key of core.intake) {
    const it = state.items[key];
    if (isNew(it)) {
      unseen.push(key);
      continue;
    }
    if (it.firstDay === day) introduced += 1;
    if (it.relearnPending) carry.push(key);
    else if (isDue(it, day)) due.push(key);
  }
  const items = state.items;
  carry.sort((a, b) => (items[a].relearnAt ?? 0) - (items[b].relearnAt ?? 0));
  due.sort(
    (a, b) =>
      items[a].box - items[b].box || items[a].dueDay - items[b].dueDay || items[b].lapses - items[a].lapses,
  );
  return { unseen, carry, due, introduced };
}

// 하루 신규 할당량(learn_spec 4.1). 매일 다시 계산하므로 하루를 쉬면 남은 날에 나뉜다.
export function quotaFor(core, scan) {
  const { state, day } = core;
  const exam = examDayOf(state);
  const intakeEnd = exam - 6;
  const rest = isRestDay(state, day);
  // 오늘을 시작할 때 남아 있던 새 문항 수. 하루 중에 값이 변하지 않게 오늘 넣은 것을 더해 계산한다.
  const startRemaining = scan.unseen.length + scan.introduced;
  // D-2부터 시험 날까지는 남은 새 문항을 원하는 만큼 볼 수 있게 하루 상한을 남은 수까지 연다(12-20 · 12-22 사용자 요청).
  const lastIntake = day >= exam - 2 && day <= exam;
  const cap = lastIntake ? Math.max(state.settings.newCapPerDay, startRemaining) : state.settings.newCapPerDay;

  let base = 0;
  if (!rest) {
    if (day <= intakeEnd) {
      let days = 0;
      for (let d = day; d <= intakeEnd; d++) if (!isRestDay(state, d)) days += 1;
      base = Math.ceil(startRemaining / Math.max(1, days));
    } else if (day <= exam - 2) {
      base = Math.min(startRemaining, CATCHUP_PER_DAY);
    } else if (day <= exam) {
      // 시험 전날 · 당일: 남은 새 문항을 모두 오늘 할 일에 넣는다(12-22 사용자 요청).
      base = startRemaining;
    }
  }
  base = Math.min(base, cap);
  // 첫 시도를 한 날이 시작일이다. 아직 시작 전이면 오늘이 첫날. 쉬는 날(base 0)에는 더하지 않는다.
  const sinceStart = day - (state.startDay ?? day);
  const tune = core.tuning || {};
  const inWindow = sinceStart >= 0 && sinceStart < (tune.frontloadDays ?? FRONTLOAD_DAYS);
  // 상한과 남은 문항 수 안에서만 더한다.
  const headroom = Math.max(0, Math.min(cap, startRemaining) - base);
  const frontload = base > 0 && inWindow ? Math.min(tune.frontloadExtra ?? FRONTLOAD_EXTRA, headroom) : 0;
  const bonus = state.daily[day]?.bonusNew || 0;
  const today = Math.min(base + frontload + bonus, cap, startRemaining);
  const left = Math.max(0, Math.min(today - scan.introduced, scan.unseen.length));
  // 시험이 지나면 새 문항을 넣지 않는다.
  const tooLate = day > exam;
  const room = cap - Math.max(today, scan.introduced);
  const canAdd = tooLate ? 0 : Math.max(0, Math.min(room, scan.unseen.length - left));
  return { today, introduced: scan.introduced, left, cap, canAdd, frontload, tooLate, restDay: rest };
}

// 오늘 한 것. 복습 = 예정된 복습의 첫 시도, 신규 = 오늘 처음 본 문항, 다시 = 오늘 다시 내서 통과한 것.
export function doneToday(core, scan) {
  const { state, day } = core;
  let review = 0;
  let relearn = 0;
  for (const it of Object.values(state.items)) {
    if (it.lastAttemptDay !== day) continue;
    for (let i = it.attempts.length - 1; i >= 0 && it.attempts[i][1] === day; i--) {
      const a = it.attempts[i];
      if (a[3] === 'review') review += 1;
      else if (a[3] === 'reask' && a[4] & 4) relearn += 1;
    }
  }
  return { review, new: scan.introduced, relearn, total: review + scan.introduced + relearn };
}

function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// 기록이 30개 쌓이기 전에 쓰는 값(learn_spec 4.4의 가정값. 해설 읽는 시간 포함).
const DEFAULT_MS = { new: 75000, review: 35000, reask: 25000 };
const DEFAULT_MISS = { new: 0.5, review: 0.25 };
const ENOUGH = 30;

export function paceOf(state) {
  const t = state.timing;
  const ms = (arr, d) => (arr.length >= ENOUGH ? median(arr) : d);
  const rate = (arr, d) => (arr.length >= ENOUGH ? arr.reduce((a, b) => a + b, 0) / arr.length : d);
  return {
    new: ms(t.new, DEFAULT_MS.new),
    review: ms(t.review, DEFAULT_MS.review),
    reask: ms(t.reask, DEFAULT_MS.reask),
    missNew: rate(t.missNew, DEFAULT_MISS.new),
    missReview: rate(t.missReview, DEFAULT_MISS.review),
  };
}

// 틀려서 다시 나올 몫까지 넣은 예상 분.
export function estimateMinutes(state, c) {
  const p = paceOf(state);
  const ms =
    c.review * (p.review + p.missReview * p.reask) +
    c.new * (p.new + p.missNew * p.reask) +
    c.relearn * p.reask;
  return Math.ceil(ms / 60000);
}

// 세션 크기 S를 다시 · 복습 · 신규로 나눈다. 복습과 신규는 남은 양의 비율대로(learn_spec 4.2).
export function splitSize(size, nCarryAll, nDueAll, nNewAll) {
  const carry = Math.min(nCarryAll, size);
  const rest = size - carry;
  const pool = nDueAll + nNewAll;
  let fresh = pool ? Math.round((rest * nNewAll) / pool) : 0;
  const review = Math.min(rest - fresh, nDueAll);
  fresh = Math.min(rest - review, nNewAll);
  return { carry, review, new: fresh };
}

function similar(byKey, a, b) {
  const qa = byKey.get(a);
  const qb = byKey.get(b);
  return !!qa && !!qb && (qa.similar.includes(b) || qb.similar.includes(a));
}

// 짝이 없는 문항을 먼저 깔고, 짝이 있는 문항을 짝이 많은 것부터 하나씩 끼워 넣는다.
// 끼워 넣으면 뒤쪽이 한 칸씩 밀릴 뿐이라 이미 떨어뜨려 둔 짝이 다시 가까워지지 않는다.
function placeApart(keys, partners, random, gap, hubsAtEnds) {
  const out = keys.filter((k) => !partners.has(k));
  const tied = keys.filter((k) => partners.has(k)).sort((a, b) => partners.get(b).length - partners.get(a).length);
  for (const key of tied) {
    const mine = partners.get(key);
    const placed = mine.map((p) => out.indexOf(p)).filter((i) => i >= 0);
    let best = [];
    let bestScore = -1;
    for (let at = 0; at <= out.length; at++) {
      let nearest = gap;
      for (const i of placed) nearest = Math.min(nearest, Math.abs(at - (i >= at ? i + 1 : i)));
      if (nearest > bestScore) {
        bestScore = nearest;
        best = [at];
      } else if (nearest === bestScore) best.push(at);
    }
    // 짝이 여럿인 문항을 가운데 두면 짝들이 갈 자리가 모자란다. 다시 해 볼 때는 양 끝에 먼저 둔다.
    if (hubsAtEnds && placed.length === 0 && mine.length >= 3) best = [best[0], best.at(-1)];
    out.splice(best[Math.floor(random() * best.length)], 0, key);
  }
  return out;
}

function tooClose(out, partners, gap) {
  const at = new Map(out.map((k, i) => [k, i]));
  let n = 0;
  for (const [a, mine] of partners) for (const b of mine) if (Math.abs(at.get(a) - at.get(b)) < gap) n += 1;
  return n;
}

const SPREAD_TRIES = 16;

// 비슷한 문항 둘은 5문항 이상 떨어뜨린다(learn_spec 4.5).
// 한 번에 안 되면 몇 번 다시 놓아 보고, 그래도 안 되면(문항이 적은 세션) 가까운 짝이 가장 적은 배치를 쓴다.
export function spreadSimilar(keys, byKey, random = Math.random, gap = 5) {
  const partners = new Map();
  for (const a of keys) {
    const mine = keys.filter((b) => b !== a && similar(byKey, a, b));
    if (mine.length) partners.set(a, mine);
  }
  if (partners.size === 0) return keys.slice();
  let best = null;
  let bestBad = Infinity;
  for (let i = 0; i < SPREAD_TRIES && bestBad > 0; i++) {
    const out = placeApart(keys, partners, random, gap, i % 2 === 1);
    const bad = tooClose(out, partners, gap);
    if (bad < bestBad) {
      bestBad = bad;
      best = out;
    }
  }
  return best;
}

export function assembleToday(core, size) {
  const scan = scanDay(core);
  const quota = quotaFor(core, scan);
  const fresh = scan.unseen.slice(0, quota.left);
  const n = splitSize(size, scan.carry.length, scan.due.length, fresh.length);
  const body = shuffleArray([...scan.due.slice(0, n.review), ...fresh.slice(0, n.new)], core.random);
  return [...scan.carry.slice(0, n.carry), ...spreadSimilar(body, core.byKey, core.random)];
}

export function sizeOptions(core, scan, quota) {
  return SESSION_SIZES.map((size) => {
    const n = splitSize(size, scan.carry.length, scan.due.length, quota.left);
    return {
      size,
      count: n.carry + n.review + n.new,
      minutes: estimateMinutes(core.state, { review: n.review, new: n.new, relearn: n.carry }),
    };
  });
}

// ── 약점 모드 · 최종 점검 · 워밍업 목록 ───────────────────────────────

const attemptedToday = (it, day) => !!it && it.lastAttemptDay === day;

// 최종 점검(D-1): 자주 틀림 ∪ D-4 이후 깨끗하지 않았던 문항 ∪ 숙달 아닌 문항(안 본 문항 포함).
export function finalList(core) {
  const { state } = core;
  const since = examDayOf(state) - 4;
  const rank = (key) => {
    const it = state.items[key];
    return it ? [it.leech ? 0 : 1, -it.lapses, it.box] : [1, 0, 0];
  };
  return core.qs
    .filter((q) => {
      const it = state.items[q.key];
      if (!it) return true;
      return it.leech || it.box < 4 || it.relearnPending || (it.notCleanDay != null && it.notCleanDay >= since);
    })
    .map((q) => q.key)
    .sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
    });
}

// 최종 점검 날(D-1)에 쓰는 목록. 그날 처음 만든 목록을 잡아 둔다.
// 풀다가 숙달된 문항이 목록에서 빠지면 홈의 '전체' 수가 풀수록 줄어들기 때문이다(0 / 61 → 42 / 42).
// 오늘 새로 조건에 든 문항(숙달이던 것을 틀린 경우)은 뒤에 더한다. 다른 날에는 그때그때의 목록을 준다.
export function finalListToday(core) {
  const { state, day } = core;
  const live = finalList(core);
  if (examDayOf(state) - day !== 1) return live;
  const entry = (state.daily[day] ||= { goalMet: false, bonusNew: 0 });
  if (!Array.isArray(entry.final)) entry.final = live.slice();
  else {
    const have = new Set(entry.final);
    for (const k of live) if (!have.has(k)) entry.final.push(k);
  }
  return entry.final.filter((k) => core.studyKeys.has(k));
}

function wrongInBothMocks(state) {
  const last = (variant) => state.mocks.filter((m) => m.variant === variant).at(-1);
  const a = last('A');
  const b = last('B');
  if (!a || !b) return new Set();
  const inA = new Set(a.wrong || []);
  return new Set((b.wrong || []).filter((k) => inA.has(k)));
}

// 워밍업(D-0 오전): 자주 틀림 ∪ 전날부터 깨끗하지 않았던 문항 ∪ 두 모의고사에서 모두 틀린 문항. 30개까지.
export function warmupList(core) {
  const { state } = core;
  const since = examDayOf(state) - 1;
  const both = wrongInBothMocks(state);
  return core.qs
    .filter((q) => {
      const it = state.items[q.key];
      if (!it || it.seenCount === 0) return false;
      return it.leech || both.has(q.key) || (it.notCleanDay != null && it.notCleanDay >= since);
    })
    .map((q) => q.key)
    .sort((a, b) => state.items[b].lapses - state.items[a].lapses)
    .slice(0, WARMUP_MAX);
}

// 모의고사 mock의 오답 복습을 아직 안 한 문항인지 가리는 함수를 준다(문항 key를 받는다).
//   답한 문항: 마지막 시도가 모의고사면 아직이다(채점할 때 모의고사 시도가 적힌다).
//   안 답한 문항: 일정에 반영하지 않아 모의고사 시도가 적히지 않는다. 그 모의고사가 끝난 뒤로 푼 적이 없으면 아직이다.
export function mockReviewPending(state, mock) {
  const skipped = new Set((mock.items || []).filter((i) => i && i.sel == null).map((i) => i.key));
  return (key) => {
    const it = state.items[key];
    const last = it && it.attempts.at(-1);
    if (skipped.has(key)) return !last || last[3] === 'mock' || last[0] < mock.endedAt;
    return !!last && last[3] === 'mock';
  };
}

export function remainingToday(core, keys) {
  return keys.filter((k) => !attemptedToday(core.state.items[k], core.day));
}

// 모드별 후보 목록(우선순위 순). today 모드는 assembleToday가 따로 맡는다.
// 약점 모드는 이미 본 문항만 낸다. 안 본 문항의 첫 노출은 오늘 학습(할당량 안)에서 한다.
export function modeList(core, mode, opts = {}) {
  const { state, day } = core;
  const items = state.items;
  const seen = (q) => items[q.key] && items[q.key].seenCount > 0;
  // 오늘 아직 안 푼 문항을 앞에 둔다.
  const freshFirst = (a, b) => (attemptedToday(items[a], day) ? 1 : 0) - (attemptedToday(items[b], day) ? 1 : 0);
  const byLapses = (a, b) => items[b].lapses - items[a].lapses;
  const keysOf = (pred) => core.qs.filter(pred).map((q) => q.key);

  switch (mode) {
    case 'leech':
      return keysOf((q) => seen(q) && items[q.key].leech).sort((a, b) => freshFirst(a, b) || byLapses(a, b));
    case 'topic':
      return keysOf((q) => seen(q) && q.topic === opts.topic).sort(
        (a, b) => freshFirst(a, b) || byLapses(a, b) || items[a].box - items[b].box,
      );
    case 'todayWrong':
      return keysOf((q) => seen(q) && items[q.key].notCleanDay === day);
    case 'starred':
      return keysOf((q) => seen(q) && items[q.key].starred).sort(freshFirst);
    case 'final':
      return remainingToday(core, finalListToday(core));
    case 'warmup':
      return remainingToday(core, warmupList(core));
    case 'quick':
      return shuffleArray(
        keysOf((q) => seen(q) && items[q.key].box === 4 && !items[q.key].relearnPending && !attemptedToday(items[q.key], day)),
        core.random,
      );
    case 'more': {
      // 더 풀기: 오늘 할 일을 마친 뒤 계속 풀 문항. 오늘 안 푼 문항 가운데 안 본 것 → 자주 틀린 것 → 낮은 단 순, 숙달은 맨 뒤.
      // 오늘 모두 풀었으면 전체에서 같은 순서로 다시 낸다(12-22 사용자 요청).
      const rank = (k) => {
        const it = items[k];
        if (!it || it.seenCount === 0) return [0, 0, 0];
        return [it.box === 4 ? 2 : 1, -(it.leech ? 1000 : 0) - it.lapses, it.box];
      };
      const all = shuffleArray(core.qs.map((q) => q.key), core.random);
      const fresh = all.filter((k) => !attemptedToday(items[k], day));
      return (fresh.length ? fresh : all).sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
      });
    }
    case 'mockWrong': {
      const mock = opts.mockId ? state.mocks.find((m) => m.id === opts.mockId) : state.mocks.at(-1);
      if (!mock) return [];
      const keys = [...new Set([...(mock.wrong || []), ...(mock.marked || [])])].filter((k) => core.studyKeys.has(k));
      // 모의고사 뒤로 아직 다시 풀지 않은 문항을 앞에 둔다(40개씩 나눠 풀어도 겹치지 않게).
      const pending = mockReviewPending(state, mock);
      const reviewed = (k) => (pending(k) ? 0 : 1);
      return keys.sort((a, b) => reviewed(a) - reviewed(b));
    }
    default:
      return null;
  }
}

// 오늘 할 일의 현재 상태. 홈 화면 · 세션 요약 · 달력 표시가 같은 숫자를 쓰게 한 군데서 계산한다.
//   main  오늘의 주 학습: 평소에는 'today', D-1에는 최종 점검('final'), 당일에는 워밍업('warmup')
export function dayStatus(core) {
  const { state, day } = core;
  const scan = scanDay(core);
  const quota = quotaFor(core, scan);
  const due = { review: scan.due.length, new: quota.left, relearn: scan.carry.length };
  due.total = due.review + due.new + due.relearn;
  const done = doneToday(core, scan);
  const dDay = examDayOf(state) - day;

  let main;
  let sizes;
  // 시험 날에도 주 학습은 '오늘 할 일'이다(남은 새 문항 · 복습). 워밍업은 약점 탭에서 고른다(12-22 사용자 요청).
  if (dDay === 1) {
    const list = finalListToday(core);
    // 오늘 한 번 푼 문항은 끝난 것으로 치고, 그 가운데 '오늘 다시'가 남은 것만 더한다.
    const fresh = remainingToday(core, list).length;
    main = {
      mode: dDay === 1 ? 'final' : 'warmup',
      total: list.length,
      remaining: fresh + due.relearn,
      estMinutes: estimateMinutes(state, { review: fresh, new: 0, relearn: due.relearn }),
    };
    const cap = dDay === 0 ? WARMUP_MAX : Infinity;
    sizes = SESSION_SIZES.map((size) => {
      const room = Math.min(size, cap);
      const carry = Math.min(due.relearn, room);
      const n = Math.min(room - carry, fresh);
      return { size, count: carry + n, minutes: estimateMinutes(state, { review: n, new: 0, relearn: carry }) };
    });
  } else {
    main = { mode: 'today', total: due.total + done.total, remaining: due.total, estMinutes: estimateMinutes(state, due) };
    sizes = sizeOptions(core, scan, quota);
  }
  const studied = Object.values(state.items).some((it) => it.lastAttemptDay === day);
  return { scan, quota, due, done, main, sizes, goalMet: main.remaining === 0 && studied };
}

export function assembleMode(core, mode, size, opts) {
  const list = modeList(core, mode, opts);
  if (!list) return [];
  const scan = scanDay(core);
  // 그 모드에 낼 문항이 없으면 '오늘 다시'만으로 세션을 만들지 않는다.
  // 다만 최종 점검 · 워밍업은 dayStatus가 '오늘 다시'를 남은 수 · 시작 버튼에 넣으므로, 그것만 남아도 세션을 연다.
  const carryOnly = (mode === 'final' || mode === 'warmup') && scan.carry.length > 0;
  if (list.length === 0 && !carryOnly) return [];
  const carry = scan.carry.slice(0, size);
  const inCarry = new Set(scan.carry);
  const body = list.filter((k) => !inCarry.has(k)).slice(0, size - carry.length);
  return [...carry, ...spreadSimilar(shuffleArray(body, core.random), core.byKey, core.random)];
}
