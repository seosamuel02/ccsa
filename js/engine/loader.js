// data.enc 받기 → 복호화 → 문항. 브라우저 전용 창구(fetch · localStorage)지만 둘 다 주입할 수 있다.
// 풀린 문항은 메모리에만 둔다. 저장하는 것은 정규화한 암호와 파생 키뿐이다(BUILD_BRIEF 5절).

import {
  parseEnvelope, deriveKeyBytes, openEnvelope, normalizePassphrase, isSupported, toHex, toBase64, fromBase64,
} from './crypto.js';

export { normalizePassphrase };

const PASS_KEY = 'ccsa.pass';
const KEY_PREFIX = 'ccsa.key.';

const MESSAGES = {
  'need-passphrase': '데이터 암호를 입력해 주세요.',
  'bad-passphrase': '암호가 맞지 않습니다. 다시 입력해 주세요.',
  network: '문제 데이터를 받지 못했습니다. 연결을 확인하고 다시 열어 주세요.',
  'bad-format': '문제 데이터 파일을 읽을 수 없습니다. 앱을 새로 고쳐 다시 받아 주세요.',
  unsupported: '이 브라우저에서는 문제 데이터를 풀 수 없습니다. iOS와 사파리를 최신 버전으로 올려 주세요.',
};

const fail = (reason, extra) => ({ ok: false, reason, message: MESSAGES[reason], ...extra });

// localStorage가 막힌 환경(사생활 보호 모드 등)에서도 던지지 않게 감싼다.
function wrapStorage(storage) {
  let st = storage;
  if (st === undefined) {
    try {
      st = globalThis.localStorage;
    } catch {
      st = null;
    }
  }
  const safe = (fn, dflt) => {
    try {
      return st ? fn(st) : dflt;
    } catch {
      return dflt;
    }
  };
  return {
    get: (k) => safe((s) => s.getItem(k), null),
    set: (k, v) => safe((s) => (s.setItem(k, v), true), false),
    remove: (k) => safe((s) => s.removeItem(k), undefined),
    keys: () =>
      safe((s) => {
        const out = [];
        for (let i = 0; i < s.length; i++) out.push(s.key(i));
        return out;
      }, []),
  };
}

// 암호를 다시 넣어 재시도할 때 파일을 또 받지 않게 잡아 둔다.
let held = null;

async function fetchBytes(url, fetchFn) {
  if (held && held.url === url) return held.bytes;
  const res = await fetchFn(url);
  if (!res || !res.ok) throw new Error(`http ${res ? res.status : ''}`);
  return new Uint8Array(await res.arrayBuffer());
}

export function keyFromHash(hash) {
  const m = /(?:^|[#&?])k=([^&]*)/.exec(String(hash ?? ''));
  if (!m) return null;
  let value = m[1];
  try {
    value = decodeURIComponent(value);
  } catch {
    // % 가 잘못 들어간 주소는 적힌 그대로 쓴다.
  }
  return normalizePassphrase(value) ? value : null;
}

export function hasSavedKey(storage) {
  const st = wrapStorage(storage);
  return st.get(PASS_KEY) != null || st.keys().some((k) => k && k.startsWith(KEY_PREFIX));
}

export function forgetKey(storage) {
  const st = wrapStorage(storage);
  st.remove(PASS_KEY);
  for (const k of st.keys()) if (k && k.startsWith(KEY_PREFIX)) st.remove(k);
}

// → { ok:true, data, source } | { ok:false, reason, message }
export async function openData({ url = 'data.enc', passphrase, storage, fetchFn } = {}) {
  if (!isSupported()) return fail('unsupported');
  const st = wrapStorage(storage);
  const doFetch = fetchFn || globalThis.fetch;

  let bytes;
  try {
    bytes = await fetchBytes(url, doFetch);
  } catch {
    return fail('network');
  }
  let env;
  try {
    env = parseEnvelope(bytes);
  } catch {
    held = null;
    return fail('bad-format');
  }
  held = { url, bytes };

  const slot = KEY_PREFIX + toHex(env.salt);
  const typed = normalizePassphrase(passphrase);
  const tries = [];
  if (typed) tries.push({ source: 'passphrase', pass: typed });
  const savedKey = st.get(slot);
  if (savedKey) tries.push({ source: 'saved-key', key: savedKey });
  const savedPass = st.get(PASS_KEY);
  if (savedPass && savedPass !== typed) tries.push({ source: 'saved-passphrase', pass: savedPass });
  if (tries.length === 0) return fail('need-passphrase');

  let broken = false;
  for (const t of tries) {
    try {
      const keyBytes = t.key ? fromBase64(t.key) : await deriveKeyBytes(t.pass, env.salt);
      const data = await openEnvelope(env, keyBytes);
      // 다음 실행부터 묻지 않게 저장한다. 다른 salt의 옛 키는 지운다.
      for (const k of st.keys()) if (k && k.startsWith(KEY_PREFIX) && k !== slot) st.remove(k);
      st.set(slot, toBase64(keyBytes));
      if (t.pass) st.set(PASS_KEY, t.pass);
      return { ok: true, data, source: t.source };
    } catch (e) {
      if (e && e.code === 'unsupported') return fail('unsupported');
      if (e && e.code === 'bad-format') broken = true;
      // 맞지 않는 저장값은 지워 다음에 또 시도하지 않게 한다.
      if (t.source === 'saved-key') st.remove(slot);
      if (t.source === 'saved-passphrase') st.remove(PASS_KEY);
    }
  }
  // 태그 검증까지 통과했는데 내용이 깨져 있으면 암호 문제가 아니다.
  if (broken) {
    held = null;
    return fail('bad-format');
  }
  // 입력한 암호가 없는데 저장값만 틀렸던 경우는 '틀렸습니다'가 아니라 다시 묻는 화면으로 보낸다.
  return typed ? fail('bad-passphrase') : fail('need-passphrase', { stale: true });
}
