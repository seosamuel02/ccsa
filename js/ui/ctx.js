// 화면 모듈이 같이 쓰는 것: 엔진 · 환경 · 화면 설정 · 화면 사이 이동
import { root } from './dom.js';
import { setHaptic } from './motion.js';

export const ctx = {
  engine: null,
  store: null,
  standalone: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches,
  persisted: null, // navigator.storage.persist() 결과(true · false · null = 알 수 없음)
  sw: { supported: 'serviceWorker' in navigator, reg: null, waiting: false },
};

// shell.js가 채운다. 화면 모듈끼리 서로 import하지 않고 이것으로 오간다.
export const nav = {};

// 저장이 안 될 때 보여 줄 글. 엔진이 주는 글 대신 code로 골라 화면의 말투에 맞춘다.
const SAVE_TEXT = {
  quota: '저장 공간이 가득 차서 기록을 저장하지 못하고 있어요. 설정에서 기록을 내보내 두세요.',
  unavailable: '이 브라우저 설정에서는 기록을 저장할 수 없어요.',
  stale: '다른 탭에서 기록이 바뀌었어요. 이 탭을 새로 고쳐 주세요.',
};
export const saveText = (status) => SAVE_TEXT[status && status.code] || '기록을 저장하지 못했어요.';

// 던지지 않는 localStorage(JSON). 진도는 엔진이 저장하고, 여기는 화면이 기기에만 두는 작은 값들이다.
export const LS = {
  get(key) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? null : JSON.parse(v);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  del(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // 지울 수 없는 환경이면 둘 것도 없다.
    }
  },
};

const UI_DEFAULTS = { theme: 'system', ts: 1, haptic: true, tapCorrect: true };
const MIRROR = 'ccsa.ui'; // 엔진을 열기 전(잠금 화면)에도 화면 모드 · 글자 크기를 맞추려고 따로 둔다

export function uiPrefs() {
  const saved = ctx.engine ? ctx.engine.settings.get().ui : LS.get(MIRROR);
  return { ...UI_DEFAULTS, ...(saved || {}) };
}

export function setUiPrefs(patch) {
  if (ctx.engine) ctx.engine.settings.set({ ui: patch });
  applyPrefs();
}

const dark = matchMedia('(prefers-color-scheme: dark)');

export function applyPrefs() {
  const p = uiPrefs();
  const forced = p.theme === 'light' || p.theme === 'dark';
  const theme = forced ? p.theme : dark.matches ? 'dark' : 'light';
  root.dataset.theme = theme;
  root.style.setProperty('--ts', String(p.ts));
  // 홈 화면 앱의 상태 표시줄 색을 고른 화면 모드에 맞춘다(theme-color 두 줄은 시스템 설정 기준이라 직접 덮어쓴다).
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    const own = (m.getAttribute('media') || '').includes('dark') ? 'dark' : 'light';
    m.setAttribute('content', (forced ? theme : own) === 'dark' ? '#000000' : '#F2F2F7');
  }
  LS.set(MIRROR, { theme: p.theme, ts: p.ts });
  setHaptic(p.haptic !== false);
}

dark.addEventListener('change', applyPrefs);
