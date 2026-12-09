// 엔진 창구. 화면은 이 파일의 createEngine만 부른다(계약: ENGINE_API.md).
// DOM · localStorage · fetch에 닿지 않는다. 저장소와 시계는 주입받는다.

import { studyDayNum, dayStr } from './days.js';
import { matchesQuery, conditionWords } from './questions.js';
import { mergeSettings, exportObject, parseImport, importFailure, freshState, SESSION_SIZES } from './state.js';
import {
  examDayOf, phaseOf, guideOf, scanDay, quotaFor, dayStatus, estimateMinutes, WARMUP_MAX,
  assembleToday, assembleMode, finalListToday, warmupList, remainingToday, modeList, mockReviewPending,
} from './plan.js';
import { newSessionData, openSession, endSessionData, withRemaining } from './session.js';
import { startMockData, openMock, mockPlan, resultView, VARIANTS } from './mock.js';
import { buildProgress, countByStatus, weakTopics } from './stats.js';
import { rowOf, matchesFilter, questionView, topicRows } from './views.js';
import { createCore, engineError } from './core.js';
import { gzip, gunzip, toBase64, fromBase64 } from './crypto.js';

export { conditionWords };

const MODES = ['today', 'leech', 'topic', 'todayWrong', 'starred', 'final', 'quick', 'warmup', 'mockWrong'];
const COMPACT_PREFIX = 'CCSAZ1:';
const MAX_SESSION = 200;

export function createEngine(options) {
  const core = createCore(options);

  const questionOf = (qid) => {
    const q = core.byKey.get(String(qid));
    if (!q) throw engineError('bad-qid', `없는 문항: ${qid}`);
    return q;
  };

  const checkVariant = (variant) => {
    if (!VARIANTS.includes(variant)) throw engineError('bad-mode', `없는 모의고사: ${variant}`);
  };

  function applyImport(src, opts) {
    const date = core.clock();
    const res = parseImport(src, date.getTime(), studyDayNum(date));
    if (!res.ok) return res;
    if (opts && opts.dryRun) return { ok: true, summary: res.summary };
    // seq는 앞으로만 간다(백업의 값으로 되돌리지 않는다). 되돌리면 저장한 판 표시(seq:writer)가 가져오기 전과 같아질 수 있어
    // 다른 탭이 바뀐 것을 알아채지 못한다([진도 지우기]와 같은 방식, 검수 N-1).
    res.state.seq = Math.max(res.state.seq, core.state.seq);
    core.state = res.state;
    core.day = core.state.clock.day;
    core.reconcileRevs();
    core.tick();
    core.save();
    return { ok: true, summary: res.summary };
  }

  const engine = {
    today() {
      core.tick();
      const st = core.state;
      const day = core.day;
      const exam = examDayOf(st);
      const { scan, quota, due, done, main, sizes, goalMet } = dayStatus(core);
      const fin = finalListToday(core);
      const warm = warmupList(core);
      const dDay = exam - day;
      // 실전 단계(D-3 · D-2)에 치를 모의고사와, 오늘 이미 치렀는지
      const variant = dDay === 3 ? 'A' : dDay === 2 ? 'B' : null;
      const mockToday = variant
        ? { variant, done: st.mocks.some((m) => m.variant === variant && m.day === day) }
        : null;
      return {
        day: dayStr(day),
        examDay: dayStr(exam),
        examAt: st.settings.examAt,
        dDay,
        phase: phaseOf(dDay),
        guide: guideOf(st, day, scan.unseen.length),
        restDay: quota.restDay,
        due,
        done,
        main,
        goalMet,
        estMinutes: estimateMinutes(st, due),
        sizes,
        quota: {
          today: quota.today, introduced: quota.introduced, left: quota.left, cap: quota.cap, canAdd: quota.canAdd,
          frontload: quota.frontload,
        },
        counts: countByStatus(core),
        weak: {
          leech: modeList(core, 'leech').length,
          todayWrong: modeList(core, 'todayWrong').length,
          starred: modeList(core, 'starred').length,
          topics: weakTopics(core),
        },
        finalCheck: { total: fin.length, remaining: remainingToday(core, fin).length },
        warmup: { total: warm.length, remaining: remainingToday(core, warm).length },
        session: st.session
          ? { mode: st.session.mode, done: st.session.doneMain, total: st.session.planned, startedAt: st.session.startedAt }
          : null,
        mock: st.mock
          ? {
              variant: st.mock.variant,
              answered: st.mock.q.filter((r) => r.sel != null).length,
              total: st.mock.q.length,
              remainingMs: Math.max(0, st.mock.startedAt + st.mock.limitMs - core.ts()),
            }
          : null,
        mockToday,
        lastSize: st.settings.sessionSize,
      };
    },

    // '신규 10개 더': 오늘 할당량을 앞당겨 늘린다(하루 상한 안에서).
    addNew(n = 10) {
      core.tick();
      const scan = scanDay(core);
      const quota = quotaFor(core, scan);
      if (quota.tooLate) return { ok: false, reason: 'too-late' };
      if (scan.unseen.length - quota.left <= 0) return { ok: false, reason: 'none-left' };
      if (quota.canAdd <= 0) return { ok: false, reason: 'cap' };
      const added = Math.min(Math.max(1, Math.floor(n) || 10), quota.canAdd);
      (core.state.daily[core.day] ||= { goalMet: false, bonusNew: 0 }).bonusNew += added;
      core.save();
      return { ok: true, added, left: quotaFor(core, scan).left };
    },

    startSession(opts = {}) {
      core.tick();
      const st = core.state;
      const mode = opts.mode ?? 'today';
      if (!MODES.includes(mode)) throw engineError('bad-mode', `없는 모드: ${mode}`);
      if (st.session) endSessionData(core, st.session, 'discarded');

      let size = Number.isInteger(opts.size) && opts.size > 0 ? Math.min(opts.size, MAX_SESSION) : null;
      let topic = null;
      let queue;
      if (mode === 'today') {
        size = size ?? st.settings.sessionSize;
        // 지난번에 고른 크기를 기억한다.
        if (SESSION_SIZES.includes(size)) st.settings.sessionSize = size;
        queue = assembleToday(core, size);
      } else {
        const cap = mode === 'warmup' ? WARMUP_MAX : 40;
        size = mode === 'warmup' ? Math.min(size ?? cap, cap) : size ?? cap;
        if (mode === 'topic') topic = opts.topic ?? weakTopics(core)[0]?.topic ?? null;
        queue = assembleMode(core, mode, size, { topic, mockId: opts.mockId });
      }
      if (queue.length === 0) {
        core.save();
        return null;
      }
      st.session = newSessionData(core, { mode, size, topic, mockId: opts.mockId, queue });
      return openSession(core, st.session);
    },

    resumeSession() {
      core.tick();
      return core.state.session ? openSession(core, core.state.session) : null;
    },

    discardSession() {
      if (!core.state.session) return;
      endSessionData(core, core.state.session, 'discarded');
      core.save();
    },

    lastSummary() {
      core.tick();
      return core.state.lastSummary ? withRemaining(core, core.state.lastSummary) : null;
    },

    progress() {
      core.tick();
      return buildProgress(core);
    },

    list({ query, filter } = {}) {
      core.tick();
      const out = [];
      const exact = String(query ?? '').trim();
      for (const q of core.all) {
        if (!matchesQuery(q, query)) continue;
        const row = rowOf(core, q);
        if (!matchesFilter(core, row, q, filter)) continue;
        // 번호가 딱 맞는 문항을 맨 위에 둔다.
        if (q.key === exact) out.unshift(row);
        else out.push(row);
      }
      return out;
    },

    topics: () => topicRows(core),

    question(qid) {
      const q = core.byKey.get(String(qid));
      return q ? questionView(core, q) : null;
    },

    // 중복 문항에 붙인 표시는 원본 문항에 단다(중복 문항은 학습에 나오지 않으므로).
    toggleStar(qid) {
      const q = questionOf(qid);
      const it = core.item(q.dupOf ?? q.key);
      it.starred = !it.starred;
      core.save();
      return it.starred;
    },

    flagDoubt(qid, on) {
      const q = questionOf(qid);
      const it = core.item(q.dupOf ?? q.key);
      it.doubt = on === undefined ? !it.doubt : !!on;
      core.save();
      return it.doubt;
    },

    settings: {
      get: () => structuredClone(core.state.settings),
      set(patch) {
        core.state.settings = mergeSettings(core.state.settings, patch);
        core.save();
        return structuredClone(core.state.settings);
      },
    },

    exportState: () => JSON.stringify(exportObject(core.state, core.ts(), core.all.length)),

    // 붙여넣기 편한 짧은 글(gzip + base64). 가져올 때는 importStateAsync를 쓴다.
    async exportStateCompact() {
      const bytes = new TextEncoder().encode(engine.exportState());
      return COMPACT_PREFIX + toBase64(await gzip(bytes));
    },

    importState(text, opts) {
      const src = String(text ?? '').trim();
      if (src.startsWith(COMPACT_PREFIX)) return importFailure('needs-async');
      return applyImport(src, opts);
    },

    async importStateAsync(text, opts) {
      let src = String(text ?? '').trim();
      if (src.startsWith(COMPACT_PREFIX)) {
        try {
          src = new TextDecoder().decode(await gunzip(fromBase64(src.slice(COMPACT_PREFIX.length))));
        } catch {
          return importFailure('not-json');
        }
      }
      return applyImport(src, opts);
    },

    notices() {
      core.tick();
      return {
        loadProblem: core.loadProblem,
        revChanges: core.state.revChanges.map((c) => ({
          qid: core.byKey.get(c.key)?.id ?? c.key,
          fromRev: c.fromRev,
          toRev: c.toRev,
        })),
        clockBack: core.clockBack,
        externalChange: core.checkOutside(), // 다른 탭이 기록을 바꿨음 → 새로 고쳐야 한다(checkExternalChange와 같은 값)
        badQuestions: core.problems.map((p) => ({ ...p })),
      };
    },

    ackRevChanges() {
      core.state.revChanges = [];
      core.save();
    },

    resyncClock: () => core.resync(),

    saveStatus: () => ({ ...core.saveState }),

    // 이 엔진이 기록을 읽은(또는 마지막으로 쓴) 뒤에 다른 탭이 저장소의 기록을 바꿨는가.
    // 화면은 앱으로 돌아올 때(보이기 이벤트)와 storage 이벤트 때 불러, true면 새로 고친다.
    // true가 된 뒤로는 이 엔진은 저장하지 않는다(다른 탭의 기록이 정본).
    checkExternalChange: () => core.checkOutside(),

    // 진도만 지운다(설정은 남김). 화면의 [진도 지우기]용.
    resetProgress({ keepSettings = true } = {}) {
      if (core.checkOutside()) return { ok: false, reason: 'stale' };
      const old = core.state;
      const fresh = freshState(old.clock.ts, core.day);
      fresh.seq = old.seq;
      fresh.clock = { ...old.clock };
      if (keepSettings) fresh.settings = structuredClone(old.settings);
      core.state = fresh;
      core.tick();
      // 저장이 안 됐으면 메모리에서만 지워진 것이라, 새로 고치면 옛 진도가 다시 보인다.
      return core.save() ? { ok: true } : { ok: false, reason: core.saveState.code || 'unknown' };
    },

    mockPlan(variant) {
      core.tick();
      checkVariant(variant);
      return mockPlan(core, variant);
    },

    startMock({ variant } = {}) {
      core.tick();
      checkVariant(variant);
      const st = core.state;
      if (st.session) endSessionData(core, st.session, 'discarded');
      const data = startMockData(core, variant);
      if (!data) return null;
      st.mock = data;
      core.save();
      return openMock(core, data);
    },

    resumeMock: () => (core.state.mock ? openMock(core, core.state.mock) : null),

    abandonMock() {
      if (!core.state.mock) return;
      core.state.mock = null;
      core.save();
    },

    // 오답 복습이 얼마나 남았는지(결과 화면의 [오답 복습 시작] · [이어서]용). id 생략하면 마지막 모의고사.
    mockReview(id) {
      const m = id ? core.state.mocks.find((x) => x.id === id) : core.state.mocks.at(-1);
      if (!m) return null;
      const keys = modeList(core, 'mockWrong', { mockId: m.id });
      const remaining = keys.filter(mockReviewPending(core.state, m)).length;
      return { mockId: m.id, variant: m.variant, total: keys.length, remaining };
    },

    mockResults: () => core.state.mocks.map((m) => resultView(core, m, false)),

    mockResult(id) {
      const m = core.state.mocks.find((x) => x.id === id);
      return m ? resultView(core, m) : null;
    },
  };

  return engine;
}
