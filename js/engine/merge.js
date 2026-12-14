// 기기 연동: 두 기기의 기록을 하나로 합친다. 화면 · 저장소 · 네트워크에 닿지 않는 순수 함수만 둔다.
//
// 합치는 규칙
//  - 문항의 시도: 두 쪽을 합친다(같은 시도는 하나로). 시도는 하나도 버리지 않는다.
//    같은 시도 = 처음 찍힌 시각 · 모드 · 고른 보기 · 응답 ms · 보기 순서가 같은 것.
//    같은 시도의 두 사본이 다르면: [찍었음]이 붙은 쪽(나중에만 붙는다), 카드 시간(8번)이 있는 쪽, 날짜를 바로잡은 쪽.
//  - 문항 진도(단 · 복습일 · 오늘 다시 · 숙달 · 자주 틀림 · 센 수): 합친 시도를 날짜 → 시각 순서로
//    지금 규칙(rules.js)에 처음부터 다시 넣어 얻는다. 한쪽 값을 고르지 않는다.
//    학습일이 넘어갈 때의 '오늘 다시' 넘김(rolloverItem)은 두 기록에 남은 학습일(앱을 연 날 · 시도한 날 · 마지막 날짜)에 맞춘다.
//    한쪽이 합친 시도를 진도에 드는 값까지 그대로 다 갖고 있으면 그 기기가 곧 '모든 시도를 한 기기'라서 그 기기의 진도 값을 쓰고
//    (첫 판 규칙 · 날짜 바로잡기처럼 지금 규칙으로 다시 넣으면 달라지는 옛 기록을 바꾸지 않으려고) 늦은 날짜까지 '오늘 다시'만 넘긴다.
//  - 정답이 바뀌어 rev가 다른 문항: rev가 높은 쪽 문항만 쓴다(옛 정답으로 푼 시도는 원래도 지운다. core.reconcileRevs).
//  - 별표 · 정답 논란 표시: 나중에 바꾼 쪽(flagAt[문항].star · .doubt). 시각이 없으면 둘 중 하나라도 켜져 있으면 켠다.
//  - 설정: 학습 설정(시험 일시 · 쉬는 날 · 하루 상한 · 채점 방식 · 먼저 떠올리기)은 하나씩 나중에 바꾼 쪽(settingsAt[이름]).
//    시각이 없는 옛 기록은 기본값 그대로면 0, 바꾼 적이 있으면 1로 본다. 화면 설정(settings.ui)과 고른 세션 크기는 기기마다 따로 둔다.
//  - daily: 날마다 목표 달성은 둘 중 하나라도, 더 넣은 새 문항 수는 큰 쪽, 최종 점검 목록은 긴 쪽 순서에 다른 쪽 것을 뒤에 더한다.
//  - timing(예상 시간 표본): 한쪽이 합친 시도를 모두 그대로 갖고 있으면 그쪽 것, 아니면 합친 시도에서 다시 만든다.
//  - 끝낸 모의고사: id로 합친다. 정답이 바뀐 문항 알림(revChanges): 문항 · 새 rev로 합치고 확인한 것(revAcked)은 뺀다.
//  - 풀던 세션 · 모의고사 · 마지막 세션 요약 · 판 표시(seq · writer · savedAt)는 이 기기(첫 인자) 것을 그대로 둔다.
//  - clock: 늦은 쪽. startDay · createdAt: 이른 쪽. openDays(앱을 연 학습일): 합친다.
//    opts.maxDay(이 기기의 오늘)를 주면 그보다 뒤의 날(시계가 앞선 기기가 남긴 날)로는 넘기지 않고 그런 daily · openDays는 뺀다.

import { newItem, classify, applyAttempt, applyMockAttempt, rolloverItem, readAttempt } from './rules.js';
import { DEFAULT_SETTINGS } from './state.js';

const BIT_CLEAN = 4;
const INPUT_BITS = 2 | 4 | 8 | 16; // 맞힘 · 깨끗함 · 한국어 봄 · 찍었음(그날 첫 시도 비트는 다시 계산한다)
const BIT_GUESSED = 16;
const KEEP_SAMPLES = 50; // session.js와 같은 값
export const SYNCED_SETTINGS = ['examAt', 'restDays', 'newCapPerDay', 'answerMode', 'recallFirst'];
const SCALARS = [
  'box', 'dueDay', 'relearnPending', 'relearnAt', 'lastAttemptDay', 'firstDay', 'lapseDay',
  'notCleanDay', 'lapses', 'leech', 'seenCount', 'wrongCount', 'peekCount', 'guessCount',
];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fin = (v) => (Number.isFinite(v) ? v : null);

// 키 순서와 상관없이 같은 값이면 같은 글이 나오는 직렬화(같음 비교 · 정해진 순서 고르기에 쓴다)
export function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (isObj(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v === undefined ? null : v);
}

// 시도 하나를 가리키는 글. 날짜를 바로잡으면(core.resync) 0번이 바뀌므로 처음 시각(9번)이 있으면 그것을 쓴다.
export function attemptKey(a) {
  const ts = Number.isFinite(a[9]) ? a[9] : a[0];
  return `${ts}|${a[2]}|${a[5] ?? ''}|${a[6] ?? ''}|${a[7] ?? ''}`;
}

// 한 기록 안에서 같은 글이 또 나오면(아주 드묾) 번호를 붙여 따로 센다. 합칠 때는 n번째끼리 맞춘다.
function keyed(attempts) {
  const seen = new Map();
  return attempts.map((t) => {
    const k = attemptKey(t);
    const n = seen.get(k) || 0;
    seen.set(k, n + 1);
    return [n ? `${k}#${n}` : k, t];
  });
}

// 진도 계산에 들어가는 값만 담은 글(종류 · 그날 첫 시도 비트 · 카드 시간은 뺀다)
const sigOf = (k, t) => `${k}|${t[1]}|${t[4] & INPUT_BITS}|${t[3] === 'mock' ? 'm' : 's'}`;

const cmpText = (x, y) => (x < y ? -1 : x > y ? 1 : 0);

// 같은 시도의 두 사본을 하나로
function combine(x, y) {
  const gx = (x[4] & BIT_GUESSED) !== 0;
  const gy = (y[4] & BIT_GUESSED) !== 0;
  const base = gx !== gy ? (gx ? x : y) : cmpText(JSON.stringify(x), JSON.stringify(y)) <= 0 ? x : y;
  const out = base.slice();
  const tx = fin(x[8]);
  const ty = fin(y[8]);
  out[8] = tx == null ? ty : ty == null ? tx : Math.max(tx, ty);
  const o9 = fin(x[9]) ?? fin(y[9]);
  if (o9 != null) {
    out[9] = o9;
    out[0] = Math.min(x[0], y[0]);
    out[1] = Math.min(x[1], y[1]);
  }
  return out;
}

const revNum = (r) => (Number.isFinite(+r) ? +r : null);
// a가 b보다 새 rev인가
function revNewer(a, b) {
  const na = revNum(a);
  const nb = revNum(b);
  if (na != null && nb != null) return na > nb;
  return cmpText(String(a), String(b)) > 0;
}

// days(오름차순)에서 after보다 크고 limit 이하인 첫 날. 없으면 limit.
function firstTick(days, after, limit) {
  let lo = 0;
  let hi = days.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (days[mid] <= after) lo = mid + 1;
    else hi = mid;
  }
  return lo < days.length && days[lo] <= limit ? days[lo] : limit;
}

// 시도들을 처음부터 지금 규칙에 넣어 문항 진도를 만든다. list는 [key, tuple]을 순서대로.
export function replayItem(list, rev, days, finalDay) {
  const it = newItem(rev);
  for (const [, t] of list) {
    const day = t[1];
    if (it.relearnPending && it.lastAttemptDay != null && day > it.lastAttemptDay) {
      rolloverItem(it, firstTick(days, it.lastAttemptDay, day));
    }
    const r = readAttempt(t);
    const common = { mode: t[2], correct: r.correct, selectedId: t[5], latencyMs: t[6], order: t[7], ts: t[0], today: day };
    const n = it.attempts.length;
    if (t[3] === 'mock') applyMockAttempt(it, { ...common, marked: r.correct && !r.clean });
    else applyAttempt(it, { ...common, kind: classify(it, day), peeked: r.peeked, guessed: r.guessed });
    if (it.attempts.length > n) {
      const rec = it.attempts[it.attempts.length - 1];
      rec[8] = fin(t[8]);
      if (fin(t[9]) != null) rec[9] = t[9];
    } else {
      // 지금 규칙으로는 진도에 넣지 않는 옛 시도(첫 판의 안 답한 모의고사 문항)도 기록에는 남긴다.
      it.attempts.push(t.slice());
    }
  }
  if (it.relearnPending && it.lastAttemptDay != null && finalDay > it.lastAttemptDay) {
    rolloverItem(it, firstTick(days, it.lastAttemptDay, finalDay));
  }
  return it;
}

const scalarsOf = (o) => canon(SCALARS.map((f) => o[f]));
const sideText = (s) => `${scalarsOf(s.it)}|${canon(s.list.map(([, t]) => t))}`;

// 두 쪽 다 합친 시도를 다 갖고 있는데 값이 다르면: 다시 넣은 값과 같은 쪽, 아니면 정해진 순서(글 비교)로 하나.
function chooseSide(p, q, rep) {
  const tp = sideText(p);
  const tq = sideText(q);
  if (tp === tq) return p;
  const r = scalarsOf(rep);
  const rp = scalarsOf(p.it) === r;
  const rq = scalarsOf(q.it) === r;
  if (rp !== rq) return rp ? p : q;
  return cmpText(tp, tq) <= 0 ? p : q;
}

// x · y = 두 쪽 문항, fx · fy = 두 쪽의 flagAt[문항]
function pickFlag(name, at, x, y, fx, fy) {
  const ax = fx && Number.isFinite(fx[at]) ? fx[at] : 0;
  const ay = fy && Number.isFinite(fy[at]) ? fy[at] : 0;
  const on = (it) => !!it && it[name] === true;
  if (ax !== ay) return { on: ax > ay ? on(x) : on(y), at: Math.max(ax, ay) };
  return { on: on(x) || on(y), at: ax };
}

function mergeItem(x0, y0, days, finalDay, fx, fy, flags) {
  let x = x0;
  let y = y0;
  if (x && y && String(x.rev) !== String(y.rev)) {
    if (revNewer(y.rev, x.rev)) x = undefined;
    else y = undefined;
  }
  const one = x || y;
  const sides = [x, y].filter(Boolean).map((it) => ({ it, list: keyed(it.attempts) }));
  const byKey = new Map();
  for (const s of sides) {
    for (const [k, t] of s.list) {
      const o = byKey.get(k);
      byKey.set(k, o ? combine(o, t) : t.slice());
    }
  }
  const list = [...byKey.entries()].sort((p, q) => p[1][1] - q[1][1] || p[1][0] - q[1][0] || cmpText(p[0], q[0]));
  const it = replayItem(list, one.rev, days, finalDay);

  // 한쪽이 합친 시도를 그대로 다 갖고 있으면 그 기기의 진도 값과 시도 기록을 쓴다(카드 시간 · 처음 시각만 합친 값으로).
  const mergedSig = list.map(([k, t]) => sigOf(k, t)).sort().join('\n');
  const whole = sides.filter((s) => s.list.map(([k, t]) => sigOf(k, t)).sort().join('\n') === mergedSig);
  if (whole.length) {
    const pick = whole.length === 1 ? whole[0] : chooseSide(whole[0], whole[1], it);
    for (const f of SCALARS) it[f] = pick.it[f];
    it.attempts = pick.list.map(([k, t]) => {
      const m = byKey.get(k);
      const out = t.slice();
      out[8] = fin(m[8]);
      if (fin(m[9]) != null) {
        out[9] = m[9];
        out[0] = m[0];
      }
      return out;
    });
    if (it.relearnPending && it.lastAttemptDay != null && finalDay > it.lastAttemptDay) {
      rolloverItem(it, firstTick(days, it.lastAttemptDay, finalDay));
    }
  }

  const star = pickFlag('starred', 'star', x0, y0, fx, fy);
  const doubt = pickFlag('doubt', 'doubt', x0, y0, fx, fy);
  it.starred = star.on;
  it.doubt = doubt.on;
  if (star.at) flags.star = star.at;
  if (doubt.at) flags.doubt = doubt.at;
  return it;
}

function rebuildTiming(items) {
  const rows = [];
  for (const it of Object.values(items)) {
    for (const [k, t] of keyed(it.attempts)) {
      if (fin(t[8]) != null && (t[3] === 'new' || t[3] === 'review' || t[3] === 'reask')) rows.push([k, t]);
    }
  }
  rows.sort((p, q) => p[1][0] - q[1][0] || cmpText(p[0], q[0]));
  const out = { new: [], review: [], reask: [], missNew: [], missReview: [] };
  for (const [, t] of rows) {
    const miss = t[4] & BIT_CLEAN ? 0 : 1;
    if (t[3] === 'new') {
      out.new.push(t[8]);
      out.missNew.push(miss);
    } else if (t[3] === 'review') {
      out.review.push(t[8]);
      out.missReview.push(miss);
    } else out.reask.push(t[8]);
  }
  for (const k of Object.keys(out)) out[k] = out[k].slice(-KEEP_SAMPLES);
  return out;
}

// 예상 시간 표본에 쓰이는 모든 값을 담은 글(이 글이 같으면 그 기록의 timing을 그대로 써도 된다)
function timingSig(items) {
  const rows = [];
  for (const [key, it] of Object.entries(items)) {
    for (const [k, t] of keyed(it.attempts)) rows.push(`${key}|${sigOf(k, t)}|${t[3]}|${fin(t[8]) ?? ''}`);
  }
  return rows.sort().join('\n');
}

function mergeFinal(p, q) {
  if (!Array.isArray(p)) return q.slice();
  if (!Array.isArray(q)) return p.slice();
  let base;
  if (p.length !== q.length) base = p.length > q.length ? p : q;
  else base = cmpText(JSON.stringify(p), JSON.stringify(q)) <= 0 ? p : q;
  const other = base === p ? q : p;
  const out = base.slice();
  const have = new Set(out);
  for (const k of other) {
    if (!have.has(k)) {
      have.add(k);
      out.push(k);
    }
  }
  return out;
}

function mergeDaily(a, b) {
  const out = {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort((p, q) => +p - +q);
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    const e = {
      goalMet: !!((x && x.goalMet) || (y && y.goalMet)),
      bonusNew: Math.max((x && x.bonusNew) || 0, (y && y.bonusNew) || 0),
    };
    if ((x && Array.isArray(x.final)) || (y && Array.isArray(y.final))) e.final = mergeFinal(x && x.final, y && y.final);
    out[k] = e;
  }
  return out;
}

function pickOne(x, y) {
  const cx = canon(x);
  const cy = canon(y);
  return cmpText(cx, cy) <= 0 ? x : y;
}

function mergeMocks(a, b) {
  const byId = new Map();
  for (const m of [...a, ...b]) {
    const o = byId.get(m.id);
    byId.set(m.id, o ? pickOne(o, m) : m);
  }
  const at = (m) => (Number.isFinite(m.endedAt) ? m.endedAt : Number.isFinite(m.startedAt) ? m.startedAt : 0);
  return [...byId.values()].sort((p, q) => at(p) - at(q) || cmpText(String(p.id), String(q.id)));
}

const revTag = (c) => `${c.key}:${c.toRev}`;

function mergeRevs(a, b) {
  const acked = [...new Set([...(a.revAcked || []), ...(b.revAcked || [])])].sort();
  const done = new Set(acked);
  const byTag = new Map();
  for (const c of [...a.revChanges, ...b.revChanges]) {
    const t = revTag(c);
    if (done.has(t)) continue;
    const o = byTag.get(t);
    byTag.set(t, o ? pickOne(o, c) : c);
  }
  const day = (c) => (Number.isFinite(c.day) ? c.day : 0);
  const changes = [...byTag.values()].sort((p, q) => day(p) - day(q) || cmpText(String(p.key), String(q.key)));
  return { changes, acked };
}

export function syncedSettings(s) {
  const out = {};
  for (const k of SYNCED_SETTINGS) out[k] = s ? s[k] : undefined;
  return out;
}

// 설정 하나를 바꾼 시각. 시각이 없는 옛 기록은 기본값 그대로면 0, 바꾼 적이 있으면 1(언제인지 모름)로 본다.
export function settingStamp(st, name) {
  const at = st.settingsAt && st.settingsAt[name];
  if (Number.isFinite(at)) return at;
  return canon(st.settings[name]) === canon(DEFAULT_SETTINGS[name]) ? 0 : 1;
}

// 학습 설정은 하나씩 나중에 바꾼 쪽. 나머지(화면 설정 · 세션 크기)는 이 기기 것.
function mergeSettingsOf(a, b) {
  const settings = structuredClone(a.settings);
  const at = {};
  for (const name of SYNCED_SETTINGS) {
    const sa = settingStamp(a, name);
    const sb = settingStamp(b, name);
    let win;
    if (sa !== sb) win = sa > sb ? a : b;
    else win = cmpText(canon(a.settings[name]), canon(b.settings[name])) <= 0 ? a : b;
    settings[name] = structuredClone(win.settings[name]);
    // 적어 둔 시각만 남긴다(추정한 0 · 1은 고를 때만 쓴다. 옛 기록에 없던 값을 만들지 않으려고).
    const explicit = [a.settingsAt && a.settingsAt[name], b.settingsAt && b.settingsAt[name]].filter(Number.isFinite);
    if (explicit.length) at[name] = Math.max(...explicit);
  }
  return { settings, settingsAt: Object.keys(at).length ? at : null };
}

const minOf = (...v) => {
  const ok = v.filter((x) => Number.isFinite(x));
  return ok.length ? Math.min(...ok) : null;
};

// 두 기록에 남은 학습일(앱을 연 날 openDays + 시도한 날 + 마지막 날짜). '오늘 다시'를 넘길 날을 정할 때 쓴다.
function tickDays(a, b, finalDay) {
  const set = new Set([a.clock.day, b.clock.day, ...(a.openDays || []), ...(b.openDays || [])]);
  for (const st of [a, b]) for (const it of Object.values(st.items)) for (const t of it.attempts) set.add(t[1]);
  return [...set].filter((d) => Number.isInteger(d) && d <= finalDay).sort((p, q) => p - q);
}

function mergeOpenDays(a, b) {
  const all = [...new Set([...(a.openDays || []), ...(b.openDays || [])])].sort((p, q) => p - q);
  return all.slice(-400);
}

// local = 이 기기의 기록, remote = 다른 기기(저장소)의 기록. 둘 다 sanitizeState를 거친 상태여야 한다.
// 돌려주는 것은 새 객체다. 풀던 세션 · 모의고사 · 마지막 요약만 local의 것을 그대로(같은 객체로) 단다.
export function mergeStates(local, remote, opts = {}) {
  const a = local;
  const b = remote;
  // 이 기기의 오늘(opts.maxDay)보다 뒤로는 가지 않는다(시계가 앞선 기기 때문에 아직 오지 않은 날로 넘기지 않게)
  const limit = Number.isInteger(opts.maxDay) ? Math.max(opts.maxDay, a.clock.day) : Infinity;
  const finalDay = Math.min(Math.max(a.clock.day, b.clock.day), limit);
  const days = tickDays(a, b, finalDay);

  const items = {};
  const flagAt = {};
  const fa = a.flagAt || {};
  const fb = b.flagAt || {};
  const keys = [...new Set([...Object.keys(a.items), ...Object.keys(b.items)])].sort();
  for (const k of keys) {
    const f = {};
    items[k] = mergeItem(a.items[k], b.items[k], days, finalDay, fa[k], fb[k], f);
    if (f.star || f.doubt) flagAt[k] = f;
  }
  // 문항 기록 없이 시각만 남은 표시(드묾)도 잃지 않는다
  for (const k of [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort()) {
    if (keys.includes(k)) continue;
    const e = {};
    for (const n of ['star', 'doubt']) {
      const v = Math.max((fa[k] && fa[k][n]) || 0, (fb[k] && fb[k][n]) || 0);
      if (v) e[n] = v;
    }
    if (Object.keys(e).length) flagAt[k] = e;
  }

  // 예상 시간 표본
  const merged = timingSig(items);
  const okA = timingSig(a.items) === merged;
  const okB = timingSig(b.items) === merged;
  let timing;
  if (okA && (!okB || canon(a.timing) === canon(b.timing))) timing = a.timing;
  else if (okB && !okA) timing = b.timing;
  else timing = rebuildTiming(items);

  const { settings, settingsAt } = mergeSettingsOf(a, b);
  const revs = mergeRevs(a, b);

  const body = structuredClone({
    app: a.app,
    v: a.v,
    createdAt: minOf(a.createdAt, b.createdAt) ?? a.createdAt,
    savedAt: a.savedAt,
    seq: a.seq,
    writer: a.writer,
    clock: { day: finalDay, ts: Math.max(a.clock.ts, b.clock.ts) },
    startDay: minOf(a.startDay, b.startDay),
    settings,
    items,
    daily: Object.fromEntries(Object.entries(mergeDaily(a.daily, b.daily)).filter(([k]) => +k <= limit)),
    timing,
    mocks: mergeMocks(a.mocks, b.mocks),
    revChanges: revs.changes,
  });
  if (settingsAt != null) body.settingsAt = settingsAt;
  if (revs.acked.length) body.revAcked = revs.acked;
  if (Object.keys(flagAt).length) body.flagAt = Object.fromEntries(Object.keys(flagAt).sort().map((k) => [k, flagAt[k]]));
  const open = mergeOpenDays(a, b).filter((d) => d <= limit);
  if (open.length) body.openDays = open;
  body.session = a.session;
  body.lastSummary = a.lastSummary;
  body.mock = a.mock;
  return body;
}

// 두 기기가 같이 갖는 부분(풀던 세션 · 모의고사 · 판 표시 · 시계 · 화면 설정은 뺀다). 같음 비교에 쓴다.
export function sharedView(st) {
  return {
    createdAt: st.createdAt,
    startDay: st.startDay,
    settings: syncedSettings(st.settings),
    settingsAt: st.settingsAt && Object.keys(st.settingsAt).length ? st.settingsAt : undefined,
    items: st.items,
    daily: st.daily,
    timing: st.timing,
    mocks: st.mocks,
    revChanges: st.revChanges,
    revAcked: Array.isArray(st.revAcked) && st.revAcked.length ? st.revAcked : undefined,
    openDays: Array.isArray(st.openDays) && st.openDays.length ? st.openDays : undefined,
    flagAt: st.flagAt && Object.keys(st.flagAt).length ? st.flagAt : undefined,
  };
}

export const sameShared = (x, y) => canon(sharedView(x)) === canon(sharedView(y));

export const attemptCount = (st) => Object.values(st.items).reduce((n, it) => n + it.attempts.length, 0);
