// 진도 저장 어댑터(localStorage). 엔진은 이 모양({ load, save, stamp })만 알고 저장소를 직접 만지지 않는다.

const PERSIST_FLAG = 'ccsa.persistAsked';
const PROBE = '__ccsa_probe__';

const isQuota = (e) =>
  !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

// 저장소를 읽을 수 있는지와 쓸 수 있는지를 따로 본다.
// 쓰기만 안 되는 경우(저장 공간이 가득 참)에도 저장돼 있는 기록은 읽어서 보여 줘야 한다.
function probe(storage) {
  if (!storage) return { readable: false, status: 'none' };
  try {
    storage.getItem(PROBE);
  } catch {
    return { readable: false, status: 'none' };
  }
  try {
    storage.setItem(PROBE, '1');
    storage.removeItem(PROBE);
    return { readable: true, status: 'ok' };
  } catch (e) {
    return { readable: true, status: isQuota(e) ? 'full' : 'none' };
  }
}

// 저장된 글의 '판' 표시(seq와 쓴 쪽). 통째로 풀지 않으려고 앞머리만 본다(seq · writer는 글의 맨 앞쪽에 있다).
// 엔진 쪽 stampOfState(state.js)와 같은 글이 나와야 한다.
function stampOfRaw(raw) {
  if (raw == null) return null;
  const head = raw.slice(0, 400);
  const seq = /"seq":(\d+)/.exec(head);
  if (!seq) return `?${raw.length}:${head.slice(0, 80)}`; // 모양이 다른 글이면 길이와 앞머리로 견준다
  const writer = /"writer":"([^"]*)"/.exec(head);
  return `${seq[1]}:${writer ? writer[1] : ''}`;
}

export function createLocalStore({ storage, key = 'ccsa.state' } = {}) {
  const st = storage === undefined ? defaultStorage() : storage;
  const found = probe(st);
  const readable = found.readable;
  let status = found.status;
  const corruptKey = `${key}.corrupt`;
  let memory = null; // 저장소를 아예 못 쓰는 환경에서는 메모리에만 둔다(앱을 닫으면 사라짐)
  let problem = null;

  return {
    // ok = 읽고 씀 · full = 읽을 수는 있는데 공간이 없어 못 씀 · none = 저장소를 못 씀
    // 저장이 되고 안 됨에 따라 쓰는 동안에도 바뀐다.
    get status() {
      return status;
    },
    // 기록이 이 창에서만 살아 있는 환경(저장소 없음)
    get volatile() {
      return status === 'none';
    },
    get problem() {
      return problem;
    },

    load() {
      if (!readable) return memory;
      const raw = st.getItem(key);
      if (raw == null) return null;
      try {
        return JSON.parse(raw);
      } catch {
        this.keepCorrupt();
        problem = 'corrupt';
        return null;
      }
    },

    // 지금 저장돼 있는 기록의 판 표시. 엔진이 저장 직전에 견줘 다른 탭이 쓴 것을 덮어쓰지 않게 한다.
    stamp() {
      if (!readable) return memory ? stampOfRaw(JSON.stringify(memory)) : null;
      return stampOfRaw(st.getItem(key));
    },

    save(obj) {
      const text = JSON.stringify(obj);
      if (!readable) {
        memory = JSON.parse(text);
        return;
      }
      try {
        try {
          st.setItem(key, text);
        } catch {
          // 자리가 모자라면 보관해 둔 깨진 기록부터 버리고 한 번 더 해 본다. 그래도 안 되면 엔진이 알린다.
          st.removeItem(corruptKey);
          st.setItem(key, text);
        }
        status = 'ok';
      } catch (e) {
        // 실패한 쓰기는 앞서 저장된 기록을 건드리지 않는다.
        if (isQuota(e)) status = 'full';
        throw e;
      }
    },

    // 못 읽은 기록을 덮어쓰기 전에 따로 남긴다(손으로 되살릴 수 있게).
    keepCorrupt() {
      if (!readable) return;
      try {
        const raw = st.getItem(key);
        if (raw != null) st.setItem(corruptKey, raw);
      } catch {
        // 남길 자리가 없으면 포기한다.
      }
    },

    clear() {
      memory = null;
      if (readable) st.removeItem(key);
    },

    bytes() {
      if (!readable) return memory ? JSON.stringify(memory).length : 0;
      const raw = st.getItem(key);
      return raw ? raw.length : 0;
    },
  };
}

// 저장소를 브라우저가 임의로 비우지 않게 한 번만 요청한다. 지원하지 않으면 null.
export async function requestPersist(storage) {
  try {
    const sm = globalThis.navigator && globalThis.navigator.storage;
    if (!sm || !sm.persist) return null;
    const st = storage === undefined ? defaultStorage() : storage;
    let asked = false;
    try {
      asked = !!st && !!st.getItem(PERSIST_FLAG);
      if (st && !asked) st.setItem(PERSIST_FLAG, '1');
    } catch {
      // 표시를 못 남겨도 요청은 한다.
    }
    if (asked) return sm.persisted ? await sm.persisted() : null;
    return await sm.persist();
  } catch {
    return null;
  }
}
