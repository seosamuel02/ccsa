// 움직임: 스프링 값, 화면 덮기 · 넘기기, 펼침(FLIP), 입력 잠금, 탭 판정, 햅틱
import { root } from './dom.js';

const mq = matchMedia('(prefers-reduced-motion: reduce)');
export const reduced = () => mq.matches;

const cssVar = (n) => getComputedStyle(root).getPropertyValue(n).trim();
// linear()는 Safari 17.2부터다. 없는 곳에서 animate()에 넘기면 던지므로 비슷한 곡선으로 바꾼다.
const LINEAR_OK = typeof CSS !== 'undefined' && CSS.supports('animation-timing-function', 'linear(0, 1)');
const springs = {};
export function spring(name) {
  if (!springs[name]) {
    springs[name] = {
      duration: parseFloat(cssVar(`--spring-${name}-dur`)) || 500,
      easing: (LINEAR_OK && cssVar(`--spring-${name}`)) || 'cubic-bezier(.2,.9,.3,1)',
    };
  }
  return { ...springs[name] };
}
export const EASE_IOS = 'cubic-bezier(.32,.72,0,1)';

// animate()가 실패해도(옛 브라우저, 떼어 낸 요소) 화면이 멈추지 않게 감싼다.
export function anim(el, frames, opts) {
  try {
    return el.animate(frames, opts);
  } catch {
    return null;
  }
}
export const whenDone = (...list) => Promise.all(list.map((a) => (a ? a.finished : null))).catch(() => {});

// 덮는 화면: front가 아래에서 올라오고 back은 뒤로 물러난다. 실제 요소 두 장을 움직이므로 도중에 눌러도 막히지 않는다.
export function coverAnim(front, back, open) {
  if (reduced()) return Promise.resolve();
  const o = { duration: open ? 500 : 420, easing: EASE_IOS };
  const away = [
    { transform: 'scale(1)', opacity: 1, borderRadius: '0px' },
    { transform: 'scale(.94)', opacity: 0.55, borderRadius: '38px' },
  ];
  const up = [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }];
  return whenDone(anim(back, open ? away : away.slice().reverse(), o), anim(front, open ? up : up.slice().reverse(), o));
}

// 옆으로 넘기기: 옛 판은 왼쪽으로 흐려지며 빠지고 새 판은 오른쪽에서 들어온다. afterOld에서 옛 판을 치운다.
// dir = -1이면 반대로(모의고사의 [이전]).
export function slideAnim(oldEl, newEl, afterOld, dir = 1) {
  if (reduced()) {
    if (afterOld) afterOld();
    return Promise.resolve();
  }
  const out = anim(
    oldEl,
    [{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${-28 * dir}%)`, opacity: 0 }],
    { duration: 240, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' },
  );
  const into = anim(newEl, [{ transform: `translateX(${100 * dir}%)` }, { transform: 'translateX(0)' }], spring('smooth'));
  const gone = whenDone(out).then(() => {
    if (afterOld) afterOld();
    if (out) out.cancel(); // forwards로 남겨 둔 투명 상태를 푼다(같은 요소를 다시 쓸 때 안 보이면 안 된다)
  });
  return Promise.all([gone, whenDone(into)]);
}

// 펼침(FLIP): ① 조각들의 지금 자리를 재고 ② 전환 없이 최종 상태와 스크롤 위치를 적용하고 ③ 옛 자리에서 새 자리로 푼다.
// 돌려주는 값은 이번에 새로 열린 .extra 목록.
export function flipReveal({ pieces, scroller, mutate, target, animate }) {
  const first = pieces.map((el) => el.getBoundingClientRect());
  const closed = [...scroller.querySelectorAll('.extra')].filter((x) => getComputedStyle(x).opacity === '0');
  root.classList.add('no-anim');
  mutate();
  const to = target ? target() : null;
  if (to != null) scroller.scrollTop = Math.max(0, to);
  const last = pieces.map((el) => el.getBoundingClientRect());
  const opened = closed.filter((x) => getComputedStyle(x).opacity !== '0');
  void scroller.offsetHeight;
  root.classList.remove('no-anim');
  if (!animate || reduced()) return opened;
  const s = spring('smooth');
  pieces.forEach((el, i) => {
    const dy = first[i].top - last[i].top;
    const dh = last[i].height - first[i].height;
    if (Math.abs(dy) < 0.5 && Math.abs(dh) < 0.5) return;
    const from = { transform: `translateY(${dy}px)` };
    const end = { transform: 'translateY(0)' };
    if (dh > 0.5 && el.classList.contains('opt')) {
      from.clipPath = `inset(0 0 ${dh}px 0 round 22px)`;
      end.clipPath = 'inset(0 0 0 0 round 22px)';
    }
    anim(el, [from, end], s);
  });
  for (const x of opened) {
    for (const c of x.children) {
      anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 280, delay: 120, easing: 'ease-out', fill: 'backwards' });
    }
  }
  return opened;
}

export function bump(el) {
  if (!el || reduced()) return;
  anim(el, [{ transform: 'scale(1)' }, { transform: 'scale(1.03)' }, { transform: 'scale(1)' }], { duration: 360, easing: 'ease-out' });
}

// 숫자를 세어 올린다(홈으로 돌아왔을 때 바뀐 값에만 쓴다).
export function countTo(el, from, to, ms = 600) {
  if (!el || from === to || reduced()) return;
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms);
    el.textContent = String(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
  };
  el.textContent = String(from);
  requestAnimationFrame(step);
}

// ── 입력 잠금: 화면이 바뀐 직후 잠깐은 누름을 받지 않는다(같은 자리를 두 번 눌러 다음 화면까지 눌리는 일을 막는다) ──
let lockUntil = 0;
export function lockInput(ms = 300) {
  lockUntil = Math.max(lockUntil, performance.now() + ms);
}
document.addEventListener(
  'click',
  (e) => {
    if (performance.now() < lockUntil) {
      e.stopPropagation();
      e.preventDefault();
    }
  },
  true,
);

// ── 탭 판정: 누른 자리에서 손가락이 움직였거나 그사이 스크롤이 있었으면 탭으로 치지 않는다 ──
// 바로 채점에서는 잘못 눌린 것이 곧 오답 기록이 되므로 브라우저 기준(15px 안팎)보다 조금 엄하게 본다.
// 8px일 때는 흔들리는 자리에서 누른 정상 누름까지 버려져 12px로 넓혔다. 스크롤이 일어난 누름은 거리와 상관없이 버린다.
const SLOP = 12;
let press = null;
let lastScrollAt = -1e9;
document.addEventListener(
  'pointerdown',
  (e) => {
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, calm: performance.now() - lastScrollAt > 160 };
  },
  true,
);
document.addEventListener(
  'pointermove',
  (e) => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) press.moved = true;
  },
  true,
);
document.addEventListener('pointercancel', () => {
  if (press) press.moved = true;
}, true);
document.addEventListener(
  'scroll',
  () => {
    lastScrollAt = performance.now();
    if (press) press.moved = true;
  },
  true,
);
// click 이벤트가 '제자리에서 누른 것'인지. 키보드로 누른 것(detail 0)은 그대로 받는다.
export function cleanTap(e) {
  if (!e || e.detail === 0 || !press) return true;
  return !press.moved && press.calm;
}

// ── 햅틱(실험): iOS 사파리의 스위치 입력이 켜질 때 나는 '틱'을 빌린다. 손가락으로 직접 누를 때만 울린다 ──
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let hapticOn = true;
export function setHaptic(on) {
  hapticOn = !!on;
  if (!hapticOn) document.querySelectorAll('label[data-haptic]').forEach((l) => l.remove());
}
export function haptic(el) {
  try {
    if (!hapticOn || !IOS || !el || el.querySelector(':scope > label[data-haptic]')) return;
    const l = document.createElement('label');
    l.dataset.haptic = '';
    l.setAttribute('aria-hidden', 'true');
    l.style.cssText = 'position:absolute;inset:0;touch-action:manipulation;-webkit-tap-highlight-color:transparent';
    const i = document.createElement('input');
    i.type = 'checkbox';
    i.setAttribute('switch', '');
    i.tabIndex = -1;
    i.style.cssText = 'position:absolute;width:1px;height:1px;margin:0;visibility:hidden';
    i.addEventListener('click', (e) => e.stopPropagation());
    l.append(i);
    el.append(l);
  } catch {
    // 안 돼도 조용히 넘어간다. 없어도 되는 기능이다.
  }
}
export function unhaptic(el) {
  const l = el && el.querySelector(':scope > label[data-haptic]');
  if (l) l.remove();
}
