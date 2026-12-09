// 목록 · 문항 상세처럼 화면에 주는 읽기 전용 모양.

import { dayStr } from './days.js';
import { statusOf, STATUS_LABEL, readAttempt } from './rules.js';
import { decodeOrder } from './shuffle.js';

export function rowOf(core, q) {
  const base = { qid: q.id, stemEn: q.stemEn, ...core.topicOf(q) };
  // 중복 문항은 학습에 나오지 않는다. 목록에서 '중복'으로 보여 주고 원본으로 잇는다.
  if (q.dupOf != null) {
    return {
      ...base, status: 'dup', statusLabel: '중복', box: 0, dueDay: null, leech: false, starred: false,
      doubt: false, lapses: 0, seen: 0, lastDay: null, dupOf: core.byKey.get(q.dupOf).id,
    };
  }
  const it = core.state.items[q.key];
  const status = statusOf(it);
  return {
    ...base,
    status,
    statusLabel: STATUS_LABEL[status],
    box: it ? it.box : 0,
    dueDay: it ? dayStr(it.dueDay) : null,
    leech: !!it && it.leech,
    starred: !!it && it.starred,
    doubt: !!it && it.doubt,
    lapses: it ? it.lapses : 0,
    seen: it ? it.seenCount : 0,
    lastDay: it ? dayStr(it.lastAttemptDay) : null,
    dupOf: null,
  };
}

export function matchesFilter(core, row, q, filter) {
  if (filter == null || filter === 'all') return true;
  if (typeof filter === 'string') {
    switch (filter) {
      case 'new': return row.status === 'new';
      case 'learning': return row.status === 'relearn';
      case 'review': return row.status === 'box1' || row.status === 'box2' || row.status === 'box3';
      case 'mastered': return row.status === 'mastered';
      case 'leech': return row.leech;
      case 'starred': return row.starred;
      case 'doubt': return row.doubt;
      case 'dup': return row.status === 'dup';
      case 'todayWrong': return row.status !== 'dup' && core.state.items[q.key]?.notCleanDay === core.day;
      default: return true;
    }
  }
  if (typeof filter !== 'object') return true;
  if (filter.status != null && !matchesFilter(core, row, q, String(filter.status))) return false;
  if (filter.topic != null && q.topic !== filter.topic) return false;
  if (filter.starred != null && row.starred !== !!filter.starred) return false;
  if (filter.leech != null && row.leech !== !!filter.leech) return false;
  if (filter.doubt != null && row.doubt !== !!filter.doubt) return false;
  return true;
}

export function questionView(core, q) {
  const it = q.dupOf == null ? core.state.items[q.key] : null;
  return {
    ...rowOf(core, q),
    topics: q.topics.slice(),
    stemKo: q.stemKo,
    stemKoShort: q.stemKoShort,
    options: q.options.map((o) => ({
      id: o.id,
      origKey: o.id,
      textEn: o.textEn,
      textKo: o.textKo,
      textKoShort: o.textKoShort,
      whyKo: o.whyKo,
      isCorrect: o.id === q.correctId,
    })),
    correctId: q.correctId,
    explainEn: q.explainEn,
    explainKo: q.explainKo,
    verify: q.verify == null ? null : structuredClone(q.verify),
    flags: q.flags.slice(),
    notes: q.notes,
    glossary: q.glossary.map((g) => ({ ...g })),
    similar: core.similarOf(q),
    duplicates: core.all.filter((x) => x.dupOf === q.key).map((x) => x.id),
    wrong: it ? it.wrongCount : 0,
    peeks: it ? it.peekCount : 0,
    guesses: it ? it.guessCount : 0,
    attempts: (it ? it.attempts : []).map((a) => {
      const r = readAttempt(a);
      return { ...r, day: dayStr(r.day), order: decodeOrder(r.order) };
    }),
  };
}

export function topicRows(core) {
  const rows = new Map(
    [...core.topics.keys()].map((id) => [id, { topic: id, ...core.topicLabel(id), total: 0, seen: 0, mastered: 0 }]),
  );
  for (const q of core.qs) {
    const row = rows.get(q.topic);
    const it = core.state.items[q.key];
    row.total += 1;
    if (it && it.seenCount > 0) row.seen += 1;
    if (statusOf(it) === 'mastered') row.mastered += 1;
  }
  return [...rows.values()].filter((r) => r.total > 0);
}
