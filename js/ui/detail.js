// 문항 상세: 채점 뒤 펼친 화면을 그대로 쓰는 읽기 전용 화면. 보기는 원본 순서로 보여 준다.
import { $, html, icon, fmtMD } from './dom.js';
import { ctx, nav } from './ctx.js';
import { bodyHTML, fillFeedback, wireBody } from './qview.js';
import { anim, reduced } from './motion.js';

let ids = [];
let at = 0;

function history(q) {
  if (q.status === 'dup') return '';
  if (!q.seen) return '아직 풀지 않은 문항이에요.';
  const parts = [`푼 횟수 ${q.seen}`, `틀림 ${q.wrong}`];
  if (q.peeks) parts.push(`한국어 보기 ${q.peeks}`);
  if (q.guesses) parts.push(`찍음 ${q.guesses}`);
  if (q.dueDay) parts.push(`다음 복습 ${fmtMD(q.dueDay)}`);
  return parts.join(' · ');
}

function draw(fade) {
  const q = ctx.engine.question(ids[at]);
  const sc = $('#d-scroll');
  if (!q) {
    sc.innerHTML = html`<p class="empty">문항을 찾지 못했어요.</p>`;
    return;
  }
  const chips = [{ text: q.statusLabel, cls: q.status === 'relearn' ? 'warn' : q.status === 'mastered' ? 'ok' : '' }];
  if (q.leech) chips.push({ text: '자주 틀림', cls: 'no' });
  $('#d-title').innerHTML = html`<b>문항 ${q.qid}</b>${ids.length > 1 ? html` <small>${at + 1} / ${ids.length}</small>` : ''}`;
  const star = $('#d-star');
  star.hidden = q.status === 'dup';
  star.setAttribute('aria-pressed', String(!!q.starred));
  sc.innerHTML = html`<div class="q-body is-judged show-all">${bodyHTML({ qid: q.qid, chips, stemEn: q.stemEn, options: q.options, showNo: false })}</div>`;
  const body = $('.q-body', sc);
  fillFeedback(body, q, { history: history(q), doubt: q.doubt });
  // 읽기 전용이라 고르는 부품이 아니다.
  $('.q-opts', body).removeAttribute('role');
  for (const el of body.querySelectorAll('.opt')) {
    for (const a of ['tabindex', 'role', 'aria-checked']) el.removeAttribute(a);
  }
  if (q.dupOf != null) {
    $('.q-exp > div', body).insertAdjacentHTML(
      'afterbegin',
      html`<button class="note warn" type="button" data-open="${q.dupOf}">${icon('info')}<span>문항 ${q.dupOf}과 같은 문제예요. 학습에는 <b>문항 ${q.dupOf}</b>만 나와요.</span>${icon('chev', 'chev')}</button>`,
    );
  }
  sc.scrollTop = 0;
  const foot = $('#s-detail .foot');
  $('[data-act="prev"]', foot).setAttribute('aria-disabled', String(at <= 0));
  $('[data-act="next"]', foot).setAttribute('aria-disabled', String(at >= ids.length - 1));
  if (fade && !reduced()) anim(sc, [{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
}

export function open(qid, list) {
  const key = String(qid);
  ids = (list && list.length ? list : [qid]).map(String);
  at = ids.indexOf(key);
  if (at < 0) {
    ids = [key];
    at = 0;
  }
  const el = $('#s-detail');
  const already = !el.hidden;
  draw(already);
  if (!already) nav.openCover(el);
}

export function init() {
  const el = $('#s-detail');
  el.innerHTML = html`
    <div class="q-head"><header class="q-top d-top">
      <p class="q-count num" id="d-title"></p>
      <button class="icon-btn pressable" id="d-star" type="button" aria-label="별표" aria-pressed="false"><span>${icon('star')}</span></button>
    </header></div>
    <div class="scroll" id="d-scroll"></div>
    <footer class="foot bar-3">
      <button class="cta alt" type="button" data-act="prev">이전</button>
      <button class="cta" type="button" data-act="close">닫기</button>
      <button class="cta alt" type="button" data-act="next">다음</button>
    </footer>`;
  $('#d-star').addEventListener('click', () => {
    $('#d-star').setAttribute('aria-pressed', String(ctx.engine.toggleStar(ids[at])));
  });
  $('.foot', el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    if (b.dataset.act === 'close') nav.closeCover();
    else {
      at += b.dataset.act === 'next' ? 1 : -1;
      draw(true);
    }
  });
  wireBody($('#d-scroll'), {
    open: (qid) => {
      const q = ctx.engine.question(ids[at]);
      open(qid, q ? [ids[at], ...q.similar.map((s) => s.qid)] : [qid]);
    },
    doubt: (qid) => ctx.engine.flagDoubt(qid),
  });
}
