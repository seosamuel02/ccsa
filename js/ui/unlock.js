// 시작 화면: 데이터 잠금 해제(저장된 키 → 주소의 #k= → 암호 입력)와 '홈 화면에 추가' 안내
import { openData, keyFromHash, hasSavedKey, normalizePassphrase } from '../engine/loader.js';
import { $, html, icon } from './dom.js';
import { ctx, LS } from './ctx.js';

const body = () => $('#boot-body');
const foot = () => $('#boot-foot');

function showBusy(text) {
  body().innerHTML = html`<p class="boot-state"><span class="spin"></span><span>${text}</span></p>`;
  foot().innerHTML = '';
}

// 데이터를 열다가 던져진 경우는 까닭을 모른다 → 'unknown'
const open = (passphrase) => openData({ url: 'data.enc', passphrase }).catch(() => ({ ok: false, reason: 'unknown' }));

// 못 연 까닭. 엔진이 주는 글 대신 reason으로 골라 화면의 말투에 맞춘다.
const OPEN_TEXT = {
  network: '문제 데이터를 받지 못했어요. 연결을 확인하고 다시 열어 주세요.',
  'bad-format': '문제 데이터 파일을 읽을 수 없어요. 앱을 새로 고쳐 다시 받아 주세요.',
  unsupported: '이 브라우저에서는 문제 데이터를 풀 수 없어요. iOS와 사파리를 최신 버전으로 올려 주세요.',
};
const openText = (res) => OPEN_TEXT[res.reason] || '문제 데이터를 여는 중에 문제가 생겼어요. 다시 시도해 주세요.';

function askPassphrase(errorText, prev) {
  return new Promise((resolve) => {
    body().innerHTML = html`
      <p class="boot-text">데이터 암호를 입력해 주세요. 한 번 열면 이 기기에서는 다시 묻지 않아요.</p>
      <form class="boot-form" id="boot-form" autocomplete="off">
        <label class="sr" for="boot-pass">데이터 암호</label>
        <input class="field" id="boot-pass" name="ccsa-data-key" type="text" inputmode="text" autocapitalize="none"
          autocorrect="off" spellcheck="false" autocomplete="off" enterkeyhint="go" placeholder="암호" aria-describedby="boot-err" value="${prev || ''}">
        <p class="boot-err" id="boot-err" role="alert">${errorText || ''}</p>
        <button class="cta" type="submit">열기</button>
      </form>
      <p class="boot-text" style="font-size:14px">대소문자, 띄어쓰기, 하이픈은 구분하지 않아요.</p>`;
    foot().innerHTML = '';
    const input = $('#boot-pass');
    // 아이폰은 손가락이 닿기 전에는 자판을 올리지 않는다. 자판이 있는 기기에서만 바로 칠 수 있게 한다.
    if (!matchMedia('(pointer: coarse)').matches) input.focus();
    $('#boot-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!normalizePassphrase(input.value)) {
        $('#boot-err').textContent = '암호를 입력해 주세요.';
        return;
      }
      input.blur();
      resolve(input.value);
    });
  });
}

function askRetry(message) {
  return new Promise((resolve) => {
    body().innerHTML = html`<p class="boot-text" role="alert">${message}</p>`;
    foot().innerHTML = html`<button class="cta" type="button" id="boot-retry">다시 시도</button>`;
    $('#boot-retry').addEventListener('click', () => resolve(), { once: true });
  });
}

function savedPass() {
  try {
    return localStorage.getItem('ccsa.pass') || '';
  } catch {
    return '';
  }
}

// 사파리 탭에서는 주소에 #k=를 남겨 둔다. 그 상태로 '홈 화면에 추가'하면 홈 화면 앱이 같은 주소로 시작해
// 암호를 다시 묻지 않게 하려는 것이다. 홈 화면 앱에서는 키가 저장됐으니 주소에서 지운다.
function settleAddress(typed) {
  try {
    const inHash = keyFromHash(location.hash);
    if (ctx.standalone) {
      if (inHash) history.replaceState(null, '', location.pathname + location.search);
      return;
    }
    // 방금 연 암호(주소나 입력)가 없으면 저장된 암호로 연 것이다. 그때는 주소의 #k=가 틀려 있을 수 있으니 저장된 것을 믿는다.
    const pass = normalizePassphrase(typed || savedPass() || inHash);
    if (pass && normalizePassphrase(inHash || '') !== pass) history.replaceState(null, '', `#k=${encodeURIComponent(pass)}`);
  } catch {
    // 주소를 못 바꿔도 암호 입력 화면으로 풀 수 있다.
  }
}

// 풀릴 때까지 화면에 머문다. 풀린 문항 데이터를 돌려준다.
export async function unlock() {
  const hashPass = keyFromHash(location.hash);
  let typed = null;
  let prev = '';
  let hashFailed = false;
  showBusy('여는 중');
  // 저장된 키가 있으면 그것부터 쓴다(암호에서 키를 다시 만드는 데는 1초쯤 걸린다).
  let res = hasSavedKey() ? await open() : null;
  if ((!res || (!res.ok && /passphrase/.test(res.reason))) && hashPass) {
    res = await open(hashPass);
    if (res.ok) typed = hashPass;
    else hashFailed = res.reason === 'bad-passphrase';
  }
  if (!res) res = await open();

  while (!res.ok) {
    if (res.reason === 'need-passphrase' || res.reason === 'bad-passphrase') {
      const msg = hashFailed
        ? '주소에 들어 있는 암호가 맞지 않아요. 직접 입력해 주세요.'
        : res.reason === 'bad-passphrase'
          ? '암호가 맞지 않아요. 다시 입력해 주세요.'
          : res.stale
            ? '저장해 둔 암호가 더는 맞지 않아요. 새 암호를 입력해 주세요.'
            : '';
      hashFailed = false;
      prev = await askPassphrase(msg, prev);
      showBusy('확인하는 중');
      res = await open(prev);
      if (res.ok) typed = prev;
    } else if (res.reason === 'unsupported') {
      body().innerHTML = html`<p class="boot-text" role="alert">${openText(res)}</p>`;
      foot().innerHTML = '';
      await new Promise(() => {}); // 이 브라우저에서는 더 할 수 있는 것이 없다
    } else {
      await askRetry(openText(res));
      showBusy('여는 중');
      res = await open(typed || hashPass || undefined);
    }
  }
  settleAddress(typed);
  return res.data;
}

export const guideSteps = () => html`<ol class="steps">
  <li>사파리의 공유 버튼 ${icon('share')} 을 눌러요. 안 보이면 <b>⋯</b> 를 먼저 눌러요.</li>
  <li>목록을 내려 <b>홈 화면에 추가</b> ${icon('plus')} 를 골라요.</li>
  <li><b>추가</b>를 누르고, 홈 화면에 생긴 <b>CCSA 암기</b> 아이콘으로 열어요.</li>
</ol>`;

export const GUIDE_WHY =
  '사파리 탭과 홈 화면 앱은 기록을 따로 저장해요. 사파리 탭의 기록은 오래 안 쓰면 지워질 수 있고, 홈 화면 앱의 기록은 남아 있으며 인터넷 없이도 열려요.';
export const GUIDE_FIRST = '홈 화면 앱을 처음 열 때 한 번은 인터넷이 되는 곳에서 열어 주세요. 암호를 다시 물으면 한 번만 더 입력하면 돼요.';

// 사파리 탭으로 처음 열었을 때 한 번 보여 준다. 그 뒤로는 홈의 한 줄 카드로만 알린다.
export function a2hsGuide() {
  if (ctx.standalone || LS.get('ccsa.a2hs')) return Promise.resolve();
  return new Promise((resolve) => {
    $('#boot-title').textContent = '홈 화면에 추가해서 쓰세요';
    body().innerHTML = html`<p class="boot-text">${GUIDE_WHY}</p>${guideSteps()}
      <p class="boot-text" style="font-size:14px">${GUIDE_FIRST}</p>`;
    foot().innerHTML = html`<button class="cta alt" type="button" id="boot-skip">사파리에서 그냥 쓰기</button>`;
    $('#boot-skip').addEventListener(
      'click',
      () => {
        LS.set('ccsa.a2hs', 1);
        resolve();
      },
      { once: true },
    );
  });
}
