// 세션 끝: 이번 세션에 한 일과 오늘 남은 양. 정답률을 크게 띄우지 않는다(새 문항이 많은 날은 낮게 나오는 것이 정상).
import { $, html, icon } from './dom.js';
import { ctx, nav } from './ctx.js';
import { lockInput } from './motion.js';

let sum = null;

// 시험 당일 워밍업 뒤에는 통계 대신 확인 목록만 보여 준다(learn_spec 11장). 이 뒤로는 앱을 다시 열지 않는다.
function renderExamDay() {
  $('#s-result').innerHTML = html`
    <div class="scroll"><div class="res-scroll fill">
      <h1 class="res-title">워밍업 끝<small>이제 앱을 닫고 시험장으로 가요.</small></h1>
      <section class="card" aria-labelledby="h-chk">
        <h2 id="h-chk">가기 전에</h2>
        <ul class="kv" style="margin-top:6px">
          <li>신분증</li><li>예약 확인 메일에 적힌 도착 시간</li><li>시험 시간<b>105<small>분 · 100문항</small></b></li>
        </ul>
      </section>
      <section class="card" aria-labelledby="h-in">
        <h2 id="h-in">시험 중에</h2>
        <ul class="kv" style="margin-top:6px">
          <li>모르는 문제도 답을 고르고 넘어가요. 오답 감점이 없어요.</li>
          <li>보기를 끝까지 읽어요. 가장 알맞은 답을 고르는 문제예요.</li>
          <li>처음 보는 문제는 보기마다 틀린 이유를 떠올려 지워 나가요.</li>
        </ul>
      </section>
    </div></div>
    <div class="foot"><button class="cta" type="button" data-act="done">닫기</button></div>`;
}

function render() {
  const s = sum;
  if (s.mode === 'warmup' && s.endedBy !== 'day-changed') {
    renderExamDay();
    return;
  }
  const t = ctx.engine.today();
  const r = s.remaining;
  const isToday = s.mode === 'today';
  // [이어서]는 방금 한 것이 오늘의 주 학습(평소 '오늘 할 일', 전날 '최종 점검', 당일 '워밍업')이고 남은 것이 있을 때만 둔다.
  const main = s.main || t.main;
  const next = s.mode === main.mode && main.remaining > 0 ? t.sizes.find((x) => x.size === t.lastSize) : null;
  const title = s.endedBy === 'day-changed' ? '날짜가 바뀌어 세션을 닫았어요' : s.goalMet ? '오늘 할 일을 다 했어요' : '세션을 마쳤어요';
  const small = s.goalMet ? '오늘은 여기까지예요.' : main.remaining > 0 ? `오늘 남은 할 일 ${main.remaining}문항 · 약 ${main.estMinutes}분` : '';

  const rows = [];
  if (isToday || s.reviewFirst.total) rows.push(['복습 첫 시도 정답', html`${s.reviewFirst.correct} <small>/ ${s.reviewFirst.total}</small>`]);
  if (isToday || s.newCount) rows.push(['새 문항', html`${s.newCount}<small>개 · 처음에 맞힘 ${s.newClean}</small>`]);
  if (s.practice.total) rows.push(['연습 정답', html`${s.practice.correct} <small>/ ${s.practice.total}</small>`]);
  rows.push(['다시 맞힌 문항', html`${s.relearned}<small>개</small>`]);
  rows.push(['다음 세션으로 넘어간 문항', html`${s.carried}<small>개</small>`]);

  $('#s-result').innerHTML = html`
    <div class="scroll"><div class="res-scroll fill">
      <h1 class="res-title">${title}${small ? html`<small>${small}</small>` : ''}</h1>
      <section class="card" aria-labelledby="h-res">
        <h2 id="h-res">이번 세션</h2>
        <ul class="kv" style="margin-top:6px">${rows.map(([k, v]) => html`<li>${k}<b>${v}</b></li>`)}</ul>
      </section>
      ${!s.goalMet && main.mode === 'today' && r.total > 0
        ? html`<section class="card" aria-labelledby="h-left">
            <div class="row-between"><h2 id="h-left">오늘 남은 할 일</h2><p class="today-count">약 <b class="num">${r.estMinutes}</b>분</p></div>
            <ul class="today-list" style="margin-top:12px">
              <li>복습<b class="num">${r.review}</b></li><li>신규<b class="num">${r.new}</b></li><li>다시<b class="num">${r.relearn}</b></li>
            </ul>
          </section>`
        : ''}
      ${s.wrong.length
        ? html`<p class="group-title">틀렸거나 한국어를 본 문항 ${s.wrong.length}개</p>
            <div class="group">${s.wrong.map(
              (w) => html`<button class="row qrow" type="button" data-open="${w.qid}"><span class="qn">${w.qid}</span><span class="qt" lang="en">${w.stemEn}</span>${icon('chev', 'chev')}</button>`,
            )}</div>`
        : ''}
    </div></div>
    <div class="foot">
      ${next && next.count > 0
        ? html`<button class="cta" type="button" data-act="more">이어서 ${next.count}문항<small>약 ${next.minutes}분</small></button>
            <button class="cta alt" type="button" data-act="done">끝</button>`
        : main.remaining === 0
          ? html`<button class="cta" type="button" data-act="extra">더 풀기 ${t.lastSize}문항<small>안 푼 · 자주 틀린 문항부터</small></button>
            <button class="cta alt" type="button" data-act="done">${s.goalMet ? '홈으로' : '끝'}</button>`
          : html`<button class="cta" type="button" data-act="done">${s.goalMet ? '홈으로' : '끝'}</button>`}
    </div>`;
}

function onClick(e) {
  const b = e.target.closest('[data-act],[data-open]');
  if (!b || !sum) return;
  if (b.dataset.open) {
    nav.openDetail(b.dataset.open, sum.wrong.map((w) => w.qid));
  } else if (b.dataset.act === 'extra') {
    const t = ctx.engine.today();
    if (!nav.startSession({ mode: 'more', size: t.lastSize }, { swap: true })) nav.closeCover();
  } else if (b.dataset.act === 'more') {
    const t = ctx.engine.today();
    if (!nav.startSession({ mode: t.main.mode, size: t.lastSize }, { swap: true })) nav.closeCover();
  } else nav.closeCover();
}

export function init() {
  $('#s-result').addEventListener('click', onClick);
}

export function show(summary, { swap = false } = {}) {
  sum = summary;
  render();
  if (swap && nav.depth() > 0) nav.swapCover($('#s-result'));
  else nav.openCover($('#s-result'));
  // '끝내기'를 두 번 눌러 같은 자리의 [이어서]까지 눌리지 않게 조금 더 잠근다.
  lockInput(650);
}
