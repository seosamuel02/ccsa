// 다른 탭이 기록을 바꿨을 때: 엔진은 뒤처진 탭의 저장을 거절한다(다른 탭의 기록이 정본이다).
// 화면은 그것을 알아채는 대로 새로 고쳐 최신 기록을 다시 읽는다.
import { ctx } from './ctx.js';

const NOTE = 'ccsa.synced'; // sessionStorage: 다른 탭 때문에 새로 고쳤다는 표시('1' 바뀐 기록을 읽음 · '2' 이 탭의 저장이 거절됨)
let leaving = false;

// 새로 고친 뒤에는 풀던 화면(문제 · 모의고사)으로 바로 돌아가지 않고 탭 화면에서 시작한다.
// 풀던 화면을 다시 여는 것만으로 기록이 저장되는 경우가 있어(모의고사의 문항별 시간),
// 탭 둘이 같이 보일 때 서로를 끝없이 새로 고치게 된다. 탭 화면에서는 누르기 전까지 저장하지 않는다.
function reload(lost) {
  if (leaving) return;
  leaving = true;
  try {
    sessionStorage.setItem(NOTE, lost ? '2' : '1');
    sessionStorage.removeItem('ccsa.view');
  } catch {
    // 표시를 못 남겨도 새로 고침은 한다. 이때는 풀던 화면을 기억하지도 못하니 탭 화면에서 시작한다.
  }
  location.reload();
}

// 엔진이 이 탭의 저장을 거절했을 때(createEngine의 onExternalChange). 방금 한 것은 버려졌다.
export const reloadAfterRefusal = () => reload(true);

function recheck() {
  // 안 보이는 탭은 돌아왔을 때(visibilitychange) 새로 고친다.
  if (leaving || document.hidden || !ctx.engine) return;
  if (ctx.engine.checkExternalChange()) reload(false);
}

export function watchOtherTabs() {
  document.addEventListener('visibilitychange', recheck);
  addEventListener('pageshow', recheck);
  addEventListener('storage', (e) => {
    if (e.key === null || e.key === 'ccsa.state') recheck();
  });
}

// 방금 다른 탭 때문에 새로 고친 것이면 알릴 글을 준다(한 번만).
export function takeSyncNote() {
  try {
    const v = sessionStorage.getItem(NOTE);
    if (v) sessionStorage.removeItem(NOTE);
    if (v === '2') return '다른 탭에서 기록이 바뀌어 다시 불러왔어요. 이 탭에서 방금 한 것은 저장되지 않았어요.';
    return v ? '다른 탭에서 바뀐 기록을 불러왔어요.' : null;
  } catch {
    return null;
  }
}
