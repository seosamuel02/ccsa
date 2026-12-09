// 진행: learn_spec 8장의 숫자만 보여 준다. 누적 정답률 · 연속 기록 · 예상 합격 확률은 두지 않는다(8.2).
import { $, html, icon, pct, fmtMD, fmtSec, dayParts } from './dom.js';
import { ctx, nav } from './ctx.js';
import { mockName, spanText, scopeNote } from './mockresult.js';

const w = (n, total) => `--w:${total ? (n / total) * 100 : 0}%`;

function statusCard(c) {
  const parts = [
    ['s-m', '숙달', c.mastered], ['s-3', '복습 3단', c.box3], ['s-2', '복습 2단', c.box2],
    ['s-1', '복습 1단', c.box1], ['s-re', '오늘 다시', c.learning], ['', '새 문항', c.new],
  ];
  return html`<section class="card" aria-labelledby="h-st">
    <div class="row-between"><h2 id="h-st">상태별 문항</h2><p class="today-count">${c.total}문항</p></div>
    <div class="stack" role="img" aria-label="${parts.map(([, k, n]) => `${k} ${n}`).join(', ')}">${parts.map(([cls, , n]) => (n ? html`<i class="${cls}" style="${w(n, c.total)}"></i>` : ''))}</div>
    <ul class="lg">${parts.map(([cls, k, n]) => html`<li><i class="${cls}"></i>${k} <b>${n}</b></li>`)}</ul>
    <p class="desc">숙달은 서로 다른 날 세 번 연달아 첫 시도에 맞힌 문항이에요.${c.leech ? ` 자주 틀리는 문항 ${c.leech}개는 맞혀도 단이 오르지 않고 매일 나와요.` : ''}</p>
  </section>`;
}

// 새 문항을 언제까지 얼마나 넣는지. '하루 n개'는 오늘 할당(쉬는 날에는 0)이 아니라 마감까지 넣는 날에 고르게 나눈 값으로 쓴다.
function intakeText(it, examDay) {
  if (it.remaining === 0) return '새 문항을 모두 한 번씩 봤어요.';
  const end = fmtMD(it.endDay);
  const today = it.restDay ? '오늘은 쉬는 날이라 새 문항을 넣지 않아요. ' : it.noNewToday ? '오늘은 새 문항을 넣지 않아요. ' : '';
  // 마감이 지났거나 마감까지 남은 날이 모두 쉬는 날. 끝나는 날은 시험 전일 때만 말한다(시험 날로 나오면 뜻이 없다).
  if (it.avgPerDay == null) {
    const when = it.projectedDay && it.projectedDay < examDay ? ` 지금 속도면 ${fmtMD(it.projectedDay)}에 끝나요.` : '';
    return `${today}마감(${end})까지 새 문항을 넣을 날이 남아 있지 않아요.${when}`;
  }
  if (it.projectedDay && !it.onTrack) return `${today}지금 속도면 ${fmtMD(it.projectedDay)}에 끝나요. 마감 ${end}보다 늦어요.`;
  const cap = ctx.engine.settings.get().newCapPerDay;
  if (it.avgPerDay > cap) return `${today}마감(${end})에 맞추려면 하루 ${it.avgPerDay}개씩 넣어야 하는데, 하루 상한 ${cap}개를 넘어요.`;
  const days = it.daysLeft === 1 && !it.restDay ? '오늘' : `남은 ${it.daysLeft}일 동안 하루`;
  return `${today}${days} ${it.avgPerDay}개씩이면 마감 ${end}까지 끝나요.`;
}

function intakeCard(p) {
  const it = p.intake;
  return html`<section class="card" aria-labelledby="h-in">
    <h2 id="h-in">새 문항 투입</h2>
    <p class="big" style="margin-top:8px">${it.remaining}<small>개 남음</small></p>
    <p class="desc">${intakeText(it, p.examDay)}</p>
  </section>`;
}

function accuracyCard(p) {
  const a = p.reviewAccuracy;
  return html`<section class="card" aria-labelledby="h-acc">
    <h2 id="h-acc">복습 첫 시도 정답률</h2>
    ${a.rate == null
      ? html`<p class="desc">아직 복습 기록이 없어요. 어제 배운 문항을 오늘 다시 풀면 여기에 나와요.</p>`
      : html`<p class="big" style="margin-top:8px">${pct(a.rate)}<small>최근 ${a.days}일 · ${a.clean} / ${a.total}</small></p>
          <p class="desc">날짜를 바꿔 다시 풀었을 때 첫 시도에 맞힌 비율이에요. 새 문항과 같은 날 다시 푼 것은 빼요.</p>`}
  </section>`;
}

function mockCard(p) {
  if (!p.mocks.length) return '';
  return html`<section class="card" aria-labelledby="h-mk">
    <h2 id="h-mk">모의고사</h2>
    <div class="rows">${p.mocks.map((m) => html`<button class="row" type="button" data-mock="${m.id}">
      <span class="row-main"><b>${mockName(m.variant)}</b><span>${fmtMD(m.day)} · ${m.correct} / ${m.total} · ${spanText(m.durationMs)}</span></span>
      <span class="row-val"><b class="num">${m.pct}%</b>${icon('chev', 'chev')}</span></button>`)}</div>
    <p class="desc">합격선 ${p.passPct}% · 목표 ${p.targetPct}% 이상. ${scopeNote()}</p>
  </section>`;
}

function peekCard(p) {
  const days = p.peeksByDay.slice(-14);
  const max = Math.max(1, ...days.map((d) => d.count));
  const today = days.length ? days[days.length - 1].count : 0;
  return html`<section class="card" aria-labelledby="h-pk">
    <h2 id="h-pk">한국어 보기 사용</h2>
    <p class="big" style="margin-top:8px">${today}<small>번 · 오늘</small></p>
    ${days.length > 1
      ? html`<div class="mini-bars" role="img" aria-label="${days.map((d) => `${fmtMD(d.day)} ${d.count}번`).join(', ')}">${days.map(
          (d) => html`<i class="${d.count ? 'on' : ''}" style="--h:${Math.round((d.count / max) * 100)}%"></i>`,
        )}</div>`
      : ''}
    <p class="desc">풀기 전에 한국어를 본 횟수예요. 줄어들수록 영어만으로 읽는 힘이 붙은 거예요.</p>
  </section>`;
}

function latencyCard(p) {
  const l = p.latency;
  const has = l && l.reviewMedianMs != null;
  return html`<section class="card" aria-labelledby="h-lt">
    <h2 id="h-lt">복습 문항 응답 시간</h2>
    ${has ? html`<p class="big" style="margin-top:8px">${fmtSec(l.reviewMedianMs)}<small>중앙값</small></p>` : ''}
    <p class="desc">${has ? '' : '아직 복습 기록이 없어요. '}실제 시험은 문항당 평균 ${fmtSec(l ? l.targetMs : 63000)}예요.</p>
  </section>`;
}

function calendarCard(p) {
  const cell = (d) => {
    const parts = dayParts(d.day);
    const cls = [d.isExam ? 'ex' : d.goalMet ? 'gm' : d.studied ? 'st' : '', d.isToday ? 'td' : '', d.restDay ? 'rs' : ''].join(' ');
    const label = `${fmtMD(d.day)}${d.isExam ? ' 시험일' : d.goalMet ? ' 목표 채움' : d.studied ? ' 학습함' : ''}${d.isToday ? ' 오늘' : ''}`;
    return html`<li class="${cls}" aria-label="${label}"><span>${parts.wd}</span><b>${parts.d}</b></li>`;
  };
  return html`<section class="card" aria-labelledby="h-cal">
    <h2 id="h-cal">학습한 날</h2>
    <ul class="cal">${p.calendar.map(cell)}</ul>
    <ul class="lg" style="margin-top:12px">
      <li><i class="s-m"></i>목표 채움</li><li><i class="s-1"></i>학습함</li><li><i style="background:var(--accent-fill)"></i>시험일</li>
    </ul>
  </section>`;
}

export function render() {
  const p = ctx.engine.progress();
  const due = p.today.due;
  const head = p.dDay > 0 ? `시험까지 ${p.dDay}일` : p.dDay === 0 ? '오늘 시험' : '시험이 끝났어요';
  $('#s-stats').innerHTML = html`<div class="scroll"><div class="fill">
    <header class="page-head">
      <h1 class="page-title">진행</h1>
      <p class="page-sub">${head} · ${due.total > 0 ? `오늘 남은 ${due.total}문항, 약 ${p.today.estMinutes}분` : '오늘 남은 할 일 없음'}</p>
    </header>
    <div class="page">
      ${statusCard(p.counts)}
      ${intakeCard(p)}
      ${accuracyCard(p)}
      <p class="group-title">약한 주제</p>
      <div class="group">${p.weakTopics.length
        ? p.weakTopics.map((x) => html`<button class="row" type="button" data-topic="${x.topic}">
            <span class="row-main"><b>${x.topicKo || x.topic}</b><span>최근 복습 ${x.n}번 중 ${x.clean}번 맞힘 · 누르면 연습</span></span>
            <span class="row-val"><b class="num">${pct(x.rate)}</b>${icon('chev', 'chev')}</span></button>`)
        : html`<p class="empty">복습 기록이 한 주제에 5번 이상 쌓이면 나와요.</p>`}</div>
      <p class="group-title">자주 틀리는 문항${p.leeches.length ? ` ${p.leeches.length}개` : ''}</p>
      <div class="group">${p.leeches.length
        ? p.leeches.map((x) => html`<button class="row qrow" type="button" data-open="${x.qid}">
            <span class="qn">${x.qid}</span><span class="qt" lang="en">${x.stemEn}</span><span class="qs">${x.lapses}번${icon('chev', 'chev')}</span></button>`)
        : html`<p class="empty">아직 없어요. 서로 다른 날 세 번 이상 틀린 문항이 여기에 모여요.</p>`}</div>
      ${mockCard(p)}
      ${peekCard(p)}
      ${latencyCard(p)}
      ${calendarCard(p)}
      ${p.afterExam ? html`<p class="group-note">다음 복습일이 시험 뒤인 문항 ${p.afterExam}개는 시험 전날 최종 점검에서 다뤄요.</p>` : ''}
    </div>
  </div></div>`;
}

export function init() {
  $('#s-stats').addEventListener('click', (e) => {
    const t = e.target.closest('[data-topic]');
    if (t) {
      nav.startSession({ mode: 'topic', topic: t.dataset.topic });
      return;
    }
    const m = e.target.closest('[data-mock]');
    if (m) {
      nav.openMock({ result: m.dataset.mock });
      return;
    }
    const o = e.target.closest('[data-open]');
    if (o) nav.openDetail(o.dataset.open, ctx.engine.progress().leeches.map((x) => x.qid));
  });
}
