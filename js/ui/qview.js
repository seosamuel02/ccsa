// 문항 본문(문제 글 · 보기 · 번역 · 이유 · 해설)을 그린다. 문제 풀이 화면과 문항 상세가 같이 쓴다.
import { $, $$, html, raw, icon, esc } from './dom.js';
import { conditionWords } from '../engine/index.js';

// 영어만 있는 본문. 번역 · 이유 · 해설 자리는 접어 둔 채 비워 두고 fillKo · fillFeedback이 채운다.
// 보기에 글자(A~D)를 붙이지 않는다. 낼 때마다 순서가 섞이므로 글자가 아니라 문장을 알아봐야 한다.
export function bodyHTML({ qid, chips = [], stemEn, options, showNo = true }) {
  return html`
    <div class="q-top-text">
      <div class="q-meta">${showNo ? html`<span class="q-no">문항 ${qid}</span>` : ''}${chips.map((c) => html`<span class="chip ${c.cls || ''}">${c.text}</span>`)}</div>
      <h1 class="q-stem" lang="en">${stemEn}</h1>
      <div class="extra q-stem-ko"><div><p lang="ko"></p></div></div>
    </div>
    <div class="q-spacer"></div>
    <div class="q-opts" role="radiogroup" aria-label="보기">${options.map(
      (o, i) => html`<div class="opt" role="radio" tabindex="0" aria-checked="false" data-id="${o.id}" style="--o:${i}">
        <span class="opt-side"><span class="opt-badge">${icon('check', 'ico-ok')}${icon('x', 'ico-no')}</span><span class="opt-key" aria-hidden="true"></span></span>
        <span class="opt-main"><span class="sr opt-state"></span><span class="opt-en" lang="en">${o.textEn}</span>
          <span class="extra x-ko"><span><span class="opt-ko" lang="ko"></span></span></span>
          <span class="extra x-why"><span><span class="opt-why" lang="ko"></span></span></span>
        </span>
      </div>`,
    )}</div>
    <div class="q-recall" lang="ko">답을 먼저 떠올린 다음 아래 버튼으로 보기를 열어요.</div>
    <section class="extra q-exp" aria-label="해설"><div></div></section>`;
}

function setKo(optEl, ko) {
  const en = $('.opt-en', optEl).textContent.trim();
  // 제품 이름처럼 번역이 영어와 같으면 그 줄을 그리지 않는다.
  const skip = !ko || ko.trim() === en;
  $('.opt-ko', optEl).textContent = skip ? '' : ko;
  $('.x-ko', optEl).hidden = skip;
}

function setStemKo(body, ko) {
  $('.q-stem-ko p', body).textContent = ko || '';
  $('.q-stem-ko', body).hidden = !ko;
}

// [한국어 보기]: 문제와 보기의 번역만 채운다(이유 · 해설은 답한 뒤에).
export function fillKo(body, { stemKo, optionsKo }) {
  setStemKo(body, stemKo);
  for (const el of $$('.opt', body)) setKo(el, optionsKo ? optionsKo[el.dataset.id] : '');
}

// 틀린 뒤에는 문제 문장의 조건어(NOT · EXCEPT · BEST …)를 굵게 보여 준다. 풀기 전에는 시험 화면처럼 그대로 둔다.
function condHTML(stem) {
  let out = '';
  let at = 0;
  for (const w of conditionWords(stem)) {
    out += `${esc(stem.slice(at, w.start))}<span class="cond">${esc(stem.slice(w.start, w.end))}</span>`;
    at = w.end;
  }
  return out + esc(stem.slice(at));
}

// 이유 글머리 '정답.' · '오답.'(또는 '오답(부분 정답).')만 떼어 색을 입힌다.
function whyHTML(text) {
  const m = /^\s*((?:정답|오답)(?:\([^)]*\))?)\s*[.:]?\s*/.exec(text || '');
  return m ? `<b>${esc(m[1])}</b>${esc(text.slice(m[0].length))}` : esc(text || '');
}

const VERDICT = {
  ok: ['ok', '확인됨'],
  corrected: ['no', '원본 답과 다름'],
  ambiguous: ['warn', '정답 논란'],
  unverified: ['', '근거 못 찾음'],
};
const CAUTION = {
  answer_key_differs: '원래 답안 키는 다른 글자였던 문항',
  answer_caveat: '정답에 단서가 붙은 문항',
  source_damaged: '원문에서 글자가 빠진 문항',
};

// notes는 'flag: 글 | flag: 글' 꼴이다.
function parseNotes(notes) {
  const out = new Map();
  for (const piece of String(notes || '').split(' | ')) {
    const m = /^\s*([a-z_]+):\s*([\s\S]*)$/.exec(piece);
    if (m) out.set(m[1], m[2].trim());
    else if (piece.trim()) out.set('etc', piece.trim());
  }
  return out;
}

function expHTML(fb, { history, doubt }) {
  const out = [];
  const v = fb.verify;
  if (v && VERDICT[v.verdict]) {
    const [cls, label] = VERDICT[v.verdict];
    const src = Array.isArray(v.sources) ? v.sources.filter(Boolean).slice(0, 3).join(' · ') : '';
    out.push(html`<p class="vline ${cls}" lang="ko"><b>${label}</b>${v.note_ko || ''}${src ? html`<small>근거: ${src}</small>` : ''}</p>`);
  }
  const notes = parseNotes(fb.notes);
  for (const f of fb.flags || []) {
    if (CAUTION[f]) out.push(html`<p class="vline warn" lang="ko"><b>주의</b>${CAUTION[f]}${notes.get(f) ? `. ${notes.get(f)}` : ''}</p>`);
  }
  const hasKo = !!fb.explainKo;
  const hasEn = !!fb.explainEn;
  const refs = (fb.topics || []).join(', ');
  out.push(html`<div class="exp">
    <div class="exp-head"><h2>해설</h2>${hasKo && hasEn
      ? html`<div class="seg seg-sm exp-lang" role="radiogroup" aria-label="해설 언어" style="--n:2;--i:0"><span class="seg-thumb"></span>
          <button type="button" role="radio" aria-checked="true">한국어</button><button type="button" role="radio" aria-checked="false">원문</button></div>`
      : ''}</div>
    ${hasKo || hasEn
      ? html`<p class="exp-keynote" lang="ko">해설 속 보기 글자(A~D)는 원본 순서예요. 보기 왼쪽의 회색 글자와 맞춰 보세요.</p>
          ${hasKo ? html`<p class="exp-txt exp-ko" lang="ko">${fb.explainKo}</p>` : ''}
          ${hasEn ? html`<p class="exp-txt exp-en" lang="en" ${hasKo ? raw('hidden') : ''}>${fb.explainEn}</p>` : ''}`
      : html`<p class="exp-keynote" lang="ko">이 문항은 원본에 해설이 없어요. 보기마다 붙은 이유를 보세요.</p>`}
    <p class="exp-ref" lang="ko">주제: ${fb.topicKo || fb.topic || ''}${refs ? html` · 참고: <span lang="en">${refs}</span>` : ''}</p>
  </div>`);
  if (notes.get('en_text_differs')) out.push(html`<p class="vline" lang="ko"><b>표기 차이</b>${notes.get('en_text_differs')}</p>`);
  if (fb.glossary && fb.glossary.length) {
    out.push(html`<div class="gloss" aria-label="단어 뜻">${fb.glossary.map((g) => html`<span><b lang="en">${g.en}</b><i lang="ko">${g.ko}</i></span>`)}</div>`);
  }
  if (fb.similar && fb.similar.length) {
    out.push(html`<div class="simil"><h3>헷갈리는 문항</h3>${fb.similar.map(
      (s) => html`<button class="row qrow" type="button" data-open="${s.qid}"><span class="qn">${s.qid}</span><span class="qt" lang="en">${s.stemEn}</span>${icon('chev', 'chev')}</button>`,
    )}</div>`);
  }
  if (history) out.push(html`<p class="q-hist" lang="ko">${history}</p>`);
  out.push(html`<div class="q-tools"><button class="btn-text muted" type="button" data-doubt="${fb.qid}" aria-pressed="${String(!!doubt)}">${doubt ? '정답 의심 표시함' : '정답이 의심돼요'}</button></div>`);
  return out;
}

// 채점 결과로 본문을 채운다: 번역, 보기별 이유, 원본 글자, 해설 묶음. 펼치는 것은 부르는 쪽이 한다.
//   fb: session.answer()의 feedback 또는 engine.question()의 문항(둘 다 options[].isCorrect가 있다)
export function fillFeedback(body, fb, { cond = false, history = null, doubt = false } = {}) {
  if (cond) $('.q-stem', body).innerHTML = condHTML(fb.stemEn);
  setStemKo(body, fb.stemKo);
  const byId = new Map(fb.options.map((o) => [String(o.id), o]));
  for (const el of $$('.opt', body)) {
    const o = byId.get(el.dataset.id);
    if (!o) continue;
    setKo(el, o.textKo);
    $('.opt-key', el).textContent = o.origKey || '';
    $('.opt-why', el).innerHTML = whyHTML(o.whyKo);
    $('.x-why', el).hidden = !o.whyKo;
    el.classList.remove('is-correct', 'is-wrong', 'is-other');
    el.classList.add(o.isCorrect ? 'is-correct' : o.isSelected ? 'is-wrong' : 'is-other');
    el.setAttribute('aria-checked', String(!!o.isSelected));
    $('.opt-state', el).textContent = o.isCorrect ? '정답. ' : o.isSelected ? '내가 고른 오답. ' : '';
  }
  $('.q-exp > div', body).innerHTML = html`${expHTML(fb, { history, doubt })}`;
}

// 본문 안에서 눌리는 것들: 해설 언어 바꾸기, 헷갈리는 문항 열기, [정답 의심].
export function wireBody(host, { open, doubt }) {
  host.addEventListener('click', (e) => {
    const lang = e.target.closest('.exp-lang button');
    if (lang) {
      const seg = lang.parentElement;
      const exp = seg.closest('.exp');
      const i = [...seg.querySelectorAll('button')].indexOf(lang);
      seg.style.setProperty('--i', i);
      for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-checked', String(b === lang));
      $('.exp-ko', exp).hidden = i === 1;
      $('.exp-en', exp).hidden = i === 0;
      return;
    }
    const link = e.target.closest('[data-open]');
    if (link && open) {
      open(link.dataset.open);
      return;
    }
    const d = e.target.closest('[data-doubt]');
    if (d && doubt) {
      const on = doubt(d.dataset.doubt);
      d.setAttribute('aria-pressed', String(on));
      d.textContent = on ? '정답 의심 표시함' : '정답이 의심돼요';
    }
  });
}
