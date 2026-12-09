// 시작 순서: 화면 설정 → 서비스 워커 → 데이터 잠금 해제 → 엔진 → 화면
import { createLocalStore, requestPersist } from './engine/store.js';
import { createEngine } from './engine/index.js';
import { ctx, LS, applyPrefs } from './ui/ctx.js';
import { $, html } from './ui/dom.js';
import { unlock, a2hsGuide } from './ui/unlock.js';
import { initSW } from './ui/sw-client.js';
import { startShell, announceUpdate, announceSave } from './ui/shell.js';
import { toast } from './ui/sheet.js';

// iOS에서 :active가 손을 대자마자 먹게 한다.
document.addEventListener('touchstart', () => {}, { passive: true });
// 자판이 내려간 뒤 화면이 위로 밀린 채 남는 일이 있어 제자리로 돌린다.
document.addEventListener('focusout', () => setTimeout(() => window.scrollTo(0, 0), 60));

function fatal(message) {
  const boot = $('#s-boot');
  boot.hidden = false;
  $('#boot-body').innerHTML = html`<p class="boot-text" role="alert">${message}</p>`;
  $('#boot-foot').innerHTML = html`<button class="cta" type="button" id="boot-reload">다시 열기</button>`;
  $('#boot-reload').addEventListener('click', () => location.reload());
}

// 예상하지 못한 오류로 화면이 멈춘 것처럼 보이지 않게 한 줄로 알린다.
let warnedAt = 0;
function onCrash() {
  if (performance.now() - warnedAt < 10000 && warnedAt) return;
  warnedAt = performance.now();
  toast('문제가 생겼어요. 화면이 멈추면 앱을 닫았다 다시 열어 주세요. 푼 기록은 저장돼 있어요.', { ms: 5000 });
}
window.addEventListener('error', onCrash);
window.addEventListener('unhandledrejection', onCrash);

async function boot() {
  applyPrefs();
  initSW(announceUpdate);
  const data = await unlock();
  ctx.store = createLocalStore();
  try {
    ctx.engine = createEngine({ questions: data, store: ctx.store, onSaveStatus: announceSave });
  } catch (e) {
    fatal(
      e && e.code === 'bad-questions'
        ? '문제 데이터가 비어 있거나 형식이 맞지 않습니다. 새 버전이 있는지 확인해 주세요.'
        : '앱을 시작하지 못했습니다. 다시 열어 주세요.',
    );
    return;
  }
  // '진도 지우기' 뒤 첫 실행이면 지우기 전의 설정(시험 일시 · 글자 크기 등)을 되살린다.
  const keep = LS.get('ccsa.keep');
  if (keep) {
    ctx.engine.settings.set(keep);
    LS.del('ccsa.keep');
  }
  applyPrefs();
  requestPersist().then((ok) => {
    ctx.persisted = ok;
  });
  await a2hsGuide();
  startShell();
}

boot().catch(() => fatal('앱을 시작하지 못했습니다. 다시 열어 주세요.'));
