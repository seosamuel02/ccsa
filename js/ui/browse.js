// 문항: 전체 문항을 번호판이나 목록으로 찾아본다. 누르면 문항 상세가 열린다.
import { $, $$, html, icon } from './dom.js';
import { ctx, nav } from './ctx.js';

const FILTERS = [
  ['all', '전체'], ['new', '새 문항'], ['learning', '오늘 다시'], ['review', '복습 중'], ['mastered', '숙달'],
  ['leech', '자주 틀림'], ['starred', '별표'], ['doubt', '정답 의심'], ['dup', '중복'],
];
const CELL = { mastered: 'k', box1: 'l', box2: 'l', box3: 'l', relearn: 'm', dup: 'd' };
const st = { view: 'plate', query: '', filter: 'all', topic: '' };
let timer = 0;

function rows() {
  if (st.view === 'plate') return ctx.engine.list();
  const filter = st.topic ? { topic: st.topic, ...(st.filter === 'all' ? {} : { status: st.filter }) } : st.filter;
  return ctx.engine.list({ query: st.query, filter });
}

function plateHTML(list) {
  return html`<ul class="legend" style="padding:0 2px">
      <li class="k"><i></i>숙달</li><li class="l"><i></i>복습 중</li><li class="m"><i></i>오늘 다시</li><li><i></i>새 문항</li>
    </ul>
    <div class="plate">${list.map((r) => html`<button type="button" class="${CELL[r.status] || ''}${r.leech ? ' lc' : ''}${r.starred ? ' sr2' : ''}" data-open="${r.qid}"
      aria-label="문항 ${r.qid}, ${r.statusLabel}${r.leech ? ', 자주 틀림' : ''}${r.starred ? ', 별표' : ''}">${r.qid}</button>`)}</div>
    <p class="group-note">오른쪽 위 빨간 점은 자주 틀리는 문항, 왼쪽 위 파란 점은 별표한 문항이에요. 테두리만 있는 칸은 다른 문항과 같은 중복 문항이에요.</p>`;
}

function listHTML(list) {
  if (!list.length) return html`<p class="empty">맞는 문항이 없어요.</p>`;
  return html`<p class="group-title" style="margin-top:0">${list.length}문항</p>
    <div class="group">${list.map((r) => html`<button class="row qrow" type="button" data-open="${r.qid}">
      <span class="qn">${r.qid}</span><span class="qt" lang="en">${r.stemEn}</span>
      <span class="qs"><span>${r.statusLabel}</span>${r.leech ? html`<span style="color:var(--no)">자주 틀림</span>` : ''}${r.starred ? html`<span style="color:var(--accent)">별표</span>` : ''}</span>
    </button>`)}</div>`;
}

function drawBody() {
  const list = rows();
  $('#br-body').innerHTML = st.view === 'plate' ? plateHTML(list) : listHTML(list);
  return list;
}

export function render(opts) {
  if (opts && opts.view) st.view = opts.view;
  const topics = ctx.engine.topics();
  const all = ctx.engine.list();
  const dups = all.filter((r) => r.status === 'dup').length;
  $('#s-browse').innerHTML = html`<div class="scroll"><div class="fill">
    <header class="page-head">
      <h1 class="page-title">문항</h1>
      <p class="page-sub">전체 ${all.length}문항${dups ? ` · 학습 ${all.length - dups} · 중복 ${dups}` : ''}</p>
    </header>
    <div class="browse-top">
      <div class="seg" role="radiogroup" aria-label="보는 방식" style="--n:2;--i:${st.view === 'plate' ? 0 : 1}">
        <span class="seg-thumb"></span>
        <button type="button" role="radio" aria-checked="${String(st.view === 'plate')}" data-view="plate">번호판</button>
        <button type="button" role="radio" aria-checked="${String(st.view === 'list')}" data-view="list">목록</button>
      </div>
      ${st.view === 'list'
        ? html`<label class="sr" for="br-q">문항 찾기</label>
            <input class="field" id="br-q" type="search" inputmode="search" enterkeyhint="search" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off"
              placeholder="영어 · 한글 · 번호로 찾기" value="${st.query}">
            <div class="chips" role="group" aria-label="상태로 거르기">${FILTERS.map(
              ([id, label]) => html`<button type="button" aria-pressed="${String(st.filter === id)}" data-filter="${id}">${label}</button>`,
            )}</div>
            <label class="sr" for="br-topic">주제로 거르기</label>
            <select class="field" id="br-topic">
              <option value="">주제 전체</option>
              ${topics.map((t) => html`<option value="${t.topic}" ${st.topic === t.topic ? 'selected' : ''}>${t.topicKo || t.topic} (${t.total})</option>`)}
            </select>`
        : ''}
    </div>
    <div class="page" id="br-body"></div>
  </div></div>`;
  drawBody();
}

export function init() {
  const el = $('#s-browse');
  el.addEventListener('click', (e) => {
    const v = e.target.closest('[data-view]');
    if (v) {
      st.view = v.dataset.view;
      render();
      return;
    }
    const f = e.target.closest('[data-filter]');
    if (f) {
      st.filter = f.dataset.filter;
      for (const b of $$('[data-filter]', el)) b.setAttribute('aria-pressed', String(b === f));
      drawBody();
      return;
    }
    const o = e.target.closest('[data-open]');
    if (o) nav.openDetail(o.dataset.open, rows().map((r) => r.qid));
  });
  el.addEventListener('input', (e) => {
    if (e.target.id !== 'br-q') return;
    st.query = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(drawBody, 140);
  });
  el.addEventListener('change', (e) => {
    if (e.target.id !== 'br-topic') return;
    st.topic = e.target.value;
    drawBody();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'br-q') e.target.blur(); // 자판을 내려 결과를 보여 준다
  });
}
