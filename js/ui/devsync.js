// 기기 연동(켜야 쓰는 기능): GitHub 비공개 저장소의 파일 하나에 기록을 맞춰 아이폰과 PC가 같은 기록을 쓴다.
// 꺼져 있으면(토큰이 없으면) 아무 요청도 보내지 않고 지금처럼 이 기기에만 저장한다.
// 토큰은 이 기기의 localStorage(ccsa.sync.token)에만 둔다. 백업 · 내보내기 · 주소 · 콘솔에는 내보내지 않는다.
// 합치는 규칙은 엔진(engine/merge.js)에 있다. 여기는 언제 맞출지와 GitHub와 주고받는 일만 한다.
import { $, html, fmtStamp } from './dom.js';
import { ctx, nav, LS } from './ctx.js';
import { openSheet, confirmSheet, toast } from './sheet.js';
import { toBase64, fromBase64 } from '../engine/crypto.js';

const K = {
  token: 'ccsa.sync.token',
  repo: 'ccsa.sync.repo', // 'owner/repo' 또는 'owner/repo/경로.json'
  api: 'ccsa.sync.api', // 비워 두면 GitHub. 시험할 때만 바꾼다
  status: 'ccsa.sync.status', // { at: 마지막으로 맞춘 시각, err: 마지막 실패 까닭 }
  before: 'ccsa.sync.before', // 처음 합치기 직전(또는 기록이 줄기 직전)의 이 기기 기록
  beforeAt: 'ccsa.sync.beforeAt',
};
const DEFAULT_PATH = 'ccsa.json';
const GITHUB = 'https://api.github.com';
const TRIES = 4; // 다른 기기와 동시에 올려 부딪히면 다시 읽어 합치고 올리는 횟수
const RETRY_MS = 60000;

const ERR = {
  offline: '인터넷에 연결되지 않아 못 맞췄어요. 기록은 이 기기에 있고, 연결되면 다시 맞춰요.',
  auth: '토큰이 맞지 않거나 기한이 지났어요. 새 토큰을 넣어 주세요.',
  forbidden: '토큰에 이 저장소의 Contents 읽기 · 쓰기 권한이 없어요.',
  notfound: '저장소를 찾지 못했어요. 이름과, 토큰에 고른 저장소를 확인해 주세요.',
  conflict: '다른 기기와 동시에 맞추느라 못 끝냈어요. 잠시 뒤 다시 맞춰요.',
  server: 'GitHub에서 답을 받지 못했어요. 잠시 뒤 다시 맞춰요.',
  'bad-remote': '저장소의 파일이 이 앱의 기록이 아니에요. 파일 경로를 확인해 주세요.',
  'bad-version': '더 새 버전의 앱이 올린 기록이에요. 앱을 새 버전으로 바꿔 주세요.',
  setup: '저장소는 owner/repo 모양으로 넣어 주세요.',
};
const RETRYABLE = new Set(['offline', 'conflict', 'server']);

const fail = (code) => Object.assign(new Error(code), { code });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// 'owner/repo', 'owner/repo/폴더/파일.json', 'https://github.com/owner/repo' 모두 받는다.
export function parseRepo(text) {
  let s = String(text || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/^\/+|\/+$/g, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) return null;
  const path = parts.slice(2).join('/') || DEFAULT_PATH;
  if (path.split('/').some((p) => p === '.' || p === '..')) return null;
  return { owner, repo, path };
}

export const syncEnabled = () => !!LS.get(K.token) && !!parseRepo(LS.get(K.repo));

// 연동을 끈다(토큰을 지운다). 저장소 이름과 연동 전 기록은 남긴다.
export function disableSync() {
  LS.del(K.token);
  LS.del(K.status);
}

// 설정 줄에 쓸 한 줄
export function syncLine() {
  if (!syncEnabled()) return '꺼져 있어요 · 기록은 이 기기에만 있어요';
  const st = LS.get(K.status) || {};
  if (st.err) return ERR[st.err] || ERR.server;
  if (st.at) return `마지막으로 맞춤 ${fmtStamp(st.at)}`;
  return '켜져 있어요 · 아직 맞춘 적 없어요';
}

function api() {
  const a = LS.get(K.api);
  return typeof a === 'string' && /^https?:\/\//.test(a) ? a.replace(/\/+$/, '') : GITHUB;
}

const enc = (s) => encodeURIComponent(s);
const repoUrl = (t) => `${api()}/repos/${enc(t.owner)}/${enc(t.repo)}`;
const fileUrl = (t) => `${repoUrl(t)}/contents/${t.path.split('/').map(enc).join('/')}`;

async function call(method, url, token, body, accept = 'application/vnd.github+json') {
  try {
    return await fetch(url, {
      method,
      cache: 'no-store', // GitHub이 붙이는 60초 캐시를 건너뛴다(옛 sha로 쓰면 부딪힌다)
      headers: {
        Accept: accept,
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
    });
  } catch {
    throw fail('offline');
  }
}

function codeOf(res) {
  if (res.status === 401) return fail('auth');
  if (res.status === 403) return fail(res.headers.get('x-ratelimit-remaining') === '0' ? 'server' : 'forbidden');
  if (res.status === 404) return fail('notfound');
  if (res.status === 409 || res.status === 422) return fail('conflict');
  return fail('server');
}

// → { sha, text } (파일이 아직 없으면 sha · text가 null)
async function readRemote(t, token) {
  // object 형식: 1MB가 넘는 파일도 내용만 비운 채 sha를 준다(그때는 아래에서 blob으로 받는다)
  const res = await call('GET', fileUrl(t), token, undefined, 'application/vnd.github.object+json');
  if (res.status === 404) {
    // 파일이 없는지(처음 맞춤), 저장소를 못 보는지 가린다
    const r2 = await call('GET', repoUrl(t), token);
    if (r2.ok) return { sha: null, text: null };
    throw codeOf(r2);
  }
  if (!res.ok) throw codeOf(res);
  const j = await res.json().catch(() => null);
  if (!j || typeof j.sha !== 'string') throw fail('bad-remote');
  let b64 = j.encoding === 'base64' ? j.content : '';
  if (!b64) {
    // 1MB가 넘는 파일은 내용이 비어 온다. blob으로 따로 받는다
    const r3 = await call('GET', `${repoUrl(t)}/git/blobs/${enc(j.sha)}`, token);
    if (!r3.ok) throw codeOf(r3);
    const b = await r3.json().catch(() => null);
    b64 = b && b.content;
    if (typeof b64 !== 'string') throw fail('bad-remote');
  }
  let text;
  try {
    text = new TextDecoder().decode(fromBase64(b64));
  } catch {
    throw fail('bad-remote');
  }
  return { sha: j.sha, text };
}

// → true(올림) · false(그사이 다른 기기가 올려 sha가 어긋남)
async function writeRemote(t, token, text, sha) {
  const body = JSON.stringify({
    message: `기록 맞춤 ${new Date().toISOString().slice(0, 16)}`,
    content: toBase64(new TextEncoder().encode(text)),
    ...(sha ? { sha } : {}),
  });
  const res = await call('PUT', fileUrl(t), token, body);
  if (res.ok) return true;
  if (res.status === 409 || res.status === 422) return false;
  throw codeOf(res);
}

// 탭 화면 위에 다른 화면(문제 · 모의고사 · 결과 · 문항 상세)이 덮여 있으면 화면이 열린 것으로 본다.
// 그때 풀던 세션 · 모의고사가 있으면 엔진이 이 기기 기록은 그대로 두고 올리기만 한다(풀던 카드가 바뀌지 않게).
const screenOpen = () => {
  if (typeof nav.depth === 'function' && nav.depth() > 0) return true;
  const q = $('#s-quiz');
  const m = $('#s-mock');
  return !!((q && !q.hidden) || (m && !m.hidden));
};

// 처음 합치기 직전(또는 합치면 기록이 줄 때) 이 기기 기록을 떠 둔다. 못 떠 두면 이번에는 합치지 않는다.
function keepBefore({ dropped }) {
  if (LS.get(K.before) && !dropped) return true;
  if (!LS.set(K.before, ctx.engine.exportState())) return false;
  LS.set(K.beforeAt, Date.now());
  return true;
}

let running = null;
let again = false;
let retryTimer = 0;
let lastRun = 0;
let onStatus = null; // 열려 있는 연동 시트의 상태 줄을 고치는 함수

function setStatus(patch) {
  const prev = LS.get(K.status) || {};
  LS.set(K.status, { ...prev, ...patch });
  if (onStatus) onStatus();
}

async function run() {
  const token = LS.get(K.token);
  const t = parseRepo(LS.get(K.repo));
  if (!token || !t) throw fail('setup');
  // 처음 맞추기 전에 이 기기 기록을 떠 둔다(설정의 [연동 전 기록으로 되돌리기]).
  if (!LS.get(K.before)) keepBefore({ dropped: 0 });
  for (let i = 0; i < TRIES; i++) {
    const remote = await readRemote(t, token);
    const r = await ctx.engine.syncMerge(remote.text, { screenOpen: screenOpen(), beforeApply: keepBefore });
    if (!r.ok) {
      // 다른 탭이 기록을 바꿨다: 그 탭의 기록이 정본이라 이 탭은 곧 새로 고친다(sync.js). 다음에 다시 맞춘다.
      if (r.error === 'stale') return 'stale';
      throw fail(r.error === 'bad-version' ? 'bad-version' : 'bad-remote');
    }
    if (r.applied) {
      nav.refresh();
      if (r.added > 0) toast(`다른 기기에서 푼 기록 ${r.added}개를 합쳤어요.`, { id: 'devsync' });
    }
    if (!r.upload || (await writeRemote(t, token, r.payload, remote.sha))) {
      setStatus({ at: Date.now(), err: null });
      return r.busy ? 'pushed' : 'ok';
    }
    await sleep(300 * (i + 1) + Math.floor(Math.random() * 300));
  }
  throw fail('conflict');
}

// 지금 맞춘다. 이미 맞추는 중이면 끝난 뒤 한 번 더 맞춘다. manual이면 실패를 던진다(시트가 보여 준다).
export function syncNow({ manual = false } = {}) {
  if (!ctx.engine || !syncEnabled()) return Promise.resolve('off');
  if (running) {
    again = true;
    return running;
  }
  lastRun = Date.now();
  clearTimeout(retryTimer);
  retryTimer = 0;
  running = (async () => {
    try {
      return await run();
    } catch (e) {
      const code = (e && e.code) || 'server';
      setStatus({ err: code, errAt: Date.now() });
      if (RETRYABLE.has(code) && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = 0;
          if (!document.hidden) syncNow();
        }, RETRY_MS);
      }
      if (manual) throw e;
      return 'error';
    } finally {
      running = null;
      if (again) {
        again = false;
        setTimeout(() => syncNow(), 300);
      }
    }
  })();
  return running;
}

// 세션 · 모의고사가 끝났을 때처럼 곧 맞추면 되는 때
export function syncSoon() {
  if (syncEnabled()) setTimeout(() => syncNow(), 400);
}

// 앱을 열었을 때 한 번 맞추고, 앱을 내릴 때(최대한) · 돌아올 때 · 인터넷이 다시 될 때 맞춘다.
export function startDeviceSync() {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) syncNow();
    else if (Date.now() - lastRun > 20000) syncNow();
  });
  addEventListener('online', () => syncNow());
  syncNow();
}

// ── 설정의 [기기 연동] 시트 ──
export async function openDeviceSync() {
  const t = parseRepo(LS.get(K.repo));
  const hasToken = !!LS.get(K.token);
  const hasBefore = !!LS.get(K.before);
  const status = () => {
    const el = $('#ds-status');
    if (el) el.textContent = syncLine();
  };
  const actions = [
    {
      id: 'now', label: '지금 맞추기', kind: 'primary',
      run: async () => {
        const repoText = $('#ds-repo').value.trim();
        const tokenText = $('#ds-token').value.trim();
        if (!parseRepo(repoText)) {
          toast(ERR.setup);
          return;
        }
        if (!tokenText && !LS.get(K.token)) {
          toast('토큰을 넣어 주세요.');
          return;
        }
        LS.set(K.repo, repoText);
        if (tokenText) {
          LS.set(K.token, tokenText);
          $('#ds-token').value = '';
          $('#ds-token').placeholder = '저장돼 있어요(바꿀 때만 넣기)';
        }
        const el = $('#ds-status');
        if (el) el.textContent = '맞추는 중이에요…';
        try {
          const r = await syncNow({ manual: true });
          status();
          if (r === 'ok' || r === 'pushed') toast('맞췄어요.', { id: 'devsync-done' });
        } catch {
          status();
        }
      },
    },
  ];
  if (hasToken) {
    actions.push({
      id: 'off', label: '연동 끄기',
      run: (close) => {
        disableSync();
        close('off');
        toast('연동을 껐어요. 기록은 이 기기에 그대로 있어요.');
      },
    });
  }
  if (hasBefore) actions.push({ id: 'restore', label: '연동 전 기록으로 되돌리기' });
  actions.push({ id: 'close', label: '닫기' });
  onStatus = status;
  const r = await openSheet({
    title: '기기 연동',
    text: [
      '아이폰과 PC가 같은 기록을 쓰게 해요. GitHub 비공개 저장소의 파일 하나에 두 기기의 기록을 합쳐 둬요.',
      '토큰은 이 기기에만 저장되고 백업에는 들어가지 않아요.',
    ],
    body: html`<div style="margin-top:12px;display:grid;gap:8px">
      <label for="ds-repo"><b>저장소</b></label>
      <input class="field" id="ds-repo" value="${LS.get(K.repo) || ''}" placeholder="owner/repo" autocomplete="off" autocapitalize="off" spellcheck="false">
      <label for="ds-token"><b>토큰</b></label>
      <input class="field" id="ds-token" type="password" value="" placeholder="${hasToken ? '저장돼 있어요(바꿀 때만 넣기)' : 'github_pat_로 시작하는 토큰'}" autocomplete="off" autocapitalize="off" spellcheck="false">
      <p class="group-note" id="ds-status" role="status" style="margin:4px 0 0">${syncLine()}</p>
      ${t && t.path !== DEFAULT_PATH ? html`<p class="group-note" style="margin:0">파일: ${t.path}</p>` : ''}
    </div>`,
    actions,
  });
  onStatus = null;
  if (r === 'restore') await restoreBefore();
}

async function restoreBefore() {
  const at = LS.get(K.beforeAt);
  const ok = await confirmSheet({
    title: '연동 전 기록으로 되돌릴까요?',
    text: `${at ? `${fmtStamp(at)}에 떠 둔 ` : ''}이 기기의 기록으로 바꿔요. 그 뒤에 푼 것은 이 기기에서 사라지고, 연동은 꺼져요.`,
    ok: '되돌리기', cancel: '취소', danger: true,
  });
  if (!ok) return;
  disableSync();
  const r = ctx.engine.importState(LS.get(K.before) || '');
  if (!r.ok) {
    toast('되돌리지 못했어요. 떠 둔 기록을 읽을 수 없어요.');
    return;
  }
  toast('연동 전 기록으로 되돌렸어요.');
  nav.refresh();
}
