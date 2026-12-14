// 설정: 학습 방식, 화면, 데이터(백업 · 지우기), 앱 버전
import { $, $$, html, icon, fmtStamp, fmtMDW, dayParts } from './dom.js';
import { ctx, nav, LS, uiPrefs, setUiPrefs } from './ctx.js';
import { openSheet, confirmSheet, toast, dismissToast } from './sheet.js';
import { exportBackup, importBackup, exportUnread, hasUnread, unreadKB } from './backup.js';
import { applyUpdate, checkUpdate, swVersion } from './sw-client.js';
import { reloadAfterRefusal } from './sync.js';
import { syncLine, syncEnabled, disableSync, openDeviceSync } from './devsync.js';

const TS = [0.9, 1, 1.1, 1.2];
const THEMES = ['system', 'light', 'dark'];
let version = null;

const seg = (name, labels, index) => html`<div class="seg" role="radiogroup" data-seg="${name}" style="--n:${labels.length};--i:${index}">
  <span class="seg-thumb"></span>
  ${labels.map((l, i) => html`<button type="button" role="radio" aria-checked="${String(i === index)}" data-i="${i}">${l}</button>`)}</div>`;
const toggle = (name, on, title, sub) => html`<div class="row"><span class="row-main"><b id="sw-${name}">${title}</b>${sub ? html`<span>${sub}</span>` : ''}</span>
  <button class="switch" type="button" role="switch" aria-checked="${String(!!on)}" aria-labelledby="sw-${name}" data-switch="${name}"></button></div>`;
const action = (act, title, sub, value, cls = '') => html`<button class="row" type="button" data-act="${act}">
  <span class="row-main"><b class="${cls}">${title}</b>${sub ? html`<span>${sub}</span>` : ''}</span><span class="row-val">${value || ''}${icon('chev', 'chev')}</span></button>`;

function storageText() {
  // 가득 참: 저장돼 있던 기록은 읽히고 새로 쓰기만 안 된다. 저장소 자체가 없는 경우와는 다르게 알린다.
  if (ctx.store.status === 'full') return ['저장 공간이 가득 참', '지금까지의 기록은 남아 있지만 새로 푼 것은 저장되지 않아요. 기록을 내보내 두고 기기의 저장 공간을 비워 주세요.'];
  if (ctx.store.volatile) return ['저장되지 않음', '이 브라우저 설정에서는 기록을 저장할 수 없어요. 창을 닫으면 사라져요.'];
  const where = ctx.standalone ? '홈 화면 앱' : '사파리 탭 · 홈 화면에 추가하면 더 안전해요';
  if (ctx.persisted === true) return ['이 기기에 계속 저장됨', where];
  if (ctx.persisted === false) return ['지워질 수 있음', `${where}. 오래 안 쓰거나 저장 공간이 모자라면 지워질 수 있어요.`];
  return ['이 기기에 저장됨', where];
}

export function render(opts) {
  const s = ctx.engine.settings.get();
  const ui = uiPrefs();
  const [stTitle, stSub] = storageText();
  const backupAt = LS.get('ccsa.backupAt');
  const kb = Math.max(1, Math.round(ctx.store.bytes() / 1024));
  $('#s-prefs').innerHTML = html`<div class="scroll"><div class="fill">
    <header class="page-head"><h1 class="page-title">설정</h1></header>
    <div class="page">
      <p class="group-title" style="margin-top:0">학습</p>
      <div class="group">
        <div class="row-block"><p class="row-main"><b>채점 방식</b></p>
          <div style="margin:10px 0 8px">${seg('answerMode', ['바로 채점', '고르고 확인'], s.answerMode === 'confirm' ? 1 : 0)}</div>
          <p class="group-note" style="margin:0">${s.answerMode === 'confirm' ? '보기를 고른 뒤 확인을 눌러야 채점해요. 잘못 눌러도 다시 고를 수 있어요.' : '보기를 누르면 바로 채점해요. 스크롤하다 스친 것은 누른 것으로 치지 않아요.'}</p>
        </div>
        ${toggle('tapCorrect', ui.tapCorrect !== false, '틀린 뒤 정답 보기 누르기', '초록색 정답 보기를 한 번 눌러야 다음 문제로 넘어가요')}
        ${toggle('recallFirst', s.recallFirst, '먼저 떠올리기', '보기를 가리고 문제만 먼저 보여 줘요')}
        <div class="row"><label class="row-main" for="pf-exam"><b>시험 일시</b></label>
          <input class="field" id="pf-exam" type="datetime-local" value="${s.examAt}" style="width:auto;min-height:40px;padding:6px 10px"></div>
        <div class="row"><span class="row-main"><b>하루 새 문항 상한</b><span>이 수를 넘겨서는 새 문항을 넣지 않아요</span></span>
          <span class="stepper"><button type="button" data-step="-5" aria-label="줄이기">−</button><output class="num" id="pf-cap">${s.newCapPerDay}</output><button type="button" data-step="5" aria-label="늘리기">+</button></span></div>
        ${action('rest', '쉬는 날', '새 문항을 넣지 않는 날', s.restDays.length ? `${s.restDays.length}일` : '없음')}
      </div>

      <p class="group-title">화면</p>
      <div class="group">
        <div class="row-block"><p class="row-main"><b>글자 크기</b></p>
          <div style="margin:10px 0 10px">${seg('ts', ['작게', '보통', '크게', '더 크게'], Math.max(0, TS.indexOf(ui.ts)))}</div>
          <p lang="ko" style="font-size:calc(17px * var(--ts));line-height:1.45">Aa 가나다 · 문제와 보기, 해설이 이 크기로 보여요.</p>
        </div>
        <div class="row-block"><p class="row-main"><b>화면 모드</b></p>
          <div style="margin-top:10px">${seg('theme', ['시스템', '밝게', '어둡게'], Math.max(0, THEMES.indexOf(ui.theme)))}</div>
        </div>
        ${toggle('haptic', ui.haptic !== false, '누를 때 진동(실험)', '아이폰에서 될 때만 가볍게 울려요')}
      </div>

      <p class="group-title">데이터</p>
      <div class="group">
        <div class="row"><span class="row-main"><b>${stTitle}</b><span>${stSub}</span></span><span class="row-val">${kb}KB</span></div>
        ${action('export', '백업 내보내기', backupAt ? `마지막 백업 ${fmtStamp(backupAt)}` : '아직 백업한 적이 없어요')}
        ${action('import', '백업 가져오기', '다른 기기나 전에 내보낸 기록으로 바꾸기')}
        ${action('devsync', '기기 연동', syncLine())}
        ${hasUnread() ? action('unread', '읽지 못한 기록 내보내기', '깨진 기록처럼 앱이 열지 못한 예전 기록이 남아 있어요', `${unreadKB()}KB`) : ''}
        ${action('reset', '진도 지우기', '이 기기의 학습 기록을 모두 지워요', '', 'danger-text')}
      </div>
      <p class="group-note">홈 화면에서 앱 아이콘을 지우면 기록도 같이 지워져요. 지우기 전에 백업하세요. ${syncEnabled() ? '기기 연동이 켜져 있어 연동한 기기끼리 기록을 합쳐 둬요.' : '기록은 기기마다 따로 저장돼요.'}</p>

      <p class="group-title">앱</p>
      <div class="group">
        <div class="row"><span class="row-main"><b>버전</b><span id="pf-off">${ctx.sw.supported ? '오프라인 준비 중' : '이 브라우저에서는 인터넷 없이 열 수 없어요'}</span></span><span class="row-val num" id="pf-ver">${version || '확인 중'}</span></div>
        ${ctx.sw.waiting
          ? action('update', '새 버전으로 바꾸기', '새 버전이 준비돼 있어요')
          : action('check', '업데이트 확인', '')}
        ${ctx.standalone ? '' : action('a2hs', '홈 화면에 추가하는 방법', '')}
      </div>
    </div>
  </div></div>`;
  swVersion().then((v) => {
    version = v || (ctx.sw.supported ? '확인 못 함' : '없음');
    const el = $('#pf-ver');
    if (el) el.textContent = version;
    // 서비스 워커가 대답하면 앱 파일과 문제 데이터가 이 기기에 들어 있다는 뜻이다.
    const off = $('#pf-off');
    if (off && v) off.textContent = '인터넷 없이도 열려요';
  });
  if (opts && opts.open === 'export') exportBackup();
}

async function restDays() {
  const eng = ctx.engine;
  const p = eng.progress();
  const picked = new Set(eng.settings.get().restDays);
  const days = p.calendar.filter((d) => !d.isExam && d.day >= p.day);
  const r = await openSheet({
    title: '쉬는 날',
    text: '쉬는 날에는 새 문항을 넣지 않고, 그만큼 다른 날에 나눠 넣어요. 복습은 쉬는 날에도 남아 있어요.',
    body: html`<div class="group" style="background:var(--fill)">${days.length
      ? days.map((d) => html`<div class="row"><span class="row-main"><b id="rd-${d.day}">${fmtMDW(d.day)}</b></span>
          <button class="switch" type="button" role="switch" aria-checked="${String(picked.has(d.day))}" aria-labelledby="rd-${d.day}" data-day="${d.day}"></button></div>`)
      : html`<p class="empty">시험일까지 남은 날이 없어요.</p>`}</div>`,
    actions: [{ id: 'ok', label: '저장', kind: 'primary' }, { id: 'cancel', label: '취소' }],
    onMount: (sheet) => {
      sheet.addEventListener('click', (e) => {
        const b = e.target.closest('[data-day]');
        if (!b) return;
        const on = b.getAttribute('aria-checked') !== 'true';
        b.setAttribute('aria-checked', String(on));
        if (on) picked.add(b.dataset.day);
        else picked.delete(b.dataset.day);
      });
    },
  });
  if (r !== 'ok') return;
  eng.settings.set({ restDays: [...picked] });
  nav.refresh();
}

async function resetProgress() {
  const linked = syncEnabled();
  const first = await confirmSheet({
    title: '진도를 지울까요?',
    text: linked
      ? '이 기기의 학습 기록이 모두 지워져요. 설정은 남아요. 기기 연동은 꺼지고, 저장소와 다른 기기의 기록은 그대로예요.'
      : '이 기기의 학습 기록이 모두 지워져요. 설정은 남아요.',
    ok: '지우기', cancel: '취소', danger: true,
  });
  if (!first) return;
  // 두 번째 확인은 버튼 자리를 바꿔 둔다(같은 자리를 두 번 눌러 지워지는 일을 막는다).
  const second = await openSheet({
    title: '정말 지울까요?',
    text: '되돌릴 수 없어요. 백업이 없으면 처음부터 다시 해야 해요.',
    actions: [{ id: 'cancel', label: '그만두기', kind: 'primary' }, { id: 'wipe', label: '모두 지우기', kind: 'danger' }],
  });
  if (second !== 'wipe') return;
  // 엔진이 설정은 남기고 진도만 비운 기록을 써 넣는다. 저장소를 통째로 비우는 것과 달리 다른 탭도 바뀐 것을 알아챈다.
  const r = ctx.engine.resetProgress({ keepSettings: true });
  if (!r.ok) {
    if (r.reason === 'stale') reloadAfterRefusal(); // 다른 탭이 기록을 바꿨다 → 새로 읽은 뒤 다시 하게 한다
    else toast(r.reason === 'quota' ? '저장 공간이 가득 차서 지우지 못했어요. 기기의 저장 공간을 비운 뒤 다시 해 주세요.' : '지우지 못했어요. 다시 해 주세요.');
    return;
  }
  // 연동을 켜 둔 채면 저장소의 기록이 다시 합쳐져 지운 것이 되살아난다. 이 기기의 연동을 끈다.
  if (linked) disableSync();
  LS.del('ccsa.sesslog');
  LS.del('ccsa.backupAt');
  try {
    sessionStorage.removeItem('ccsa.tab'); // 지운 뒤에는 홈에서 다시 시작한다
    sessionStorage.removeItem('ccsa.view');
  } catch {
    // 못 지워도 설정 탭으로 돌아올 뿐이다.
  }
  location.reload();
}

async function onAct(act) {
  switch (act) {
    case 'export': exportBackup(); break;
    case 'import': importBackup(); break;
    case 'unread': exportUnread(); break;
    case 'reset': resetProgress(); break;
    case 'devsync': openDeviceSync().then(() => nav.refresh()); break;
    case 'rest': restDays(); break;
    case 'a2hs': nav.a2hsSheet(); break;
    case 'update': applyUpdate(); break;
    case 'check': {
      toast('새 버전을 확인하는 중이에요.', { id: 'check', ms: 8000 });
      const r = await checkUpdate();
      if (r === 'waiting') {
        ctx.sw.waiting = true;
        dismissToast('check');
        nav.announceUpdate();
        nav.refresh();
      } else toast(r === 'latest' ? '지금이 최신 버전이에요.' : r === 'offline' ? '확인하지 못했어요. 연결을 확인해 주세요.' : '이 브라우저에서는 확인할 수 없어요.', { id: 'check' });
      break;
    }
    default:
  }
}

export function init() {
  const el = $('#s-prefs');
  el.addEventListener('click', (e) => {
    const eng = ctx.engine;
    const segBtn = e.target.closest('[data-seg] button');
    if (segBtn) {
      const name = segBtn.parentElement.dataset.seg;
      const i = +segBtn.dataset.i;
      if (name === 'answerMode') eng.settings.set({ answerMode: i === 1 ? 'confirm' : 'instant' });
      else if (name === 'ts') setUiPrefs({ ts: TS[i] });
      else if (name === 'theme') setUiPrefs({ theme: THEMES[i] });
      // 다시 그리면 알약이 건너뛰므로 눌린 묶음만 고친다.
      segBtn.parentElement.style.setProperty('--i', i);
      for (const b of $$('button', segBtn.parentElement)) b.setAttribute('aria-checked', String(b === segBtn));
      if (name === 'answerMode') nav.refresh();
      return;
    }
    const sw = e.target.closest('[data-switch]');
    if (sw) {
      const on = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', String(on));
      if (sw.dataset.switch === 'recallFirst') eng.settings.set({ recallFirst: on });
      else setUiPrefs({ [sw.dataset.switch]: on });
      return;
    }
    const step = e.target.closest('[data-step]');
    if (step) {
      const cap = Math.max(10, Math.min(100, eng.settings.get().newCapPerDay + +step.dataset.step));
      eng.settings.set({ newCapPerDay: cap });
      $('#pf-cap').textContent = cap;
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) onAct(act.dataset.act);
  });
  el.addEventListener('change', (e) => {
    if (e.target.id !== 'pf-exam') return;
    const before = ctx.engine.settings.get().examAt;
    const after = ctx.engine.settings.set({ examAt: e.target.value }).examAt;
    if (after === before && e.target.value !== before) {
      e.target.value = before;
      toast('시험 일시를 읽지 못했어요.');
    } else if (dayParts(after)) toast(`시험 일시를 ${fmtMDW(after)}로 바꿨어요.`);
  });
}
