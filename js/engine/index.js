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
import { mergeStates, sameShared, attemptCount, syncedSettings, canon, attemptKey } from './merge.js';

export { conditionWords };

const MODES = ['today', 'leech', 'topic', 'todayWrong', 'starred', 'final', 'quick', 'warmup', 'mockWrong', 'more'];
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
      const key = q.dupOf ?? q.key;
      const it = core.item(key);
      it.starred = !it.starred;
      ((core.state.flagAt ||= {})[key] ||= {}).star = core.ts(); // 기기 연동: 나중에 바꾼 쪽의 표시를 따른다
      core.save();
      return it.starred;
    },

    flagDoubt(qid, on) {
      const q = questionOf(qid);
      const key = q.dupOf ?? q.key;
      const it = core.item(key);
      const next = on === undefined ? !it.doubt : !!on;
      if (next !== it.doubt) ((core.state.flagAt ||= {})[key] ||= {}).doubt = core.ts(); // 기기 연동: 나중에 바꾼 쪽의 표시를 따른다
      it.doubt = next;
      core.save();
      return it.doubt;
    },

    settings: {
      get: () => structuredClone(core.state.settings),
      set(patch) {
        const before = syncedSettings(core.state.settings);
        core.state.settings = mergeSettings(core.state.settings, patch);
        // 기기 연동: 학습 설정이 실제로 바뀐 것만 하나씩 시각을 적는다(화면 설정 ui · 세션 크기는 기기마다 따로 둔다).
        const after = syncedSettings(core.state.settings);
        for (const name of Object.keys(after)) {
          if (canon(after[name]) !== canon(before[name])) (core.state.settingsAt ||= {})[name] = core.ts();
        }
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
      const st = core.state;
      // 기기 연동: 확인한 알림을 적어 둔다(다른 기기의 같은 알림이 합칠 때 되살아나지 않게).
      if (st.revChanges.length) {
        st.revAcked = [...new Set([...(st.revAcked || []), ...st.revChanges.map((c) => `${c.key}:${c.toRev}`)])].sort();
      }
      st.revChanges = [];
      core.save();
    },

    // 기기 연동: 다른 기기(저장소)의 기록 글을 이 기기의 기록과 합친다(merge.js).
    //   remoteText  저장소의 글(내보내기와 같은 모양 · 압축 글도 됨). 없으면(처음) null
    //   opts.screenOpen  문제 · 모의고사 화면이 열려 있는가. 열려 있고 풀던 세션 · 모의고사가 있으면 이 기기에는 넣지 않는다
    //   opts.beforeApply({ dropped })  이 기기 기록을 바꾸기 바로 직전에 부른다(바꾸기 전 기록을 떠 두라고).
    //     false를 돌려주면 이 기기에는 넣지 않는다(떠 두지 못했을 때)
    // → { ok, applied, changed, busy, upload, payload, added, dropped } 또는 { ok:false, error }
    //   added = 이 기기에 새로 들어온 시도 수, dropped = 빠진 시도 수(정답이 바뀐 문항의 옛 시도)
    //   upload = 저장소에 올릴 것이 있다(payload = 올릴 글)
    async syncMerge(remoteText, opts = {}) {
      let remote = null;
      let src = String(remoteText ?? '').trim();
      if (src) {
        if (src.startsWith(COMPACT_PREFIX)) {
          try {
            src = new TextDecoder().decode(await gunzip(fromBase64(src.slice(COMPACT_PREFIX.length))));
          } catch {
            return importFailure('not-json');
          }
        }
        const d = core.clock();
        const res = parseImport(src, d.getTime(), studyDayNum(d));
        if (!res.ok) return res;
        remote = res.state;
      }
      // 여기서부터 끝까지 기다림 없이 한 번에 한다(그사이에 답이 끼어들지 않게).
      core.tick();
      if (core.checkOutside()) return { ok: false, error: 'stale' };
      const local = core.state;
      // 다른 기기의 시계가 앞서 있어도 이 기기의 날짜를 앞으로 당기지 않는다(그 날로 '오늘 다시'를 넘기지도 않는다).
      const now = core.clock();
      const merged = mergeStates(local, remote ?? freshState(local.clock.ts, local.clock.day), { maxDay: studyDayNum(now) });
      merged.clock.day = Math.min(merged.clock.day, Math.max(local.clock.day, studyDayNum(now)));
      merged.clock.ts = Math.min(merged.clock.ts, Math.max(local.clock.ts, now.getTime()));
      const changed = !sameShared(merged, local);
      const busy = !!opts.screenOpen && !!(local.session || local.mock);
      let applied = false;
      const keys = (st) => new Set(Object.entries(st.items).flatMap(([k, it]) => it.attempts.map((t) => `${k}|${attemptKey(t)}`)));
      const have = keys(local);
      const added = changed ? [...keys(merged)].filter((k) => !have.has(k)).length : 0;
      const dropped = changed ? Math.max(0, attemptCount(local) + added - attemptCount(merged)) : 0;
      let refused = false;
      if (changed && !busy && typeof opts.beforeApply === 'function') {
        try {
          refused = opts.beforeApply({ dropped }) === false;
        } catch {
          refused = true;
        }
      }
      if (changed && !busy && !refused) {
        core.state = merged;
        core.day = merged.clock.day;
        // 쉬고 있는 세션이 바뀐 문항을 들고 있으면 닫는다(답한 것은 문항에 남아 있고, 못 끝낸 것은 '오늘 다시'로 남는다).
        const s = merged.session;
        if (s) {
          const keys = new Set([...s.queue, ...s.carried, ...s.reask.map((r) => r.key), ...(s.cur ? [s.cur.key] : [])]);
          // 표시(별표 · 논란)만 바뀐 것은 세션에 상관없다
          const prog = (it) => (it ? canon({ ...it, starred: null, doubt: null }) : null);
          const touched = [...keys].some((k) => prog(local.items[k]) !== prog(merged.items[k]));
          if (touched) endSessionData(core, s, 'discarded');
        }
        core.reconcileRevs();
        core.tick();
        // 두 기기에서 한 것을 합쳐 오늘 목표를 채웠으면 적어 둔다(답할 때 core.afterAttempt가 하는 것과 같게).
        if (dayStatus(core).goalMet) (core.state.daily[core.day] ||= { goalMet: false, bonusNew: 0 }).goalMet = true;
        core.save();
        applied = true;
      }
      const after = applied ? core.state : merged;
      const upload = !remote || !sameShared(after, remote);
      const text = JSON.stringify(exportObject(after, core.ts(), core.all.length));
      let payload = text;
      if (upload) {
        try {
          payload = COMPACT_PREFIX + toBase64(await gzip(new TextEncoder().encode(text)));
        } catch {
          payload = text; // 압축이 안 되는 환경이면 그냥 JSON으로 올린다
        }
      }
      return { ok: true, applied, changed, busy: changed && (busy || refused), upload, payload: upload ? payload : null, added: applied ? added : 0, dropped: applied ? dropped : 0 };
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
