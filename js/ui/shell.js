// 앱 틀: 탭 막대, 덮는 화면 쌓기, 세션 시작 · 이어 하기, 시작할 때 알릴 것
import { $, $$, html, icon } from './dom.js';
import { ctx, nav, saveText } from './ctx.js';
import { anim, coverAnim, slideAnim, lockInput, reduced, whenDone } from './motion.js';
import { openSheet, toast, dismissToast } from './sheet.js';
import { applyUpdate } from './sw-client.js';
import { hasUnread, exportUnread } from './backup.js';
import { takeSyncNote } from './sync.js';
import { guideSteps, GUIDE_WHY, GUIDE_FIRST } from './unlock.js';
import * as home from './home.js';
import * as weak from './weak.js';
import * as exam from './mocktab.js';
import * as stats from './stats.js';
import * as browse from './browse.js';
import * as prefs from './prefs.js';
import * as quiz from './quiz.js';
import * as result from './result.js';
import { syncSoon } from './devsync.js';
import * as detail from './detail.js';
import * as mock from './mock.js';

const TABS = [
  ['home', '홈', 'home'],
  ['weak', '약점', 'weak'],
  ['exam', '모의고사', 'clock'],
  ['stats', '진행', 'stats'],
  ['browse', '문항', 'grid'],
  ['prefs', '설정', 'prefs'],
];
const pages = { home, weak, exam, stats, browse, prefs };
const LAYERS = ['#tabs', '#s-quiz', '#s-result', '#s-mock', '#s-detail'];
let current = 'home';
let started = false;
const stack = []; // 아래에서 위로 쌓인 화면. 맨 아래는 탭 묶음
let gen = 0; // 전환이 겹치면 마지막 것만 마무리한다

const top = () => stack[stack.length - 1];

function settle(g) {
  if (g !== gen) return;
  for (const sel of LAYERS) {
    const el = $(sel);
    el.hidden = el !== top();
    el.style.zIndex = '';
  }
}

function showTab(name, opts) {
  if (!pages[name]) return;
  const changed = name !== current;
  current = name;
  for (const [id] of TABS) $(`#s-${id}`).hidden = id !== name;
  const bar = $('#tabbar');
  bar.style.setProperty('--i', TABS.findIndex(([id]) => id === name));
  for (const b of $$('.tab', bar)) {
    if (b.dataset.tab === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  pages[name].render(opts);
  if (changed && !reduced()) anim($(`#s-${name}`), [{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
  try {
    sessionStorage.setItem('ccsa.tab', name);
  } catch {
    // 탭을 기억하지 못해도 된다.
  }
}

// 지금 탭을 다시 그린다. 읽던 자리(스크롤)는 그대로 둔다.
function redraw(opts) {
  const before = $(`#s-${current} .scroll`);
  const y = before ? before.scrollTop : 0;
  pages[current].render(opts);
  const after = $(`#s-${current} .scroll`);
  if (after && y) after.scrollTop = y;
}

function refresh(opts) {
  if (top() === $('#tabs')) redraw(opts);
}

// 덮는 화면을 연다. 아래 화면은 뒤로 물러난다.
async function openCover(el, { instant = false } = {}) {
  const back = top();
  if (back === el) return;
  stack.push(el);
  const g = ++gen;
  el.hidden = false;
  // '새 버전' 알림은 탭 화면에서만 띄운다. 띄워 둔 채 세션을 열면 내내 진행 숫자를 가리므로 내리고, 돌아오면 closeCover가 다시 띄운다.
  dismissToast('update');
  lockInput(320);
  if (!instant) await coverAnim(el, back, true);
  settle(g);
}

async function closeCover() {
  if (stack.length < 2) return;
  const front = stack.pop();
  const back = top();
  const g = ++gen;
  back.hidden = false;
  lockInput(280);
  if (back === $('#tabs')) {
    redraw({ animate: true });
    if (ctx.sw.waiting) announceUpdate();
  }
  await coverAnim(front, back, false);
  settle(g);
}

// 맨 위 화면을 다른 화면으로 바꾼다(문제 → 세션 끝, 세션 끝 → 다음 세션).
async function swapCover(el) {
  const old = top();
  if (old === el || stack.length < 2) return openCover(el);
  stack[stack.length - 1] = el;
  const g = ++gen;
  el.hidden = false;
  el.style.zIndex = '5';
  lockInput(320);
  await slideAnim(old, el, () => {
    if (g === gen) old.hidden = true;
  });
  settle(g);
}

function startSession(opts, { swap = false } = {}) {
  if (mock.blocked()) return false;
  const session = ctx.engine.startSession(opts);
  if (!session) {
    toast('지금 낼 문항이 없어요.');
    refresh();
    return false;
  }
  quiz.open(session, { swap });
  return true;
}

function resumeSession({ instant = false } = {}) {
  if (mock.blocked()) return false;
  const session = ctx.engine.resumeSession();
  if (!session) {
    toast('이어서 할 세션이 없어요. 날짜가 바뀌면 세션은 닫혀요.');
    refresh();
    return false;
  }
  quiz.open(session, { instant });
  return true;
}

function a2hsSheet() {
  return openSheet({
    title: '홈 화면에 추가하기',
    text: GUIDE_WHY,
    body: html`${guideSteps()}<p style="font-size:14px">${GUIDE_FIRST}</p>`,
    actions: [{ id: 'ok', label: '닫기', kind: 'primary' }],
  });
}

export function announceUpdate() {
  // 세션 중에는 띄우지 않는다. 탭 화면으로 돌아오면 띄운다.
  if (!started || stack.length > 1) return;
  toast('새 버전이 있어요.', { id: 'update', sticky: true, action: { label: '새로 고침', run: applyUpdate } });
}

export function announceSave(status) {
  // 다른 탭이 기록을 바꿔 저장이 거절된 경우는 곧바로 새로 고친다(sync.js). 알림은 새로 고친 뒤에 띄운다.
  if (status.code === 'stale') return;
  if (!status.ok) toast(saveText(status), { id: 'save', ms: 6000 });
  else toast('기록이 다시 저장되고 있어요.', { id: 'save' });
  if (started) refresh();
}

async function showNotices() {
  const e = ctx.engine;
  const n = e.notices();
  const ok = [{ id: 'ok', label: '확인', kind: 'primary' }];
  if (n.loadProblem) {
    // 읽지 못한 기록은 지우지 않고 남겨 둔다. 여기서 바로 꺼낼 수 있고, 나중에는 설정의 데이터에 줄이 남는다.
    const r = await openSheet({
      title: '저장된 기록을 읽지 못했어요',
      text:
        n.loadProblem === 'newer-version'
          ? '더 새 버전의 앱이 남긴 기록이라 읽을 수 없어 새로 시작했어요. 앱을 새 버전으로 바꾼 뒤 백업을 가져와 주세요.'
          : '기록이 깨져 있어 새로 시작했어요. 백업해 둔 기록이 있으면 설정의 백업 가져오기로 되살릴 수 있어요.',
      actions: hasUnread() ? [...ok, { id: 'unread', label: '읽지 못한 기록 내보내기' }] : ok,
    });
    if (r === 'unread') await exportUnread();
  }
  if (n.revChanges.length) {
    await openSheet({
      title: `정답이 고쳐진 문항 ${n.revChanges.length}개`,
      text: `문항 ${n.revChanges.map((c) => c.qid).join(', ')}의 정답이 바뀌었어요. 이 문항은 새 문항으로 되돌려 다시 익혀요.`,
      actions: ok,
    });
    e.ackRevChanges();
    refresh();
  }
}

export function startShell() {
  const bar = $('#tabbar');
  bar.style.setProperty('--n', TABS.length);
  bar.innerHTML = html`<span class="tab-ind"></span>${TABS.map(
    ([id, label, ic]) => html`<button class="tab" type="button" data-tab="${id}">${icon(ic)}${label}</button>`,
  )}`;
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) showTab(b.dataset.tab);
  });

  Object.assign(nav, {
    tab: showTab,
    refresh,
    openCover,
    closeCover,
    swapCover,
    startSession,
    resumeSession,
    a2hsSheet,
    announceUpdate,
    // 모의고사를 제출하기 전에는 해설이 보이는 문항 상세를 열지 않는다(세션 시작도 같은 곳에서 막는다).
    openDetail: (qid, list) => {
      if (!mock.blocked()) detail.open(qid, list);
    },
    // 세션이 끝나면(결과 화면) 기기 연동을 켜 둔 경우 곧 맞춘다.
    showResult: (...args) => {
      result.show(...args);
      syncSoon();
    },
    openMock: mock.open,
    dropMock: mock.drop,
    mockReady: mock.ready,
    depth: () => stack.length - 1,
  });
  for (const m of [home, weak, exam, stats, browse, prefs, quiz, result, detail, mock]) m.init();

  const tabs = $('#tabs');
  stack.push(tabs);
  tabs.hidden = false;
  let first = 'home';
  let view = null;
  try {
    first = sessionStorage.getItem('ccsa.tab') || 'home';
    view = sessionStorage.getItem('ccsa.view');
  } catch {
    // 기억해 둔 화면이 없으면 홈에서 시작한다.
  }
  showTab(pages[first] ? first : 'home');
  started = true;

  // 새로 고침 전에 문제를 풀던 중이었으면 바로 이어 간다.
  const today = ctx.engine.today();
  if (view === 'quiz' && today.session) resumeSession({ instant: true });
  // 모의고사 화면에 있던 채로 꺼졌으면 그 화면으로 돌아간다. 그사이 시간이 끝났으면 화면을 보고 있을 때처럼 바로 제출한다.
  else if (view === 'mock' && today.mock) mock.open({ instant: true, grade: true });

  const boot = $('#s-boot');
  whenDone(reduced() ? null : anim(boot, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' })).then(() => {
    boot.hidden = true;
  });
  showNotices();
  const synced = takeSyncNote();
  if (synced) toast(synced, { ms: 5000 });
  if (ctx.sw.waiting) announceUpdate();

  // 앱으로 돌아왔을 때 날짜가 바뀌었을 수 있다(학습일은 새벽 4시에 넘어간다).
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
}
