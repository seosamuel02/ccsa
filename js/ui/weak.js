// 약점: 예정에 없는 연습을 고른다. 맞혀도 복습 단은 그대로고 틀리면 오늘 다시 나온다(엔진 규칙).
import { $, html, icon, pct } from './dom.js';
import { ctx, nav } from './ctx.js';

const row = (attrs, name, sub, value, off) => html`<button class="row" type="button" ${attrs} aria-disabled="${String(!!off)}">
  <span class="row-main"><b>${name}</b><span>${sub}</span></span>
  <span class="row-val">${value}${icon('chev', 'chev')}</span></button>`;
const count = (n) => html`<b class="num">${n}</b>문항`;

export function render() {
  const t = ctx.engine.today();
  const w = t.weak;
  const extra = [];
  // 시험 전날 · 당일에 쓰는 목록(learn_spec 11장). 그날이 아니어도 남은 것이 있으면 연습으로 풀 수 있다.
  // 시험 전날: 최종 점검(홈의 시작 버튼)을 한 바퀴 돌고 시간이 남으면 숙달 문항을 빠르게 훑는다(learn_spec 11장).
  if (t.phase === 'final') {
    extra.push(row(html`data-mode="quick"`, '전체 빠른 확인', '숙달한 문항을 무작위로 한 번씩', '', false));
  }
  // 시험 날의 주 학습은 '오늘 할 일'이라 워밍업은 여기서 고른다(12-22).
  if (t.phase === 'examDay') {
    extra.push(row(html`data-mode="warmup"`, '워밍업', '자주 틀림 · 어제부터 틀린 문항 · 30문항까지', count(t.warmup.remaining), t.warmup.remaining === 0));
  }
  // 마지막 모의고사에서 틀렸거나 표시한 문항(치른 적이 있을 때만 줄이 생긴다)
  const rv = nav.mockReady ? ctx.engine.mockReview() : null;
  const mockRow = rv && rv.total > 0
    ? row(html`data-mode="mockWrong" data-mock="${rv.mockId}"`, '모의고사 오답', rv.remaining > 0 ? '마지막 모의고사에서 틀렸거나 표시한 문항' : '모두 한 번씩 다시 풀었어요', count(rv.remaining > 0 ? rv.remaining : rv.total), false)
    : '';
  $('#s-weak').innerHTML = html`<div class="scroll"><div class="weak-body fill">
    <header class="page-head" style="padding-left:2px;padding-right:2px">
      <h1 class="page-title">약점</h1>
      <p class="page-sub">예정에 없는 연습이에요. 맞혀도 복습 단은 그대로고, 틀리면 오늘 다시 나와요.</p>
    </header>
    <div class="q-spacer"></div>
    ${extra.length ? html`<p class="group-title">${t.phase === 'examDay' ? '시험 당일' : '시험 전날'}</p><div class="group">${extra}</div>` : ''}
    <p class="group-title">약한 주제</p>
    <div class="group">${w.topics.length
      ? w.topics.map((x) => row(html`data-mode="topic" data-topic="${x.topic}"`, x.topicKo || x.topic, `최근 복습 ${x.n}번 중 ${x.clean}번 맞힘`, html`<b class="num">${pct(x.rate)}</b>`, false))
      : html`<p class="empty">복습 기록이 한 주제에 5번 이상 쌓이면 정답률이 낮은 주제 3개가 여기에 나와요.</p>`}</div>
    <p class="group-title">문항 묶음</p>
    <div class="group">
      ${row(html`data-mode="leech"`, '자주 틀리는 문항', '서로 다른 날 세 번 이상 틀린 문항', count(w.leech), w.leech === 0)}
      ${row(html`data-mode="todayWrong"`, '오늘 틀린 문항 다시', '오늘 틀렸거나 한국어를 본 문항', count(w.todayWrong), w.todayWrong === 0)}
      ${row(html`data-mode="starred"`, '별표한 문항', '문제 화면의 별로 표시해 둔 문항', count(w.starred), w.starred === 0)}
      ${mockRow}
    </div>
  </div></div>`;
}

export function init() {
  $('#s-weak').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    const opts = { mode: b.dataset.mode };
    if (b.dataset.topic) opts.topic = b.dataset.topic;
    if (b.dataset.mock) opts.mockId = b.dataset.mock;
    nav.startSession(opts);
  });
}
