// 서비스 워커 등록과 새 버전 바꾸기. 새 버전은 기다리게 두고 사용자가 누를 때만 바꾼다(세션 중에 저절로 바뀌지 않게).
import { ctx } from './ctx.js';

let reloading = false;

export async function initSW(onWaiting) {
  if (!ctx.sw.supported) return;
  try {
    // GitHub Pages는 모든 파일에 max-age=600을 붙인다. sw.js 확인이 그 캐시에 걸리지 않게 한다.
    const reg = await navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
    ctx.sw.reg = reg;
    const flag = () => {
      ctx.sw.waiting = true;
      if (onWaiting) onWaiting();
    };
    // 이미 돌고 있는 워커가 있을 때만 '새 버전'이다. 첫 설치인지는 updatefound 때 가린다:
    // 사파리는 installed · activated · controllerchange를 한꺼번에 알려서, installed 때 컨트롤러를 보면 첫 설치도 새 버전으로 보인다.
    if (reg.waiting && reg.active) flag();
    reg.addEventListener('updatefound', () => {
      const next = reg.installing;
      if (!next || !reg.active) return;
      next.addEventListener('statechange', () => {
        if (next.state === 'installed') flag();
      });
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) location.reload();
    });
    // 홈 화면 앱은 다시 불러오지 않고 깨어나므로 돌아올 때마다 새 버전을 확인한다.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && navigator.onLine !== false) reg.update().catch(() => {});
    });
  } catch {
    ctx.sw.supported = false;
  }
}

export function applyUpdate() {
  const reg = ctx.sw.reg;
  if (!reg || !reg.waiting) {
    location.reload();
    return;
  }
  reloading = true;
  reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(() => location.reload(), 4000); // controllerchange가 안 오는 경우의 안전망
}

// → 'waiting' 새 버전이 준비됨 | 'latest' | 'offline' 확인 못 함 | 'none' 서비스 워커 없음
export async function checkUpdate() {
  const reg = ctx.sw.reg;
  if (!reg) return 'none';
  if (navigator.onLine === false) return 'offline';
  try {
    await reg.update();
  } catch {
    return 'offline';
  }
  if (reg.waiting) return 'waiting';
  const next = reg.installing;
  if (!next) return 'latest';
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('latest'), 20000);
    next.addEventListener('statechange', () => {
      if (next.state === 'installed' || next.state === 'redundant') {
        clearTimeout(timer);
        resolve(next.state === 'installed' ? 'waiting' : 'offline');
      }
    });
  });
}

// 지금 돌고 있는 서비스 워커의 버전 문자열(sw.js 맨 위 VERSION). 없으면 null.
export function swVersion() {
  return new Promise((resolve) => {
    try {
      const sw = navigator.serviceWorker.controller || (ctx.sw.reg && ctx.sw.reg.active);
      if (!sw) return resolve(null);
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve(null), 1500);
      ch.port1.onmessage = (e) => {
        clearTimeout(timer);
        resolve((e.data && e.data.version) || null);
      };
      sw.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
    } catch {
      resolve(null);
    }
  });
}
