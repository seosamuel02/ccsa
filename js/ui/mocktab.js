// 모의고사 탭: 날짜와 상관없이 A · B · 미니를 골라 시작하고, 풀던 것을 이어 가고, 지난 결과를 본다(12-22 사용자 요청).
// 문항 구성 · 시간 · 채점은 엔진이, 시작 시트 · 풀이 · 결과 화면은 mock.js가 맡는다. 여기서는 고르는 목록만 그린다.
import { $, html, icon, fmtMD } from './dom.js';
import { ctx, nav } from './ctx.js';
import { mockName, limitText } from './mockresult.js';

const VARIANTS = ['A', 'B', 'mini'];
const SUB = {
  A: '실전과 같은 길이 · 푼 문항 전체에서 주제 비율대로',
  B: 'A에 안 나온 문항 + A에서 틀렸거나 표시한 문항',
  mini: '절반 길이 · 푼 문항 전체에서 고르게',
};

const row = (attrs, name, sub, value, off) => html`<button class="row" type="button" ${attrs} aria-disabled="${String(!!off)}">
  <span class="row-main"><b>${name}</b><span>${sub}</span></span>
  <span class="row-val">${value}${icon('chev', 'chev')}</span></button>`;

export function render() {
  const e = ctx.engine;
  const t = e.today();
  const live = t.mock;
  const past = e.mockResults();
  let liveRow = '';
  if (live) {
    liveRow = live.remainingMs > 0
      ? row(html`data-act="resume"`, `${mockName(live.variant)} 이어서 풀기`, `${live.total}문항 가운데 ${live.answered}문항에 답함`, html`<b class="num">${Math.ceil(live.remainingMs / 60000)}분</b>`, false)
      : row(html`data-act="grade"`, `${mockName(live.variant)} 채점하기`, '시간이 끝났어요 · 채점 전', '', false);
  }
  const plans = VARIANTS.map((v) => {
    const p = e.mockPlan(v);
    const sub = !p.ready ? '아직 푼 문항이 없어 만들 수 없어요' : SUB[v];
    return row(html`data-variant="${v}"`, mockName(v), sub, p.ready ? html`<span class="num">${p.total}문항 · ${limitText(p.limitMs)}</span>` : '', !p.ready || !!live);
  });
  const unseen = e.mockPlan('A').unseen;
  $('#s-exam').innerHTML = html`<div class="scroll"><div class="weak-body fill">
    <header class="page-head" style="padding-left:2px;padding-right:2px">
      <h1 class="page-title">모의고사</h1>
      <p class="page-sub">시험처럼 시간을 재고 풀어요. 영어만 나오고, 채점은 제출한 뒤에 해요.${unseen > 0 ? ` 아직 안 본 문항 ${unseen}개는 나오지 않아요.` : ''}</p>
    </header>
    ${live ? html`<p class="group-title">푸는 중</p><div class="group">${liveRow}</div>` : ''}
    <p class="group-title">새로 보기</p>
    <div class="group">${plans}</div>
    <p class="group-title">지난 결과</p>
    <div class="group">${past.length
      ? past.map((m) => row(html`data-result="${m.id}"`, mockName(m.variant), `${fmtMD(m.day)} · ${m.correct} / ${m.total}`, html`<b class="num">${m.pct}%</b>`, false))
      : html`<p class="empty">아직 치른 모의고사가 없어요.</p>`}</div>
  </div></div>`;
}

export function init() {
  $('#s-exam').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act],[data-variant],[data-result]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    if (b.dataset.result) nav.openMock({ result: b.dataset.result });
    else if (b.dataset.variant) nav.openMock({ variant: b.dataset.variant });
    else if (b.dataset.act === 'resume') nav.openMock();
    else if (b.dataset.act === 'grade') nav.openMock({ grade: true });
  });
}
