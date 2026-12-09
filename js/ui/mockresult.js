// 모의고사 결과(learn_spec 10.3 · 8.3): 점수와 합격선 · 목표선, 시간, 주제별 정답, 틀린 문항.
import { html, icon, fmtMD, fmtSec, pct } from './dom.js';
import { ctx } from './ctx.js';

export const mockName = (v) => (v === 'mini' ? '미니 모의고사' : `모의고사 ${v}`);

// 점수 옆에 늘 붙이는 한 줄(learn_spec 8.3). 엔진의 글(result.note)과 내용은 같고 말투만 화면에 맞춘다.
export const scopeNote = () => `이 점수는 문제집 ${ctx.engine.list().length}문항 안에서의 점수예요. 실제 시험에는 처음 보는 문제가 섞여요.`;

// 제한 시간: 105분, 52분 30초
export function limitText(ms) {
  const s = Math.round(ms / 1000);
  return s % 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${Math.floor(s / 60)}분`;
}

// 걸린 시간: 1시간 12분, 16분 20초
export function spanText(ms) {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}시간 ${m}분` : m ? `${m}분 ${s % 60}초` : `${s}초`;
}

function row(x) {
  const q = ctx.engine.question(x.qid);
  return html`<button class="row qrow" type="button" data-open="${x.qid}">
    <span class="qn">${x.qid}</span><span class="qt" lang="en">${q ? q.stemEn : ''}</span>
    <span class="qs">${x.selectedId == null ? html`<span>안 답함</span>` : ''}${x.marked ? html`<span>표시</span>` : ''}</span>${icon('chev', 'chev')}
  </button>`;
}

// review: engine.mockReview(r.id) — 오답 복습이 몇 문항 남았는지
export function drawResult(el, r, review) {
  const level = r.pct >= r.targetPct ? 'ok' : r.pct >= r.passPct ? '' : 'no';
  // 목표선은 합격선 70%가 아니라 90%로 잡는다. 문제집 밖 문제에서 잃을 점수를 미리 빼 둔 여유다(learn_spec 8.3).
  const verdict = level === 'ok'
    ? `목표 ${r.targetPct}%를 넘었어요.`
    : level === ''
      ? `합격선 ${r.passPct}%는 넘었지만 목표 ${r.targetPct}%에는 못 미쳐요.`
      : `합격선 ${r.passPct}%에 못 미쳐요.`;
  const wrong = r.items.filter((x) => !x.correct);
  const markedRight = r.items.filter((x) => x.correct && x.marked);
  const left = review ? review.remaining : 0;
  const all = review ? review.total : 0;

  el.innerHTML = html`
    <div class="scroll"><div class="res-scroll fill">
      <h1 class="res-title">${mockName(r.variant)} 결과<small>${fmtMD(r.day)} · ${r.total}문항</small></h1>
      ${r.timedOut ? html`<div class="note warn" role="status">${icon('info')}<span>시간이 끝나 그때까지 고른 답으로 제출했어요.</span></div>` : ''}
      <section class="card" aria-labelledby="h-score">
        <h2 id="h-score" class="sr">점수</h2>
        <p class="big">${r.pct}%<small>${r.correct} / ${r.total}</small></p>
        <div class="mk-scale ${level}" role="img" aria-label="점수 ${r.pct}%, 합격선 ${r.passPct}%, 목표 ${r.targetPct}%">
          <div class="bar"><i style="--v:${Math.min(100, r.pct)}%"></i></div>
          <s style="left:${r.passPct}%" data-l="합격 ${r.passPct}"></s><s style="left:${r.targetPct}%" data-l="목표 ${r.targetPct}"></s>
        </div>
        <p class="desc"><b>${verdict}</b></p>
        <p class="desc">${scopeNote()}</p>
      </section>
      <section class="card" aria-labelledby="h-time">
        <h2 id="h-time">시간</h2>
        <ul class="kv" style="margin-top:6px">
          <li>걸린 시간<b>${spanText(r.durationMs)}<small> / ${limitText(r.limitMs)}</small></b></li>
          <li>문항당 중앙값<b>${r.medianMs == null ? '—' : fmtSec(r.medianMs)}<small> · 시험은 평균 63초</small></b></li>
          ${r.checkpoints.map((c) => html`<li>${c.at}번째 문항까지<b>${spanText(c.elapsedMs)}</b></li>`)}
          ${r.unanswered ? html`<li>안 답한 문항<b>${r.unanswered}<small>개 · 오답 처리</small></b></li>` : ''}
        </ul>
        ${r.unanswered ? html`<p class="desc">안 답한 문항은 점수에서는 오답이지만 복습 일정은 그대로예요.</p>` : ''}
      </section>
      <section class="card" aria-labelledby="h-topic">
        <h2 id="h-topic">주제별 정답률</h2>
        <ul class="kv" style="margin-top:6px">${r.byTopic.map(
          (t) => html`<li>${t.topicKo || t.topic}<b>${pct(t.rate)}<small> · ${t.correct} / ${t.total}</small></b></li>`,
        )}</ul>
      </section>
      ${wrong.length
        ? html`<p class="group-title">틀린 문항 ${wrong.length}개</p><div class="group">${wrong.map(row)}</div>`
        : html`<p class="group-note">틀린 문항이 없어요.</p>`}
      ${markedRight.length ? html`<p class="group-title">표시하고 맞힌 문항 ${markedRight.length}개</p><div class="group">${markedRight.map(row)}</div>` : ''}
    </div></div>
    <div class="foot">
      ${left > 0
        ? html`<button class="cta" type="button" data-act="review">오답 복습 시작<small>${left}문항</small></button>
            <button class="cta alt" type="button" data-act="done">닫기</button>`
        : html`${all > 0 ? html`<button class="cta alt" type="button" data-act="review">오답 다시 풀기<small>${all}문항</small></button>` : ''}
            <button class="cta" type="button" data-act="done">닫기</button>`}
    </div>`;
}
