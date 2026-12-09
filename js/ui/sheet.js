// 아래에서 올라오는 시트(확인 · 고르기)와 알림 한 줄. alert · confirm은 쓰지 않는다.
import { $, html } from './dom.js';
import { anim, whenDone, reduced, EASE_IOS, lockInput } from './motion.js';

// actions: [{ id, label, kind: 'primary' | 'danger' | undefined, run(close) }]
//   run이 있으면 누를 때 닫지 않고 run을 부른다(입력 검사처럼 닫으면 안 되는 경우).
// 닫히면 누른 action의 id(바깥을 눌러 닫으면 null)로 끝나는 Promise를 준다.
export function openSheet({ title, text, body, actions = [], dismiss = true, onMount } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    const lines = text == null ? [] : Array.isArray(text) ? text : [text];
    wrap.innerHTML = html`<div class="sheet-dim"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="${title || '알림'}" tabindex="-1">
        ${title ? html`<h2>${title}</h2>` : ''}
        <div class="sheet-body">${lines.map((t) => html`<p>${t}</p>`)}${body ?? ''}</div>
        <div class="sheet-actions">${actions.map(
          (a) => html`<button type="button" class="cta ${a.kind === 'primary' ? '' : a.kind === 'danger' ? 'danger' : 'alt'}" data-act="${a.id}">${a.label}</button>`,
        )}</div>
      </div>`;
    const sheet = $('.sheet', wrap);
    const dim = $('.sheet-dim', wrap);
    let closed = false;

    const close = async (result = null) => {
      if (closed) return;
      closed = true;
      wrap.style.pointerEvents = 'none';
      if (!reduced()) {
        await whenDone(
          anim(sheet, [{ transform: 'translateY(0)' }, { transform: 'translateY(100%)' }], { duration: 350, easing: EASE_IOS, fill: 'forwards' }),
          anim(dim, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'ease-out', fill: 'forwards' }),
        );
      }
      wrap.remove();
      resolve(result);
    };

    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b && wrap.contains(b)) {
        const a = actions.find((x) => x.id === b.dataset.act);
        if (a && a.run) a.run(close);
        else close(b.dataset.act);
      } else if (dismiss && e.target === dim) close(null);
    });

    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dismiss) close(null);
    });

    $('#sheets').append(wrap);
    sheet.focus({ preventScroll: true });
    lockInput(250);
    if (!reduced()) {
      anim(sheet, [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }], { duration: 500, easing: EASE_IOS });
      anim(dim, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' });
    } else anim(wrap, [{ opacity: 0 }, { opacity: 1 }], { duration: 150 });
    if (onMount) onMount(sheet, close);
  });
}

// 열려 있는 시트를 묻지 않고 치운다(모의고사 시간이 끝났을 때처럼 화면이 통째로 바뀔 때). 기다리던 쪽은 그대로 끝난다.
export function closeSheets() {
  for (const wrap of [...$('#sheets').children]) wrap.remove();
}

export function confirmSheet({ title, text, ok = '확인', cancel = '취소', danger = false }) {
  return openSheet({
    title,
    text,
    actions: [
      { id: 'ok', label: ok, kind: danger ? 'danger' : 'primary' },
      { id: 'cancel', label: cancel },
    ],
  }).then((r) => r === 'ok');
}

// 알림 한 줄. 위쪽에 띄운다(아래쪽은 시작 · 다음 버튼 자리라 가리면 안 된다).
const live = new Map();
export function dismissToast(id) {
  const close = live.get(id);
  if (close) close();
}
export function toast(text, { action, sticky = false, ms = 2600, id } = {}) {
  if (id && live.has(id)) live.get(id)();
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = html`<span>${text}</span>${action ? html`<button type="button">${action.label}</button>` : ''}`;
  let timer = null;
  const close = () => {
    clearTimeout(timer);
    if (id) live.delete(id);
    if (!el.isConnected) return;
    const a = reduced() ? null : anim(el, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-8px)' }], { duration: 180, easing: 'ease-in', fill: 'forwards' });
    whenDone(a).then(() => el.remove());
  };
  if (action) {
    $('button', el).addEventListener('click', () => {
      close();
      action.run();
    });
  }
  $('#toasts').append(el);
  anim(el, [{ opacity: 0, transform: reduced() ? 'none' : 'translateY(-12px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,0,0,1)' });
  if (!sticky) timer = setTimeout(close, ms);
  if (id) live.set(id, close);
  return close;
}
