// 진행 화면에 쓰는 숫자(learn_spec 8장). 전부 저장된 시도 기록에서 그때그때 계산한다.
// 누적 정답률 · 예상 합격 확률은 일부러 만들지 않는다(8.2).

import { dayStr } from './days.js';
import { statusOf } from './rules.js';
import { examDayOf, isRestDay, quotaFor, scanDay, doneToday, estimateMinutes } from './plan.js';
import { resultView, mockNote, PASS_PCT, TARGET_PCT } from './mock.js';

const BIT_CLEAN = 4;
const BIT_PEEKED = 8;
const WEAK_RECENT = 20;
const WEAK_MIN = 5;
const EXAM_MS_PER_QUESTION = 63000;

export function countByStatus(core) {
  const c = { new: 0, learning: 0, box1: 0, box2: 0, box3: 0, mastered: 0, leech: 0, total: core.qs.length };
  for (const q of core.qs) {
    const it = core.state.items[q.key];
    const s = statusOf(it);
    if (s === 'relearn') c.learning += 1;
    else c[s] += 1;
    if (it && it.leech) c.leech += 1;
  }
  return c;
}

// 약한 주제: 주제별 복습 첫 시도의 깨끗한 정답률(최근 20시도, 5개 미만 제외) 낮은 순 3개.
export function weakTopics(core) {
  const perTopic = new Map();
  for (const q of core.qs) {
    const it = core.state.items[q.key];
    if (!it) continue;
    for (const a of it.attempts) {
      if (a[3] !== 'review') continue;
      if (!perTopic.has(q.topic)) perTopic.set(q.topic, []);
      perTopic.get(q.topic).push(a);
    }
  }
  const out = [];
  for (const [topic, arr] of perTopic) {
    const recent = arr.sort((x, y) => y[0] - x[0]).slice(0, WEAK_RECENT);
    if (recent.length < WEAK_MIN) continue;
    const clean = recent.filter((a) => a[4] & BIT_CLEAN).length;
    const rate = clean / recent.length;
    // 다 맞힌 주제는 약한 주제가 아니다.
    if (rate < 1) out.push({ topic, ...core.topicLabel(topic), n: recent.length, clean, rate });
  }
  return out.sort((a, b) => a.rate - b.rate || b.n - a.n).slice(0, 3);
}

// 날짜별 집계를 한 번에 만든다.
function scanAttempts(core) {
  const perDay = new Map(); // day → { attempts, peeks, review, reviewClean }
  const reviewLatency = [];
  const firstDays = new Map(); // day → 그날 처음 본 문항 수
  for (const q of core.qs) {
    const it = core.state.items[q.key];
    if (!it) continue;
    if (it.firstDay != null) firstDays.set(it.firstDay, (firstDays.get(it.firstDay) || 0) + 1);
    for (const a of it.attempts) {
      const d = perDay.get(a[1]) || { attempts: 0, peeks: 0, review: 0, reviewClean: 0 };
      d.attempts += 1;
      if (a[4] & BIT_PEEKED) d.peeks += 1;
      if (a[3] === 'review') {
        d.review += 1;
        if (a[4] & BIT_CLEAN) d.reviewClean += 1;
        if (Number.isFinite(a[6])) reviewLatency.push([a[0], a[6]]);
      }
      perDay.set(a[1], d);
    }
  }
  return { perDay, reviewLatency, firstDays };
}

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}

// '지금 속도면 언제 끝나나': 오늘 남은 할당은 오늘 하고, 그 뒤는 최근 사흘의 하루 평균으로 간다고 본다.
function projectIntake(core, scan, quota, firstDays) {
  const { state, day } = core;
  let remaining = scan.unseen.length;
  if (remaining === 0) {
    const days = [...firstDays.keys()];
    return days.length ? Math.max(...days) : day;
  }
  const recent = [1, 2, 3].map((n) => firstDays.get(day - n) || 0).filter((n) => n > 0);
  const pace = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : quota.today;
  remaining -= quota.left;
  if (remaining <= 0) return day;
  if (pace <= 0) return null;
  let d = day;
  for (let i = 0; i < 120 && remaining > 0; i++) {
    d += 1;
    if (!isRestDay(state, d)) remaining -= pace;
  }
  return remaining > 0 ? null : d;
}

export function buildProgress(core) {
  const { state, day } = core;
  const exam = examDayOf(state);
  const scan = scanDay(core);
  const quota = quotaFor(core, scan);
  const { perDay, reviewLatency, firstDays } = scanAttempts(core);

  const due = { review: scan.due.length, new: quota.left, relearn: scan.carry.length };
  due.total = due.review + due.new + due.relearn;

  const acc = { days: 3, total: 0, clean: 0, rate: null };
  for (let d = day - 2; d <= day; d++) {
    const row = perDay.get(d);
    if (!row) continue;
    acc.total += row.review;
    acc.clean += row.reviewClean;
  }
  if (acc.total > 0) acc.rate = acc.clean / acc.total;

  const start = state.startDay ?? day;
  const peeksByDay = [];
  for (let d = start; d <= day; d++) peeksByDay.push({ day: dayStr(d), count: perDay.get(d)?.peeks || 0 });

  const recentLatency = reviewLatency.sort((a, b) => b[0] - a[0]).slice(0, 50).map((x) => x[1]);

  const calendar = [];
  const last = Math.min(Math.max(exam, day), start + 60);
  for (let d = start; d <= last; d++) {
    calendar.push({
      day: dayStr(d),
      dDay: exam - d,
      studied: perDay.has(d),
      goalMet: state.daily[d]?.goalMet === true,
      restDay: isRestDay(state, d),
      isToday: d === day,
      isExam: d === exam,
    });
  }

  const projected = projectIntake(core, scan, quota, firstDays);
  // 마감까지 새 문항을 넣을 수 있는 날 수(오늘 포함, 쉬는 날 제외)와 그 날들에 고르게 나눈 하루 평균.
  // 화면이 '하루 n개씩이면…'을 오늘 할당(쉬는 날에는 0) 대신 이 값으로 쓸 수 있게 준다.
  let daysLeft = 0;
  for (let d = day; d <= exam - 6; d++) if (!isRestDay(state, d)) daysLeft += 1;
  const avgPerDay = scan.unseen.length === 0 ? 0 : daysLeft > 0 ? Math.ceil(scan.unseen.length / daysLeft) : null;
  let afterExam = 0;
  const leeches = [];
  for (const q of core.qs) {
    const it = state.items[q.key];
    if (!it) continue;
    if (it.box >= 1 && it.box <= 3 && it.dueDay != null && it.dueDay >= exam) afterExam += 1;
    if (it.leech) leeches.push({ qid: q.id, stemEn: q.stemEn, ...core.topicOf(q), lapses: it.lapses });
  }

  return {
    day: dayStr(day),
    dDay: exam - day,
    examDay: dayStr(exam),
    counts: countByStatus(core),
    today: { due, done: doneToday(core, scan), estMinutes: estimateMinutes(state, due) },
    intake: {
      remaining: scan.unseen.length,
      perDay: quota.today,
      endDay: dayStr(exam - 6),
      projectedDay: dayStr(projected),
      onTrack: projected != null && projected <= exam - 6,
      restDay: quota.restDay, // 오늘이 쉬는 날(오늘 할당 0)
      noNewToday: quota.today === 0, // 오늘은 새 문항을 넣지 않는 날(쉬는 날 · D-2 이후 · 남은 새 문항 없음)
      daysLeft, // 마감까지 새 문항을 넣는 날 수(오늘 포함, 쉬는 날 제외)
      avgPerDay, // 남은 새 문항 ÷ daysLeft(올림). 마감이 지났으면 null
    },
    reviewAccuracy: acc,
    weakTopics: weakTopics(core),
    leeches: leeches.sort((a, b) => b.lapses - a.lapses),
    mocks: state.mocks.map((m) => resultView(core, m, false)),
    mockNote: mockNote(core),
    passPct: PASS_PCT,
    targetPct: TARGET_PCT,
    peeksByDay,
    latency: { reviewMedianMs: median(recentLatency), targetMs: EXAM_MS_PER_QUESTION },
    afterExam,
    calendar,
  };
}
