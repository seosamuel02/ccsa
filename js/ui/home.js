// 홈: 오늘 할 일을 보고 세션을 시작한다. 숫자는 전부 엔진(today)에서 온다.
import { $, $$, html, icon, fmtExam } from './dom.js';
import { ctx, nav, LS } from './ctx.js';
import { anim, spring, reduced, haptic, countTo } from './motion.js';
import { toast } from './sheet.js';

const SIZES = [10, 20, 30, 40];
const CELL = { mastered: 'k', box1: 'l', box2: 'l', box3: 'l', relearn: 'm' };
const MODE_LABEL = {
  leech: '자주 틀리는 문항', topic: '약한 주제', todayWrong: '오늘 틀린 문항', starred: '별표한 문항',
  final: '최종 점검', quick: '전체 빠른 확인', warmup: '워밍업', mockWrong: '모의고사 오답',
};
const DAY = 86400000;

let size = 20;
let last = null; // 지난번에 그린 값(바뀐 것만 움직이려고)

export function init() {
  const el = $('#s-home');
  el.innerHTML = html`<div class="scroll"><div class="home-scroll fill" id="home-body"></div></div>
    <div class="home-start" id="home-start"></div>`;
  el.addEventListener('click', onClick);
}

function title(t) {
  if (t.dDay > 0) return html`시험까지<span class="num">${t.dDay}</span>일`;
  return t.dDay === 0 ? '오늘 시험이에요' : '시험이 끝났어요';
}

function backupNote(t) {
  const seen = t.counts.total - t.counts.new;
  if (seen < 20) return null;
  const at = LS.get('ccsa.backupAt');
  if (!at) return '아직 백업한 적이 없어요.';
  const days = Math.floor((Date.now() - at) / DAY);
  return days >= 3 ? `마지막 백업이 ${days}일 전이에요.` : null;
}

function banners(t) {
  const out = [];
  const save = ctx.engine.saveStatus();
  if (!save.ok) {
    out.push(html`<div class="note err" role="alert">${icon('warn')}<span>${save.message || '기록을 저장하지 못했습니다.'}</span></div>`);
  } else if (ctx.store.volatile) {
    out.push(html`<div class="note warn" role="alert">${icon('warn')}<span>이 브라우저 설정에서는 기록이 저장되지 않아요. 창을 닫으면 사라져요.</span></div>`);
  }
  if (ctx.engine.notices().clockBack) {
    out.push(html`<button class="note warn" type="button" data-act="clock">${icon('warn')}<span>기기 날짜가 마지막 기록보다 앞이에요. <b>기기 날짜에 맞추기</b></span>${icon('chev', 'chev')}</button>`);
  }
  if (!ctx.standalone) {
    out.push(html`<button class="note" type="button" data-act="a2hs">${icon('plus')}<span><b>홈 화면에 추가</b>하면 기록이 지워지지 않아요</span>${icon('chev', 'chev')}</button>`);
  } else {
    const text = backupNote(t);
    if (text) out.push(html`<button class="note" type="button" data-act="backup">${icon('share')}<span>${text} <b>백업하기</b></span>${icon('chev', 'chev')}</button>`);
  }
  return out;
}

// 오늘의 주 학습은 엔진이 정한다(main.mode): 평소 '오늘 할 일', 시험 전날 '최종 점검', 당일 '워밍업'.
const MAIN_TITLE = { today: '오늘 할 일', final: '최종 점검', warmup: '워밍업' };

function todayFoot(t) {
  const more = t.main.mode === 'today' && t.due.new === 0 && t.quota.canAdd > 0
    ? html`<button class="btn-text" type="button" data-act="addnew">신규 ${Math.min(10, t.quota.canAdd)}개 더</button>`
    : '';
  const text = t.main.remaining > 0
    ? html`약 <b>${t.main.estMinutes}분</b> 남음`
    : t.goalMet ? html`<b>오늘 할 일을 다 했어요</b>` : '오늘 예정된 문항이 없어요';
  return html`<div class="today-foot"><span>${text}</span>${more}</div>`;
}

function todayList(t) {
  if (t.main.mode === 'today') {
    return html`<li>복습<b class="num">${t.due.review}</b></li><li>신규<b class="num">${t.due.new}</b></li><li>다시<b class="num">${t.due.relearn}</b></li>`;
  }
  return html`<li>남은 문항<b class="num">${Math.max(0, t.main.remaining - t.due.relearn)}</b></li><li>다시<b class="num">${t.due.relearn}</b></li><li>전체<b class="num">${t.main.total}</b></li>`;
}

function startArea(t) {
  if (t.mock) {
    return html`<button class="cta" type="button" data-act="mock-resume">모의고사 이어서<small>${t.mock.answered} / ${t.mock.total}</small></button>`;
  }
  if (t.session) {
    const name = MODE_LABEL[t.session.mode];
    return html`<div class="resume-alt"><button class="btn-text muted" type="button" data-act="discard">이 세션은 그만두고 새로 시작</button></div>
      <button class="cta" type="button" data-act="resume">${name ? `${name} ` : ''}이어서 풀기<small>${t.session.done} / ${t.session.total}</small></button>`;
  }
  const opt = t.sizes.find((s) => s.size === size);
  const cta = opt && opt.count > 0
    ? html`<button class="cta" type="button" data-act="start">${opt.count}문항 시작<small>약 ${opt.minutes}분</small></button>`
    : html`<button class="cta" type="button" data-act="start" aria-disabled="true">${t.goalMet ? '오늘 할 일을 다 했어요' : '지금 낼 문항이 없어요'}</button>`;
  return html`<div class="seg seg-count" role="radiogroup" aria-label="한 번에 풀 문항 수" style="--n:4;--i:${SIZES.indexOf(size)}">
      <span class="seg-thumb"></span>
      ${SIZES.map((n) => html`<button type="button" role="radio" aria-checked="${String(n === size)}" data-size="${n}">${n}</button>`)}
    </div>${cta}`;
}

export function render({ animate = false } = {}) {
  const e = ctx.engine;
  const t = e.today();
  size = SIZES.includes(t.lastSize) ? t.lastSize : 20;
  const all = t.main.total;
  const done = Math.max(0, all - t.main.remaining);
  const v = all ? Math.round((done / all) * 100) : 0;
  const c = t.counts;
  const inReview = c.box1 + c.box2 + c.box3;
  const cells = e.list().filter((r) => r.status !== 'dup').map((r) => CELL[r.status] || '');
  const from = animate && last ? last : null;

  $('#home-body').innerHTML = html`
    <header class="home-head">
      <h1 class="home-title">${title(t)}</h1>
      <p class="home-sub">${fmtExam(t.examAt)} · CCSA R82</p>
      <p class="home-guide">${t.guide}${t.restDay ? ' · 오늘은 쉬는 날' : ''}</p>
    </header>
    ${banners(t)}
    <section class="card" aria-labelledby="h-today">
      <div class="row-between">
        <h2 id="h-today">${MAIN_TITLE[t.main.mode] || '오늘 할 일'}</h2>
        <p class="today-count"><b class="num" id="today-done">${done}</b>/ ${all}문항</p>
      </div>
      <div class="bar" role="img" aria-label="${all}문항 중 ${done}문항 함"><i id="today-bar" style="--v:${from ? from.v : v}%"></i></div>
      <ul class="today-list">${todayList(t)}</ul>
      ${todayFoot(t)}
    </section>
    <section class="card" aria-labelledby="h-map">
      <div class="row-between">
        <h2 id="h-map">${c.total}문항</h2>
        <button class="link" type="button" data-act="plate">번호판 보기${icon('chev')}</button>
      </div>
      <div class="grid" id="map" role="img" aria-label="문항별 상태. 숙달 ${c.mastered}, 복습 중 ${inReview}, 오늘 다시 ${c.learning}, 새 문항 ${c.new}">${cells.map((k) => html`<i class="${k}"></i>`)}</div>
      <ul class="legend">
        <li class="k"><i></i>숙달 <b>${c.mastered}</b></li>
        <li class="l"><i></i>복습 중 <b>${inReview}</b></li>
        <li class="m"><i></i>오늘 다시 <b>${c.learning}</b></li>
        <li><i></i>새 문항 <b>${c.new}</b></li>
      </ul>
    </section>
    ${extraRows(t)}`;
  $('#home-start').innerHTML = startArea(t);
  haptic($('#home-start .cta'));

  if (from) showChanges(from, cells, done, v);
  last = { cells, done, v };
}

// 모의고사로 가는 줄. 실전 단계(D-3 · D-2)에는 그날 치를 모의고사를 알려 준다.
function extraRows(t) {
  if (!nav.mockReady || t.phase === 'after' || t.phase === 'examDay') return '';
  const m = t.mockToday;
  const sub = !m ? '시험처럼 시간 재고 풀기' : m.done ? `오늘 모의고사 ${m.variant}를 치렀어요` : `오늘은 모의고사 ${m.variant}를 치르는 날이에요`;
  return html`<button class="rowcard pressable" type="button" data-act="mock">
    <span><b>모의고사</b><span>${sub}</span></span>${icon('chev', 'chev')}</button>`;
}

// 세션을 마치고 돌아왔을 때: 바뀐 지도 칸만 차례로 켜지고, 오늘 한 문항 수가 세어 올라가고, 막대가 자란다.
function showChanges(from, cells, done, v) {
  requestAnimationFrame(() => {
    const bar = $('#today-bar');
    if (bar) bar.style.setProperty('--v', `${v}%`);
  });
  if (reduced()) return;
  countTo($('#today-done'), from.done, done);
  const nodes = $$('#map i');
  const s = spring('bouncy');
  let k = 0;
  cells.forEach((cls, i) => {
    if (cls === from.cells[i] || !nodes[i]) return;
    anim(nodes[i], [{ transform: 'scale(.6)', opacity: 0.3 }, { transform: 'scale(1)', opacity: 1 }], {
      ...s, delay: 240 + Math.min(k++, 45) * 30, fill: 'backwards',
    });
  });
}

function pickSize(n) {
  size = n;
  ctx.engine.settings.set({ sessionSize: n });
  const t = ctx.engine.today();
  $('#home-start').innerHTML = startArea(t);
  haptic($('#home-start .cta'));
}

function onClick(e) {
  const b = e.target.closest('[data-act],[data-size]');
  if (!b || b.getAttribute('aria-disabled') === 'true') return;
  if (b.dataset.size) return pickSize(+b.dataset.size);
  const eng = ctx.engine;
  switch (b.dataset.act) {
    case 'start': nav.startSession({ mode: ctx.engine.today().main.mode, size }); break;
    case 'resume': nav.resumeSession(); break;
    case 'discard': eng.discardSession(); render(); break;
    case 'plate': nav.tab('browse', { view: 'plate' }); break;
    case 'mock': nav.openMock(); break;
    case 'mock-resume': nav.openMock({ resume: true }); break;
    case 'a2hs': nav.a2hsSheet(); break;
    case 'backup': nav.tab('prefs', { open: 'export' }); break;
    case 'clock': eng.resyncClock(); render(); toast('기기 날짜에 맞췄어요.'); break;
    case 'addnew': {
      const r = eng.addNew(10);
      if (r.ok) toast(`새 문항 ${r.added}개를 오늘 할 일에 더했어요.`);
      else toast(r.reason === 'cap' ? '오늘 넣을 수 있는 새 문항을 다 넣었어요.' : r.reason === 'too-late' ? '이제는 새 문항을 넣지 않아요.' : '남은 새 문항이 없어요.');
      render();
      break;
    }
    default:
  }
}
