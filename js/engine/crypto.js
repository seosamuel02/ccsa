// data.enc 형식과 복호화. Web Crypto와 DecompressionStream만 쓰므로 브라우저와 Node 22가 같은 코드를 탄다.
// 파일: "CCSA1"(5) | salt(16) | iv(12) | AES-256-GCM 암호문 + 태그(16).  평문 = gzip(JSON)
// 키 = PBKDF2-HMAC-SHA256(정규화한 암호, salt, 600,000회)

export const MAGIC = 'CCSA1';
export const SALT_LEN = 16;
export const IV_LEN = 12;
export const KDF_ITERATIONS = 600000;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN;
const TAG_LEN = 16;

function coded(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

// 입력 실수를 줄이려고 소문자로 바꾸고 공백 · 하이픈(비슷하게 생긴 줄표 포함)을 뺀다.
// 암호화하는 쪽(encrypt.mjs)도 이 함수를 쓰므로 두 쪽이 어긋나지 않는다.
export function normalizePassphrase(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s​-‍⁠﻿\-‐-―−]/g, '');
}

export function parseEnvelope(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length <= HEADER_LEN + TAG_LEN) throw coded('bad-format');
  for (let i = 0; i < MAGIC.length; i++) if (u8[i] !== MAGIC.charCodeAt(i)) throw coded('bad-format');
  const saltEnd = MAGIC.length + SALT_LEN;
  return { salt: u8.slice(MAGIC.length, saltEnd), iv: u8.slice(saltEnd, HEADER_LEN), body: u8.slice(HEADER_LEN) };
}

function subtle() {
  const s = globalThis.crypto && globalThis.crypto.subtle;
  if (!s) throw coded('unsupported');
  return s;
}

export function isSupported() {
  return !!(globalThis.crypto && globalThis.crypto.subtle) && typeof DecompressionStream !== 'undefined';
}

export async function deriveKeyBytes(passphrase, salt) {
  const raw = new TextEncoder().encode(normalizePassphrase(passphrase));
  const material = await subtle().importKey('raw', raw, 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: KDF_ITERATIONS },
    material,
    256,
  );
  return new Uint8Array(bits);
}

async function decryptBody(keyBytes, iv, body) {
  const key = await subtle().importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv }, key, body));
  } catch {
    // GCM 태그가 안 맞는 경우다. 키(암호)가 틀렸거나 파일이 바뀐 것.
    throw coded('bad-passphrase');
  }
}

async function pipe(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzip(bytes) {
  if (typeof DecompressionStream === 'undefined') throw coded('unsupported');
  try {
    return await pipe(bytes, new DecompressionStream('gzip'));
  } catch {
    throw coded('bad-format');
  }
}

export async function gzip(bytes) {
  if (typeof CompressionStream === 'undefined') throw coded('unsupported');
  return pipe(bytes, new CompressionStream('gzip'));
}

// 봉투와 키로 문항 JSON을 꺼낸다. 실패하면 code가 붙은 Error.
export async function openEnvelope(env, keyBytes) {
  const plain = await gunzip(await decryptBody(keyBytes, env.iv, env.body));
  try {
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw coded('bad-format');
  }
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function toBase64(bytes) {
  let bin = '';
  // 큰 배열을 한 번에 펼치면 인자 수 한도에 걸린다.
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(text) {
  const bin = atob(String(text).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
