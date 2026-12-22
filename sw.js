// CCSA 암기 — 서비스 워커. 앱 파일과 data.enc를 설치할 때 한꺼번에 캐시하고 캐시에서 먼저 준다.
// 배포할 때마다 VERSION을 올린다(파일이 하나라도 바뀌면, data.enc만 바뀌어도). 버전은 여기 한 곳에서만 관리한다.
const VERSION = '2026.12.22-2';
const CACHE = `ccsa-${VERSION}`;
const FILES = [
  './',
  'index.html',
  'styles.css',
  'data.enc',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'js/main.js',
  'js/ui/backup.js',
  'js/ui/browse.js',
  'js/ui/ctx.js',
  'js/ui/detail.js',
  'js/ui/devsync.js',
  'js/ui/dom.js',
  'js/ui/home.js',
  'js/ui/mock.js',
  'js/ui/mockresult.js',
  'js/ui/motion.js',
  'js/ui/prefs.js',
  'js/ui/quiz.js',
  'js/ui/qview.js',
  'js/ui/result.js',
  'js/ui/sheet.js',
  'js/ui/shell.js',
  'js/ui/stats.js',
  'js/ui/sw-client.js',
  'js/ui/sync.js',
  'js/ui/unlock.js',
  'js/ui/weak.js',
  'js/ui/mocktab.js',
  'js/engine/core.js',
  'js/engine/crypto.js',
  'js/engine/days.js',
  'js/engine/index.js',
  'js/engine/loader.js',
  'js/engine/merge.js',
  'js/engine/mock.js',
  'js/engine/plan.js',
  'js/engine/questions.js',
  'js/engine/rules.js',
  'js/engine/session.js',
  'js/engine/shuffle.js',
  'js/engine/state.js',
  'js/engine/stats.js',
  'js/engine/store.js',
  'js/engine/views.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // GitHub Pages는 max-age=600을 붙인다. 옛 파일이 섞이지 않게 HTTP 캐시를 건너뛰고 받는다.
      await Promise.all(
        FILES.map(async (path) => {
          const res = await fetch(new Request(path, { cache: 'reload' }));
          if (!res.ok) throw new Error(`${path} ${res.status}`);
          await cache.put(path, res);
        }),
      );
    })(),
  );
});

// 새 버전은 페이지가 SKIP_WAITING을 보낼 때까지 기다린다(세션 중에 파일이 바뀌지 않게).
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('ccsa-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

const SCOPE = new URL('./', self.location).pathname;

async function respond(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  try {
    const res = await fetch(request);
    // 목록에 없던 파일도 한 번 받으면 넣어 둔다(파일이 늘었는데 목록을 못 고친 경우의 안전망).
    if (res.ok && res.type === 'basic') cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    if (request.mode === 'navigate') {
      const shell = await cache.match('./');
      if (shell) return shell;
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  event.respondWith(respond(request));
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'GET_VERSION' && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
});
