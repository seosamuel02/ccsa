// 진도 저장 어댑터(localStorage). 엔진은 이 모양({ load, save })만 알고 저장소를 직접 만지지 않는다.

const PERSIST_FLAG = 'ccsa.persistAsked';

function usable(storage) {
  try {
    const probe = '__ccsa_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function pickStorage(storage) {
  if (storage !== undefined) return storage && usable(storage) ? storage : null;
  try {
    const st = globalThis.localStorage;
    return st && usable(st) ? st : null;
  } catch {
    return null;
  }
}

export function createLocalStore({ storage, key = 'ccsa.state' } = {}) {
  const st = pickStorage(storage);
  const corruptKey = `${key}.corrupt`;
  let memory = null; // 저장소를 못 쓰는 환경에서는 메모리에만 둔다(앱을 닫으면 사라짐)
  let problem = null;

  return {
    volatile: !st,
    get problem() {
      return problem;
    },

    load() {
      if (!st) return memory;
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

    save(obj) {
      const text = JSON.stringify(obj);
      if (!st) {
        memory = JSON.parse(text);
        return;
      }
      try {
        st.setItem(key, text);
      } catch (e) {
        // 자리가 모자라면 보관해 둔 깨진 기록부터 버리고 한 번 더 해 본다. 그래도 안 되면 엔진이 알린다.
        st.removeItem(corruptKey);
        st.setItem(key, text);
      }
    },

    // 못 읽은 기록을 덮어쓰기 전에 따로 남긴다(손으로 되살릴 수 있게).
    keepCorrupt() {
      if (!st) return;
      try {
        const raw = st.getItem(key);
        if (raw != null) st.setItem(corruptKey, raw);
      } catch {
        // 남길 자리가 없으면 포기한다.
      }
    },

    clear() {
      memory = null;
      if (st) st.removeItem(key);
    },

    bytes() {
      if (!st) return memory ? JSON.stringify(memory).length : 0;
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
    const st = pickStorage(storage);
    if (st && st.getItem(PERSIST_FLAG)) return sm.persisted ? await sm.persisted() : null;
    if (st) st.setItem(PERSIST_FLAG, '1');
    return await sm.persist();
  } catch {
    return null;
  }
}
