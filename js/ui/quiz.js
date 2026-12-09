// 문제 풀이 · 피드백. 학습 규칙은 엔진이 정하고, 여기서는 보여 주고 누름을 받기만 한다.
import { $, $$, html, icon, inDays } from './dom.js';
import { ctx, nav, LS, uiPrefs } from './ctx.js';
import { anim, spring, reduced, flipReveal, slideAnim, bump, haptic, unhaptic, cleanTap } from './motion.js';
import { bodyHTML, fillKo, fillFeedback, wireBody } from './qview.js';
import { openSheet, toast } from './sheet.js';

const NEXT_LOCK = 900; // 채점 뒤 이만큼은 '다음 문제'가 눌리지 않는다(두 번 눌러 해설을 건너뛰는 일 방지)
const ARRIVE_LOCK = 420; // 새 문항이 들어온 직후에는 보기 누름을 받지 않는다(바로 채점에서 잘못 눌림 방지)
const LOG_KEY = 'ccsa.sesslog';
const CELLS = new Set(['ok', 'no', 'mid', 'done']); // 진행 칸에 넣는 값. 저장소에서 읽은 것은 이 안에 있을 때만 쓴다

const S = {
  session: null, card: null, fb: null, picked: null, mode: 'instant',
  gate: false, // 틀린 뒤 초록 정답 보기를 아직 안 눌렀다
  recall: false, // 먼저 떠올리기: 보기를 아직 안 열었다
  main: true, level: null, cellAt: null, doneAt: 0,
  gradedAt: 0, shownAt: 0, awayMs: 0, awayAt: 0, acceptAt: 0, timer: 0, lockTimer: 0,
  log: { id: 0, cells: [], asked: [], known: false },
};

const scroller = () => $('#q-stage > .q-scroll:not([data-old])');
const remember = (view) => {
  try {
    if (view) sessionStorage.setItem('ccsa.view', view);
    else sessionStorage.removeItem('ccsa.view');
  } catch {
    // 못 적어도 홈의 '이어서 풀기'로 돌아올 수 있다.
  }
};

// 진행 칸 색(맞음 · 틀림)은 엔진이 주지 않아 화면이 따로 적어 둔다. 앱을 껐다 켜도 이어지게 저장한다.
function loadLog() {
  const id = S.session.summary().startedAt;
  const saved = LS.get(LOG_KEY);
  if (saved && saved.id === id && Array.isArray(saved.cells) && Array.isArray(saved.asked)) {
    S.log = {
      id,
      cells: saved.cells.map((c) => (CELLS.has(c) ? c : null)),
      asked: saved.asked.filter((q) => typeof q === 'string' || typeof q === 'number').map(String),
      known: saved.known === true,
    };
    return;
  }
  const card = S.session.current();
  S.log = { id, cells: [], asked: [], known: !!card && card.progress.shown <= 1 && !card.answered };
}

// 예정 문항인지(진행 칸 한 칸을 차지하는지). 엔진이 알려 주지 않으면 이 세션에서 이미 답한 적이 있는지로 가린다.
function isMain(card) {
  if (typeof card.main === 'boolean') return card.main;
  if (card.kind !== 'reask') return true;
  return S.log.known && !card.answered && !S.log.asked.includes(String(card.qid));
}

function chipsOf(card) {
  const cls = card.status === 'relearn' ? 'warn' : card.status === 'mastered' ? 'ok' : '';
  const out = [{ text: card.kind === 'practice' ? `${card.statusLabel} · 연습` : card.statusLabel, cls }];
  if (card.leech) out.push({ text: '자주 틀림', cls: 'no' });
  return out;
}

function drawHead() {
  const p = S.card.progress;
  const at = S.card.answered ? p.done : p.done + 1;
  $('#q-count').innerHTML = S.main
    ? html`<b>${Math.max(1, Math.min(at, p.total))}</b> / ${p.total}`
    : html`<b>다시 풀기</b> · ${p.done} / ${p.total}`;
  const el = $('#q-progress');
  el.className = `q-progress${p.total > 60 ? ' many' : ''}`;
  let cells = '';
  for (let i = 0; i < p.total; i++) {
    const past = CELLS.has(S.log.cells[i]) ? S.log.cells[i] : 'done';
    cells += `<i class="${i < p.done ? past : i === p.done && S.main && !S.card.answered ? 'now' : ''}"></i>`;
  }
  el.innerHTML = cells;
}

const PEEK_COST = '이 문항은 오늘 다시 나와요';
function drawPeek(used) {
  const el = $('#q-peek');
  const practice = S.card.kind === 'practice';
  el.classList.toggle('used', !!used);
  el.innerHTML = used
    ? html`<span class="peek-btn"><span class="ko-glyph" aria-hidden="true">가</span>한국어를 봤어요</span><span class="peek-note">${practice ? '' : PEEK_COST}</span>`
    : html`<button class="peek-btn" type="button" id="q-peek-btn"><span class="ko-glyph" aria-hidden="true">가</span>한국어 보기</button>
        <span class="peek-note">${practice ? '연습 중에는 봐도 일정이 바뀌지 않아요' : `누르면 ${PEEK_COST}`}</span>`;
}

function drawCta() {
  clearTimeout(S.lockTimer);
  if (!S.card) return;
  const cta = $('#q-cta');
  let label;
  let on = true;
  let wait = false;
  if (!S.fb) {
    if (S.recall) label = '보기 열기';
    else if (S.mode === 'instant') [label, on] = ['보기를 누르면 바로 채점해요', false];
    else if (!S.picked) [label, on] = ['보기를 고르세요', false];
    else label = '확인';
    // 바로 채점에서는 채점 전의 버튼이 안내 글일 뿐이다. 낮은 화면에서는 이 표시를 보고 그 자리를 접는다(styles.css).
    $('#q-bar').classList.toggle('no-cta', S.mode === 'instant' && !S.recall);
  } else if (S.gate) [label, on] = ['초록색 정답을 누르면 넘어가요', false];
  else {
    const p = S.session.progress();
    label = !p || (p.done >= p.total && p.reaskLeft === 0) ? '끝내기' : '다음 문제';
    // 채점 직후에는 눌러도 넘어가지 않는다(NEXT_LOCK). 그동안은 잠긴 모습으로 두고, 풀리는 때에 다시 그린다.
    const left = NEXT_LOCK - (performance.now() - S.gradedAt);
    if (left > 0) {
      on = false;
      wait = true;
      S.lockTimer = setTimeout(drawCta, left + 20);
    }
  }
  cta.textContent = label;
  cta.setAttribute('aria-disabled', String(!on));
  cta.classList.toggle('is-wait', wait);
  if (on) haptic(cta);
}

function subText(fb) {
  const a = fb.after;
  const parts = [];
  if (!fb.correct) {
    // 줄이 길면 뒤가 잘리므로 알아야 할 것부터 적는다.
    if (fb.firstExposure) parts.push('처음 보는 문항');
    if (fb.willReask) parts.push('오늘 다시 나와요');
    if (a.becameLeech) parts.push('자주 틀리는 문항이 됐어요');
    if (fb.fast) parts.push(`${(fb.latencyMs / 1000).toFixed(1)}초 만에 답함`);
  } else if (!fb.clean) {
    if (fb.willReask) parts.push(fb.peeked ? '한국어를 봐서 오늘 다시 나와요' : '오늘 다시 나와요');
    else parts.push('연습이라 일정은 그대로예요');
  } else if (fb.kind === 'practice') parts.push('연습이라 복습 일정은 그대로예요');
  else if (a.mastered) parts.push('숙달했어요. 정기 복습은 끝이에요');
  else if (a.dueInDays != null) parts.push(`다음 복습은 ${inDays(a.dueInDays)}${a.leech ? ' · 자주 틀려서 매일 나와요' : ''}`);
  return parts.join(' · ');
}

function drawVerdict(fb) {
  const el = $('#q-verdict');
  el.className = `q-verdict ${fb.correct ? (fb.clean ? 'ok' : 'mid') : 'no'}`;
  const main = !fb.correct ? '틀렸어요' : fb.guessed ? '찍었음으로 표시했어요' : '맞았어요';
  const sub = subText(fb);
  const acts = [];
  if (fb.canMarkGuessed) acts.push(html`<button class="btn-text muted" type="button" data-act="guess">찍었음</button>`);
  if (fb.correct && S.level !== 'all') acts.push(html`<button class="btn-text" type="button" data-act="more">자세히</button>`);
  el.innerHTML = html`<div class="v-text"><span class="v-main">${icon(fb.correct ? 'check' : 'x')}${main}</span>${sub ? html`<span class="v-sub">${sub}</span>` : ''}</div>
    <div class="v-actions">${acts}</div>`;
}

function noteLog(fb) {
  const p = S.session.progress();
  const key = String(fb.qid);
  if (!S.log.asked.includes(key)) S.log.asked.push(key);
  if (S.cellAt == null && p.done > S.doneAt) S.cellAt = p.done - 1;
  if (S.cellAt != null) {
    const cls = fb.correct ? (fb.clean ? 'ok' : 'mid') : 'no';
    S.log.cells[S.cellAt] = cls;
    const cell = $('#q-progress').children[S.cellAt];
    if (cell) cell.className = cls;
  }
  LS.set(LOG_KEY, S.log);
}

// 펼친 뒤 스크롤 자리. 고른 보기와 정답 보기 중 위쪽을 위에서 12 아래에 맞추고, 둘을 못 담으면 정답 보기를 맞춘다.
function scrollTarget(body, sc, level) {
  if (level === 'ko') return null;
  const ok = $('.opt.is-correct', body);
  if (!ok) return null;
  const bad = $('.opt.is-wrong', body);
  if (level === 'why') {
    // 맞혔을 때는 정답 보기가 가려진 경우에만 움직인다.
    const bottom = ok.offsetTop + ok.offsetHeight;
    if (ok.offsetTop >= sc.scrollTop && bottom <= sc.scrollTop + sc.clientHeight - 8) return null;
    return Math.min(ok.offsetTop - 12, Math.max(sc.scrollTop, bottom - sc.clientHeight + 12));
  }
  const a = bad || ok;
  const first = Math.min(a.offsetTop, ok.offsetTop);
  const end = Math.max(a.offsetTop + a.offsetHeight, ok.offsetTop + ok.offsetHeight);
  let to = first - 12;
  if (end - to > sc.clientHeight) to = ok.offsetTop - 12;
  return to;
}

const LEVEL_CLASS = { ko: 'show-ko', why: 'show-why', all: 'show-all' };
function reveal(level, animate) {
  const sc = scroller();
  if (!sc) return;
  const body = $('.q-body', sc);
  if (body.classList.contains(LEVEL_CLASS[level])) return;
  const opened = flipReveal({
    pieces: [$('.q-top-text', body), ...$$('.opt', body)],
    scroller: sc,
    mutate: () => {
      body.classList.add(LEVEL_CLASS[level]);
      // 낮은 화면에서 접어 둔 버튼 자리를 해설과 같이 연다. 채점 순간에는 보기가 제자리에 있어야 한다.
      if (level !== 'ko') $('#q-bar').classList.remove('no-cta');
    },
    target: () => scrollTarget(body, sc, level),
    animate,
  });
  const exp = $('.q-exp', body);
  if (animate && !reduced() && opened.includes(exp)) {
    anim(exp, [{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'translateY(0)' }], { ...spring('smooth'), delay: 80, fill: 'backwards' });
  }
}

// 채점 결과를 화면에 옮긴다. ① 제자리에서 맞음 · 틀림만(자리 이동 없음) ② 0.4초 뒤 번역 · 이유 · 해설을 펼친다.
function judge(fb, animate) {
  const sc = scroller();
  const body = $('.q-body', sc);
  const q = ctx.engine.question(fb.qid);
  fillFeedback(body, { ...fb, topics: q ? q.topics : [] }, { cond: !fb.correct, doubt: q ? q.doubt : false });
  for (const el of $$('.opt', body)) {
    unhaptic(el);
    el.removeAttribute('tabindex');
  }
  $('.q-opts', body).hidden = false;
  S.recall = false;
  body.classList.add('is-judged');
  body.classList.toggle('shake', animate && !fb.correct);
  // 맞혔으면 정답 이유 한 줄만, 깨끗하지 않았으면(오답 · 한국어 보기 · 찍었음) 전부 펼친다.
  S.level = fb.clean ? 'why' : 'all';
  S.gate = !fb.correct && uiPrefs().tapCorrect !== false;
  body.classList.toggle('need-tap', S.gate);
  if (S.gate) haptic($('.opt.is-correct', body));
  drawVerdict(fb);
  $('#q-bar').classList.add('is-judged');
  noteLog(fb);
  drawCta();
  clearTimeout(S.timer);
  if (!animate) reveal(S.level, false);
  else S.timer = setTimeout(() => reveal(S.level, true), reduced() ? 200 : 400);
}

function mount(card, animate) {
  clearTimeout(S.timer);
  const stage = $('#q-stage');
  const olds = $$('.q-scroll', stage);
  for (const o of olds) {
    o.dataset.old = '1';
    o.style.pointerEvents = 'none';
    o.setAttribute('aria-hidden', 'true');
  }
  const sc = document.createElement('div');
  sc.className = 'scroll q-scroll';
  sc.innerHTML = html`<div class="q-body">${bodyHTML({ qid: card.qid, chips: chipsOf(card), stemEn: card.stemEn, options: card.options })}</div>`;
  stage.append(sc);

  const now = performance.now();
  const settings = ctx.engine.settings.get();
  Object.assign(S, {
    card, fb: null, picked: null, gate: false, level: null, cellAt: null, doneAt: card.progress.done,
    mode: settings.answerMode === 'confirm' ? 'confirm' : 'instant',
    recall: !!settings.recallFirst && !card.answered,
    gradedAt: 0, shownAt: now, awayMs: 0, awayAt: document.hidden ? now : 0, acceptAt: now + ARRIVE_LOCK,
  });
  S.main = isMain(card);
  $('.q-opts', sc).hidden = S.recall;
  $$('.opt', sc).forEach(haptic);
  $('#q-star').setAttribute('aria-pressed', String(!!card.starred));
  $('#q-bar').classList.remove('is-judged');
  $('#q-verdict').innerHTML = '';
  drawHead();
  drawPeek(false);
  drawCta();

  const clear = () => olds.forEach((o) => o.remove());
  if (animate && olds.length) slideAnim(olds[olds.length - 1], sc, clear);
  else clear();

  if (card.answered) {
    // 앱이 꺼졌다 켜진 직후: 이미 답한 카드면 피드백을 그대로 다시 그린다.
    const fb = S.session.feedback();
    if (fb) {
      S.fb = fb;
      S.gradedAt = now - NEXT_LOCK;
      if (fb.peeked) drawPeek(true);
      judge(fb, false);
    }
  } else if (card.peeked) showKo(false);
}

function showKo(animate) {
  const ko = S.session.peek();
  const sc = scroller();
  if (!ko || !sc) return;
  S.card.peeked = true;
  fillKo($('.q-body', sc), ko);
  drawPeek(true);
  S.acceptAt = performance.now() + 300; // 펼쳐지며 보기가 밀리는 동안의 누름은 받지 않는다
  reveal('ko', animate);
}

function grade(id) {
  const now = performance.now();
  const away = S.awayMs + (S.awayAt ? now - S.awayAt : 0);
  let fb;
  try {
    fb = S.session.answer(id, { latencyMs: Math.max(0, Math.round(now - S.shownAt - away)) });
  } catch {
    toast('채점하지 못했어요. 보기를 다시 눌러 주세요.');
    return;
  }
  if (!fb) {
    finish(); // 세션이 닫혔다(날짜가 바뀐 경우)
    return;
  }
  S.fb = fb;
  S.gradedAt = now;
  judge(fb, true);
}

function onOption(opt, e) {
  const sc = scroller();
  if (!S.card || !sc || !sc.contains(opt)) return;
  if (S.fb) {
    // 틀린 뒤: 초록 정답 보기를 한 번 눌러야 다음으로 넘어갈 수 있다(한국어 해설을 읽은 눈이 영어 정답 문장으로 돌아오게).
    if (S.gate && opt.classList.contains('is-correct') && performance.now() - S.gradedAt > NEXT_LOCK) {
      S.gate = false;
      $('.q-body', sc).classList.remove('need-tap');
      unhaptic(opt);
      bump(opt);
      drawCta();
    }
    return;
  }
  if (performance.now() < S.acceptAt || (e && !cleanTap(e))) return;
  if (S.mode === 'instant') {
    grade(opt.dataset.id);
    return;
  }
  S.picked = opt.dataset.id;
  for (const el of $$('.opt', sc)) el.setAttribute('aria-checked', String(el === opt));
  drawCta();
}

function nudge() {
  const sc = scroller();
  const ok = sc && $('.opt.is-correct', sc);
  if (!ok) return;
  if (ok.offsetTop < sc.scrollTop || ok.offsetTop + ok.offsetHeight > sc.scrollTop + sc.clientHeight) {
    sc.scrollTo({ top: Math.max(0, ok.offsetTop - 12), behavior: reduced() ? 'auto' : 'smooth' });
  }
  bump(ok);
}

function onCta() {
  if (!S.card) return;
  if (!S.fb) {
    if (S.recall) {
      S.recall = false;
      const opts = $('.q-opts', scroller());
      opts.hidden = false;
      if (!reduced()) anim(opts, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      S.acceptAt = performance.now() + 300;
      drawCta();
    } else if (S.mode === 'confirm' && S.picked) grade(S.picked);
    return;
  }
  if (S.gate) {
    nudge();
    return;
  }
  if (performance.now() - S.gradedAt < NEXT_LOCK) return;
  clearTimeout(S.timer);
  const next = S.session.next();
  if (next) mount(next, true);
  else finish();
}

function onVerdict(e) {
  const b = e.target.closest('[data-act]');
  if (!b || !S.fb) return;
  if (b.dataset.act === 'guess') {
    if (!cleanTap(e)) return;
    const fb = S.session.markGuessed();
    if (!fb) return;
    S.fb = fb;
    noteLog(fb);
  }
  S.level = 'all';
  drawVerdict(S.fb);
  drawCta();
  reveal('all', true);
}

async function onClose() {
  const r = await openSheet({
    title: '그만할까요?',
    text: '푼 문제는 저장돼요. 홈에서 이어서 풀 수 있어요.',
    actions: [
      { id: 'stay', label: '계속 풀기', kind: 'primary' },
      { id: 'quit', label: '그만하기' },
    ],
  });
  if (r !== 'quit') return;
  clearTimeout(S.timer);
  clearTimeout(S.lockTimer);
  remember(null);
  nav.closeCover();
}

function finish({ fresh = false } = {}) {
  clearTimeout(S.timer);
  clearTimeout(S.lockTimer);
  const summary = S.session.summary();
  LS.del(LOG_KEY);
  remember(null);
  S.card = null;
  nav.showResult(summary, { swap: !fresh });
}

export function open(session, { swap = false, instant = false } = {}) {
  S.session = session;
  const card = session.current();
  if (!card) {
    finish({ fresh: !swap });
    return;
  }
  loadLog();
  $('#q-stage').innerHTML = '';
  mount(card, false);
  remember('quiz');
  if (swap) nav.swapCover($('#s-quiz'));
  else nav.openCover($('#s-quiz'), { instant });
}

export function init() {
  $('#q-close').addEventListener('click', onClose);
  $('#q-cta').addEventListener('click', onCta);
  $('#q-verdict').addEventListener('click', onVerdict);
  $('#q-star').addEventListener('click', () => {
    if (!S.card) return;
    S.card.starred = ctx.engine.toggleStar(S.card.qid);
    $('#q-star').setAttribute('aria-pressed', String(S.card.starred));
  });
  $('#q-peek').addEventListener('click', (e) => {
    if (e.target.closest('#q-peek-btn') && S.card && !S.fb && !S.card.peeked && cleanTap(e)) showKo(true);
  });
  const stage = $('#q-stage');
  stage.addEventListener('click', (e) => {
    const opt = e.target.closest('.opt');
    if (opt) onOption(opt, e);
  });
  stage.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && e.target.classList && e.target.classList.contains('opt')) {
      e.preventDefault();
      onOption(e.target, null);
    }
  });
  wireBody(stage, {
    open: (qid) => nav.openDetail(qid, S.fb ? S.fb.similar.map((s) => s.qid) : []),
    doubt: (qid) => ctx.engine.flagDoubt(qid),
  });
  // 화면을 내려 둔 시간은 응답 시간에서 뺀다.
  document.addEventListener('visibilitychange', () => {
    const now = performance.now();
    if (document.hidden) S.awayAt = now;
    else if (S.awayAt) {
      S.awayMs += now - S.awayAt;
      S.awayAt = 0;
    }
  });
}
