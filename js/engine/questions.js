// 문항 데이터 정규화. questions.json의 필드 이름을 엔진 안에서 쓰는 모양으로 바꾸고,
// 없을 수 있는 필드(topic · shuffle · verify · rev · dup_of)에 기본값을 넣는다.

import { resolveShuffle } from './shuffle.js';

const text = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const list = (v) => (Array.isArray(v) ? v : []);

export function unwrapQuestions(input) {
  if (Array.isArray(input)) return { list: input, meta: null };
  if (input && Array.isArray(input.questions)) return { list: input.questions, meta: input.meta ?? null };
  return { list: null, meta: null };
}

function normalizeOne(raw) {
  if (!raw || typeof raw !== 'object') return { problem: 'not-object' };
  if (raw.id == null || raw.id === '') return { problem: 'no-id' };
  if (!text(raw.q_en).trim()) return { problem: 'no-question' };

  const options = [];
  const seen = new Set();
  for (const c of list(raw.choices)) {
    const id = text(c && c.key).trim();
    if (!id || seen.has(id)) return { problem: 'bad-choice-key' };
    seen.add(id);
    options.push({
      id,
      textEn: text(c.en),
      textKo: text(c.ko),
      textKoShort: text(c.ko_short),
      whyKo: text(c.why_ko),
    });
  }
  if (options.length < 2) return { problem: 'too-few-choices' };
  if (options.some((o) => !o.textEn.trim())) return { problem: 'empty-choice' };

  const answers = list(raw.answer).map((a) => text(a).trim()).filter(Boolean);
  if (answers.length === 0) return { problem: 'no-answer' };
  // 실제 시험은 전부 단일 정답이다. 복수 정답 문항은 채점 규칙이 없어 내지 않는다.
  if (answers.length > 1) return { problem: 'multi-answer' };
  if (!seen.has(answers[0])) return { problem: 'answer-not-in-choices' };

  const topics = list(raw.topics).map(text).filter(Boolean);
  return {
    question: {
      id: raw.id,
      key: String(raw.id),
      index: 0,
      topic: text(raw.topic).trim() || topics[0] || '기타',
      topics,
      stemEn: text(raw.q_en),
      stemKo: text(raw.q_ko),
      stemKoShort: text(raw.q_ko_short),
      options,
      correctId: answers[0],
      explainEn: text(raw.explain_en),
      explainKo: text(raw.explain_ko),
      verify: raw.verify ?? null,
      rev: raw.rev == null || raw.rev === '' ? 1 : raw.rev,
      shuffle: resolveShuffle(raw.shuffle, options.map((o) => o.textEn)),
      dupOf: raw.dup_of == null || raw.dup_of === '' ? null : String(raw.dup_of),
      similar: list(raw.similar).map((s) => String(s)),
      confusable: [],
      flags: list(raw.flags).map(text),
      notes: text(raw.notes),
      glossary: list(raw.glossary).filter((g) => g && typeof g === 'object'),
    },
  };
}

function readTopics(meta, questions) {
  const out = new Map();
  for (const t of list(meta && meta.topics)) {
    if (!t || t.id == null) continue;
    const id = String(t.id);
    out.set(id, { id, en: text(t.en) || id, ko: text(t.ko) || text(t.en) || id });
  }
  // meta에 없는 주제는 문항에 나온 순서대로 뒤에 붙인다(이름 = id).
  for (const q of questions) if (!out.has(q.topic)) out.set(q.topic, { id: q.topic, en: q.topic, ko: q.topic });
  return out;
}

// → { all, byKey, study, topics, problems:[{ id, problem }], meta }
//   all    전체 문항(찾아보기용, 원본 순서)
//   study  학습 대상(중복 문항 dup_of를 뺀 것). 일정 · 약점 · 모의고사는 이것만 쓴다
export function normalizeQuestions(input) {
  const { list: rawList, meta } = unwrapQuestions(input);
  const all = [];
  const byKey = new Map();
  const problems = [];
  if (!rawList) return { all, byKey, study: [], topics: new Map(), problems: [{ id: null, problem: 'not-a-list' }], meta };

  for (const raw of rawList) {
    const r = normalizeOne(raw);
    const id = raw && typeof raw === 'object' ? raw.id ?? null : null;
    if (r.problem) {
      problems.push({ id, problem: r.problem });
    } else if (byKey.has(r.question.key)) {
      problems.push({ id, problem: 'duplicate-id' });
    } else {
      r.question.index = all.length;
      all.push(r.question);
      byKey.set(r.question.key, r.question);
    }
  }

  // 원본이 없는(또는 원본도 중복인) dup_of는 무시하고 보통 문항으로 둔다. 안 그러면 그 문항이 사라진다.
  for (const q of all) {
    const orig = q.dupOf == null ? null : byKey.get(q.dupOf);
    if (!orig || orig === q || orig.dupOf != null) q.dupOf = null;
  }
  const isStudy = (k) => byKey.has(k) && byKey.get(k).dupOf == null;

  for (const pair of list(meta && meta.confusable_pairs)) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [a, b] = pair.map(String);
    if (a === b || !isStudy(a) || !isStudy(b)) continue;
    if (!byKey.get(a).confusable.includes(b)) byKey.get(a).confusable.push(b);
    if (!byKey.get(b).confusable.includes(a)) byKey.get(b).confusable.push(a);
  }
  // 비슷한 문항 목록에서 없는 문항과 중복 문항(같은 문제라 '헷갈리는 짝'이 아님)을 뺀다.
  for (const q of all) {
    const keys = [...q.similar, ...q.confusable].filter((k) => k !== q.key && isStudy(k));
    q.similar = [...new Set(keys)];
  }

  const study = all.filter((q) => q.dupOf == null);
  return { all, byKey, study, topics: readTopics(meta, all), problems, meta };
}

// 새 문항 투입 순서: 같은 주제끼리 붙인다(learn_spec 4.1).
// 주제 순서는 meta.topics(공식 과정 순서), 주제 안에서는 원본 순서.
export function intakeOrder(study, topics) {
  const rank = new Map([...topics.keys()].map((id, i) => [id, i]));
  return study
    .slice()
    .sort((a, b) => rank.get(a.topic) - rank.get(b.topic) || a.index - b.index)
    .map((q) => q.key);
}

export function matchesQuery(q, query) {
  const needle = text(query).trim().toLowerCase();
  if (!needle) return true;
  // 숫자는 문항 번호로도, 본문의 숫자(포트 번호 등)로도 찾는다.
  if (q.key === needle) return true;
  if (!q.hay) {
    q.hay = [q.stemEn, q.stemKo, ...q.options.flatMap((o) => [o.textEn, o.textKo])].join('\n').toLowerCase();
  }
  return q.hay.includes(needle);
}

// 틀린 뒤 문제 문장에서 굵게 보여 줄 조건어(learn_spec 5.3). 화면이 써도 되고 안 써도 된다.
const CONDITION_RE = /\b(not|except|best|first|most|least|true|false|only|always|never|incorrect|cannot)\b/gi;

export function conditionWords(stem) {
  const out = [];
  for (const m of text(stem).matchAll(CONDITION_RE)) {
    out.push({ start: m.index, end: m.index + m[0].length, word: m[0] });
  }
  return out;
}

export function optionsInOrder(q, order) {
  const byId = new Map(q.options.map((o) => [o.id, o]));
  const out = order.map((id) => byId.get(id)).filter(Boolean);
  // 저장된 순서가 지금 데이터와 안 맞으면(보기가 바뀐 경우) 원본 순서로 돌아간다.
  return out.length === q.options.length && new Set(out).size === out.length ? out : q.options.slice();
}
