// 모의고사(learn_spec 10장): 시작 시트 → 풀이(영어만, 채점은 제출한 뒤) → 결과.
// 문항 구성 · 제한 시간 · 채점 · 일정 반영은 엔진이 한다. 여기서는 보여 주고 누름을 받는다.
import { $, $$, html, icon, fmtMD } from './dom.js';
import { ctx, nav } from './ctx.js';
import { anim, reduced, slideAnim, cleanTap, haptic, lockInput } from './motion.js';
import { bodyHTML } from './qview.js';
import { openSheet, confirmSheet, closeSheets, toast } from './sheet.js';
import { drawResult, mockName, limitText } from './mockresult.js';
import { syncSoon } from './devsync.js';

export const ready = true;

const VARIANTS = ['A', 'B', 'mini'];
const LOW_MS = 5 * 60000; // 남은 시간이 이보다 적으면 빨갛게
const ARRIVE_LOCK = 200; // 문항이 바뀐 직후의 누름은 받지 않는다([다음]을 누르던 손가락이 보기에 닿는 일 방지)
const M = { mock: null, i: 0, total: 0, timer: 0, acceptAt: 0, result: null };

const screen = () => $('#s-mock');
const panel = () => $('#mk-stage > .q-scroll:not([data-old])');
// 새로 고침 뒤 바로 이어 가려고 적어 둔다(shell이 읽는다).
function remember(on) {
  try {
    if (on) sessionStorage.setItem('ccsa.view', 'mock');
    else if (sessionStorage.getItem('ccsa.view') === 'mock') sessionStorage.removeItem('ccsa.view');
  } catch {
    // 못 적어도 홈의 '모의고사 이어서 풀기'로 돌아올 수 있다.
  }
}

// ── 시작 시트 ──
function planHTML(variant) {
  const p = ctx.engine.mockPlan(variant);
  const lines = [];
  if (!p.ready) lines.push('아직 푼 문항이 없어 모의고사를 만들 수 없어요. 오늘 할 일부터 시작해요.');
  else {
    if (variant === 'B') lines.push(p.hasA ? 'A에 안 나온 문항과, A에서 틀렸거나 표시한 문항이 나와요.' : 'A를 아직 치르지 않아 A와 같은 방식으로 뽑아요.');
    if (p.unseen > 0) lines.push(`아직 한 번도 안 본 문항 ${p.unseen}개는 나오지 않아요.`);
  }
  return html`<div class="big" style="margin:8px 0 4px">${p.total}<small>문항 · ${limitText(p.limitMs)}</small></div>
    ${lines.map((l) => html`<p>${l}</p>`)}`;
}

function startSheet(pick = null) {
  const e = ctx.engine;
  const t = e.today();
  // 모의고사 탭에서 고른 것이 있으면 그것을, 실전 단계(D-3 · D-2)에는 그날 치를 것을, 그 밖에는 짧은 미니를 먼저 골라 둔다.
  let variant = VARIANTS.includes(pick) ? pick : t.mockToday && !t.mockToday.done ? t.mockToday.variant : 'mini';
  const past = e.mockResults();
  return openSheet({
    title: '모의고사',
    body: html`
      <div class="seg" role="radiogroup" aria-label="모의고사 종류" id="mk-variant" style="--n:3;--i:${VARIANTS.indexOf(variant)}">
        <span class="seg-thumb"></span>
        ${VARIANTS.map((v) => html`<button type="button" role="radio" aria-checked="${String(v === variant)}" data-variant="${v}">${v === 'mini' ? '미니' : v}</button>`)}
      </div>
      <div id="mk-plan">${planHTML(variant)}</div>
      <ul class="mk-rules">
        <li>영어만 나오고, 채점은 제출한 뒤에 해요.</li>
        <li>시작하면 멈출 수 없어요. 앱을 내려도 시간은 흘러요.</li>
        <li>문항당 평균 63초예요. 외운 문항은 30초 안에 넘기고 처음 보는 문항에 시간을 남겨요.</li>
        <li>처음 지나갈 때 답을 꼭 골라 두세요. 오답 감점이 없어요.</li>
        ${t.session ? html`<li>풀던 세션은 닫혀요. 답한 것은 저장돼 있어요.</li>` : ''}
      </ul>
      ${past.length
        ? html`<div class="group" style="background:var(--fill)">${past.map((m) => html`<button class="row" type="button" data-result="${m.id}">
            <span class="row-main"><b>${mockName(m.variant)}</b><span>${fmtMD(m.day)} · ${m.correct} / ${m.total}</span></span>
            <span class="row-val"><b class="num">${m.pct}%</b>${icon('chev', 'chev')}</span></button>`)}</div>`
        : ''}`,
    actions: [
      {
        id: 'start', label: '시작', kind: 'primary',
        run: (close) => {
          const mock = e.mockPlan(variant).ready ? e.startMock({ variant }) : null;
          if (!mock) {
            toast('낼 문항이 없어요. 오늘 할 일로 문항을 먼저 풀어 주세요.');
            return;
          }
          close('start');
          enter(mock);
        },
      },
      { id: 'close', label: '닫기' },
    ],
    onMount: (sheet, close) => {
      const sync = () => $('[data-act="start"]', sheet).setAttribute('aria-disabled', String(!e.mockPlan(variant).ready));
      sync();
      sheet.addEventListener('click', (ev) => {
        const v = ev.target.closest('[data-variant]');
        if (v) {
          variant = v.dataset.variant;
          const seg = $('#mk-variant', sheet);
          seg.style.setProperty('--i', VARIANTS.indexOf(variant));
          for (const b of $$('button', seg)) b.setAttribute('aria-checked', String(b === v));
          $('#mk-plan', sheet).innerHTML = planHTML(variant);
          sync();
          return;
        }
        const r = ev.target.closest('[data-result]');
        if (r) {
          close('result');
          open({ result: r.dataset.result });
        }
      });
    },
  });
}

// ── 풀이 화면 ──
function shellHTML() {
  return html`
    <div class="q-head">
      <header class="q-top">
        <button class="icon-btn pressable" type="button" data-act="close" aria-label="나가기"><span>${icon('close')}</span></button>
        <button class="mk-status" type="button" data-act="list" aria-label="문항 목록 열기">
          <span class="q-count num">Q <span id="mk-count"></span></span>
          <span class="mk-left"><span class="mk-time num" id="mk-time"></span><small> 남음</small></span>
        </button>
        <button class="icon-btn pressable" type="button" data-act="mark" id="mk-mark" aria-label="나중에 다시 보기 표시" aria-pressed="false"><span>${icon('flag')}</span></button>
      </header>
      <div class="bar mk-bar" id="mk-bar" role="img"><i></i></div>
    </div>
    <div class="q-stage" id="mk-stage"></div>
    <footer class="q-bar">
      <div class="mk-nav">
        <button class="cta alt" type="button" data-act="prev">이전</button>
        <button class="cta" type="button" data-act="next">다음</button>
      </div>
    </footer>`;
}

const clockText = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function drawBar() {
  const answered = M.mock.overview().filter((x) => x.answered).length;
  const bar = $('#mk-bar');
  bar.firstElementChild.style.setProperty('--v', `${(answered / M.total) * 100}%`);
  bar.setAttribute('aria-label', `${M.total}문항 중 ${answered}문항에 답함`);
}

function drawMark(marked) {
  $('#mk-mark').setAttribute('aria-pressed', String(!!marked));
  const meta = $('.q-meta', panel());
  if (meta) meta.innerHTML = marked ? html`<span class="chip warn">나중에 다시 보기</span>` : '';
}

function tick() {
  if (!M.mock) return;
  const ms = M.mock.remainingMs();
  const el = $('#mk-time');
  if (el) {
    el.textContent = clockText(ms);
    el.classList.toggle('low', ms <= LOW_MS);
  }
  if (ms <= 0) finish();
}

function stopTimer() {
  clearInterval(M.timer);
  M.timer = 0;
}

// i번째 문항을 보여 준다. dir: 1 다음 · -1 이전 · 0 건너뛰기(목록에서 고름)
function show(i, dir) {
  const v = M.mock.goto(i);
  if (!v) {
    gone();
    return;
  }
  M.i = i;
  const stage = $('#mk-stage');
  const olds = $$('.q-scroll', stage);
  for (const o of olds) {
    o.dataset.old = '1';
    o.style.pointerEvents = 'none';
    o.setAttribute('aria-hidden', 'true');
  }
  const sc = document.createElement('div');
  sc.className = 'scroll q-scroll';
  // 시험 화면처럼 영어 문제와 보기만. 문제집 번호 · 상태는 보여 주지 않는다.
  sc.innerHTML = html`<div class="q-body">${bodyHTML({ qid: v.qid, stemEn: v.stemEn, options: v.options, showNo: false })}</div>`;
  for (const el of $$('.opt', sc)) {
    el.setAttribute('aria-checked', String(el.dataset.id === v.selectedId));
    haptic(el);
  }
  stage.append(sc);
  const clear = () => olds.forEach((o) => o.remove());
  if (dir && olds.length) slideAnim(olds[olds.length - 1], sc, clear, dir);
  else {
    clear();
    if (olds.length && !reduced()) anim(sc, [{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
  }
  M.acceptAt = performance.now() + ARRIVE_LOCK;
  $('#mk-count').innerHTML = html`<b>${i + 1}</b> / ${M.total}`;
  $('[data-act="prev"]', screen()).setAttribute('aria-disabled', String(i === 0));
  $('[data-act="next"]', screen()).textContent = i === M.total - 1 ? '끝 · 제출 확인' : '다음';
  drawMark(v.marked);
  drawBar();
  tick();
}

function pick(opt, e) {
  const sc = panel();
  if (!M.mock || !sc || !sc.contains(opt)) return;
  if (performance.now() < M.acceptAt || (e && !cleanTap(e))) return;
  const id = opt.dataset.id;
  const v = M.mock.select(M.i, id);
  if (!v) {
    gone();
    return;
  }
  if (v.selectedId !== id) {
    finish(); // 시간이 끝나 답이 바뀌지 않았다
    return;
  }
  for (const el of $$('.opt', sc)) el.setAttribute('aria-checked', String(el === opt));
  drawBar();
}

// 문항 목록: 답함 · 안 답함 · 표시. 끝까지 갔을 때도 이 목록으로 남은 것을 확인하고 제출한다.
async function overview(atEnd) {
  const rows = M.mock.overview();
  const open = rows.filter((x) => !x.answered).length;
  const marked = rows.filter((x) => x.marked).length;
  const r = await openSheet({
    title: atEnd ? '끝까지 왔어요' : '문항 목록',
    text: `답함 ${rows.length - open} · 안 답함 ${open} · 표시 ${marked}`,
    body: html`<div class="mk-grid">${rows.map((x) => html`<button type="button" data-go="${x.index}"
      class="${x.answered ? 'a' : ''}${x.marked ? ' f' : ''}${x.index === M.i ? ' cur' : ''}"
      aria-label="${x.index + 1}번, ${x.answered ? '답함' : '안 답함'}${x.marked ? ', 표시함' : ''}">${x.index + 1}</button>`)}</div>
      <p style="font-size:14px">파란 칸은 답한 문항, 주황 점은 나중에 다시 보려고 표시한 문항이에요.</p>`,
    actions: [
      { id: 'submit', label: '제출하기', kind: 'primary' },
      { id: 'stay', label: '계속 풀기' },
    ],
    onMount: (sheet, close) => {
      // 지금 문항의 칸이 보이게 목록을 내려 둔다(바깥 틀은 건드리지 않게 안쪽 스크롤 값만 고친다).
      const box = $('.sheet-body', sheet);
      const cur = $('.cur', sheet);
      if (cur) box.scrollTop += cur.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - cur.offsetHeight) / 2;
      sheet.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-go]');
        if (b) close(`go:${b.dataset.go}`);
      });
    },
  });
  if (!M.mock) return; // 그사이 시간이 끝났다
  if (r && r.startsWith('go:')) show(+r.slice(3), 0);
  else if (r === 'submit') confirmSubmit();
}

// 제출 확인. 목록 시트의 [제출하기] 자리(아래에서 두 번째)에는 [계속 풀기]를 둔다
// (같은 자리를 한 번 더 눌러 경고를 못 본 채 제출되는 일을 막는다. [채점 없이 그만두기] 확인과 같은 방식).
async function confirmSubmit() {
  const open = M.mock.unanswered();
  const r = await openSheet(
    open.length
      ? {
          title: '안 답한 문항이 있어요',
          text: [`${open.length}문항에 답을 고르지 않았어요. 그대로 내면 오답으로 처리돼요.`, '오답 감점이 없으니 모르는 문제도 답을 골라 두는 쪽이 좋아요.'],
          actions: [
            { id: 'go', label: '안 답한 문항으로 가기', kind: 'primary' },
            { id: 'stay', label: '계속 풀기' },
            { id: 'submit', label: '그대로 제출' },
          ],
        }
      : {
          title: '제출할까요?',
          text: '모든 문항에 답했어요. 제출하면 채점하고 복습 일정에 반영해요.',
          actions: [
            { id: 'stay', label: '계속 풀기' },
            { id: 'submit', label: '제출', kind: 'primary' },
          ],
        },
  );
  if (!M.mock) return;
  if (r === 'go') show(open[0], 0);
  else if (r === 'submit') finish();
}

// 채점 없이 그만두기의 확인. 앞 시트에서는 이 버튼이 맨 아래에 있었으니 여기서는 맨 아래를 '돌아가기'로 둔다
// (같은 자리를 두 번 눌러 답이 사라지는 일을 막는다).
const confirmDrop = () =>
  confirmSheet({
    title: '채점 없이 그만둘까요?',
    text: '이 모의고사에서 고른 답이 모두 사라지고 기록에 남지 않아요.',
    ok: '그만두기', cancel: '돌아가기', danger: true,
  });

async function onClose() {
  const r = await openSheet({
    title: '모의고사를 나갈까요?',
    text: '나가 있어도 시간은 계속 흘러요. 홈에서 이어서 풀 수 있어요.',
    actions: [
      { id: 'stay', label: '계속 풀기', kind: 'primary' },
      { id: 'leave', label: '잠깐 나가기' },
      { id: 'drop', label: '채점 없이 그만두기' },
    ],
  });
  if (!M.mock) return;
  if (r === 'leave') {
    leave();
    return;
  }
  if (r !== 'drop' || !(await confirmDrop()) || !M.mock) return;
  ctx.engine.abandonMock();
  leave();
  toast('모의고사를 채점 없이 그만뒀어요.');
}

// 모의고사를 채점하기 전에는(푸는 중이거나, 시간이 끝났는데 아직 채점하지 않은 동안) 해설이 보이는 화면과 다른 학습 세션을 열지 않는다.
// 막았으면 true. shell이 문항 상세 · 세션 시작 앞에서 부른다.
export function blocked() {
  const live = ctx.engine.today().mock;
  if (!live) return false;
  if (!$('#sheets').children.length) askLive(live.remainingMs <= 0); // 이미 시트가 떠 있으면 또 띄우지 않는다
  return true;
}

// over: 시간이 끝나 채점만 남은 모의고사
async function askLive(over) {
  const r = await openSheet(
    over
      ? {
          title: '시간이 끝난 모의고사가 있어요',
          text: '채점하기 전에는 해설을 보거나 다른 문제를 풀 수 없어요.',
          actions: [
            { id: 'go', label: '채점하기', kind: 'primary' },
            { id: 'drop', label: '채점 없이 그만두기' },
          ],
        }
      : {
          title: '모의고사가 진행 중이에요',
          text: '제출하기 전에는 해설을 보거나 다른 문제를 풀 수 없어요. 나와 있는 동안에도 시간은 흘러요.',
          actions: [
            { id: 'go', label: '이어 풀기', kind: 'primary' },
            { id: 'drop', label: '채점 없이 그만두기' },
          ],
        },
  );
  if (r === 'go') open({ grade: over }); // 시간이 끝난 모의고사의 [채점하기]는 열자마자 채점해 결과를 보여 준다
  else if (r === 'drop') drop();
}

// [채점 없이 그만두기](모의고사 화면 밖): 확인을 거쳐 버린다. 막는 시트와 홈(시간이 끝난 모의고사)이 부른다.
export async function drop() {
  if (!(await confirmDrop()) || !ctx.engine.today().mock) return;
  ctx.engine.abandonMock();
  M.mock = null;
  stopTimer();
  remember(false);
  nav.refresh();
  toast('모의고사를 채점 없이 그만뒀어요.');
}

function leave() {
  M.mock = null;
  stopTimer();
  remember(false);
  nav.closeCover();
}

// 엔진에 진행 중인 모의고사가 더는 없다(다른 창에서 제출했거나 기록을 가져온 경우).
function gone() {
  closeSheets();
  leave();
  toast('이 모의고사는 이미 끝났어요.');
}

// 제출(직접 누르거나 시간이 끝나서) → 채점 → 결과
function finish() {
  if (!M.mock) return;
  const mock = M.mock;
  M.mock = null;
  stopTimer();
  closeSheets();
  remember(false);
  const r = mock.submit();
  if (!r) {
    nav.closeCover();
    return;
  }
  showResult(r);
  syncSoon(); // 기기 연동을 켜 둔 경우 채점한 기록을 곧 맞춘다
}

function showResult(r) {
  M.result = r;
  const el = screen();
  drawResult(el, r, ctx.engine.mockReview(r.id));
  lockInput(500); // 제출을 누르던 자리에 결과 화면의 버튼이 온다
  if (el.hidden) nav.openCover(el);
  else if (!reduced()) anim(el, [{ opacity: 0.3 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
}

function enter(mock, { instant = false } = {}) {
  M.mock = mock;
  M.result = null;
  const info = mock.info();
  M.total = info.total;
  const el = screen();
  el.innerHTML = shellHTML();
  remember(true);
  show(Math.min(Math.max(0, info.index ?? 0), info.total - 1), 0);
  if (!M.mock) return; // 시간이 이미 끝나 있어서 바로 제출됐다(결과 화면이 떠 있다)
  stopTimer();
  M.timer = setInterval(tick, 500);
  if (el.hidden) nav.openCover(el, { instant });
}

// 홈 · 진행 화면에서 부른다. result: 지난 모의고사의 id(결과만 다시 본다).
// 시간이 끝났는데 아직 채점하지 않은 모의고사는 막는 시트([채점하기] · [채점 없이 그만두기])로 먼저 묻는다(검수 N-3).
// grade: 묻지 않고 바로 채점한다(홈의 [시간이 끝난 모의고사 채점하기] · 막는 시트의 [채점하기] · 시험 화면에서 꺼졌다 다시 열린 경우).
export function open({ instant = false, result = null, grade = false, variant = null } = {}) {
  if (result) {
    const r = ctx.engine.mockResult(result);
    if (r) showResult(r);
    return;
  }
  const live = ctx.engine.resumeMock();
  if (!live) startSheet(variant);
  else if (grade || live.remainingMs() > 0) enter(live, { instant });
  else if (!$('#sheets').children.length) askLive(true);
}

function onClick(e) {
  const opt = e.target.closest('.opt');
  if (opt) {
    pick(opt, e);
    return;
  }
  const open1 = e.target.closest('[data-open]');
  if (open1 && M.result) {
    nav.openDetail(open1.dataset.open, M.result.items.filter((x) => !x.correct || x.marked).map((x) => x.qid));
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b || b.getAttribute('aria-disabled') === 'true') return;
  const act = b.dataset.act;
  if (act === 'done') nav.closeCover();
  else if (act === 'review' && M.result) nav.startSession({ mode: 'mockWrong', mockId: M.result.id }, { swap: true });
  if (!M.mock) return;
  if (act === 'close') onClose();
  else if (act === 'list') overview(false);
  else if (act === 'mark') {
    const v = M.mock.mark(M.i);
    if (v) drawMark(v.marked);
    else gone();
  } else if (act === 'prev' && M.i > 0) show(M.i - 1, -1);
  else if (act === 'next') {
    if (M.i < M.total - 1) show(M.i + 1, 1);
    else overview(true);
  }
}

export function init() {
  const el = screen();
  el.addEventListener('click', onClick);
  el.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && e.target.classList && e.target.classList.contains('opt')) {
      e.preventDefault();
      pick(e.target, null);
    }
  });
  // 앱을 내렸다 올리면 남은 시간을 바로 맞춘다(시간이 끝났으면 제출된다).
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
}
