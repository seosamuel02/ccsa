// 보기 섞기(learn_spec 7.1). 보기가 다른 보기를 위치나 글자로 가리키면 섞으면 안 된다.

// 맨 끝에 고정하면 되는 보기: "All of the above", "None of these", "Both are correct" …
const PIN_PATTERNS = [
  /\b(all|none|both|neither|either|any|some|each|one|two|three)\s+of\s+(the\s+)?(above|these|those|them)\b/i,
  /\b(all|none|both|neither|either)\s+(of\s+)?the\s+(above|others?|listed|mentioned|options|answers|choices|statements)\b/i,
  /\b(the|of)\s+above\b/i,
  /\b(all|none|both|neither)\s+(are|is)\s+(correct|true|false|incorrect|valid|wrong|right)\b/i,
  /^\s*(both|neither|either)\s*\.?\s*$/i,
];

// 글자로 다른 보기를 가리키는 보기: "Both A and B", "A and C", "Options B and D" … → 통째로 섞지 않는다.
// 글자는 대문자만 본다(영어 관사 a와 헷갈리지 않게).
const LETTER_PATTERNS = [
  /\b(?:[Bb]oth|[Ee]ither|[Nn]either)\s+\(?[A-E]\)?\s*(?:and|or|nor|&)\s*\(?[A-E]\)?(?![A-Za-z])/,
  /(?:^|[\s(,;])\(?[A-E]\)?(?:\s*[,&]\s*|\s+(?:and|or|nor)\s+)\(?[A-E]\)?(?=$|[\s).,;])/,
  /\b(?:[Oo]ptions?|[Aa]nswers?|[Cc]hoices?)\s+\(?[A-E]\)?(?![A-Za-z])/,
  /\b(?:[Oo]nly|[Jj]ust)\s+\(?[A-E]\)?(?=$|[\s).,;])/,
];

// 원본 순서의 보기 문장들 → { mode: 'all' | 'pinLast' | 'none', pinned }
export function detectShuffle(texts) {
  const list = texts.map((t) => String(t ?? ''));
  if (list.some((t) => LETTER_PATTERNS.some((re) => re.test(t)))) return { mode: 'none', pinned: 0 };
  const hits = list.map((t) => PIN_PATTERNS.some((re) => re.test(t)));
  const count = hits.filter(Boolean).length;
  if (count === 0) return { mode: 'all', pinned: 0 };
  // 고정할 보기가 원본에서도 맨 끝에 모여 있고, 섞을 보기가 둘 이상 남을 때만 '끝 고정'이 안전하다.
  const tailOk = hits.slice(list.length - count).every(Boolean);
  if (tailOk && list.length - count >= 2) return { mode: 'pinLast', pinned: count };
  return { mode: 'none', pinned: 0 };
}

const STRICT = { all: 0, pinLast: 1, none: 2 };

function readDataMode(v) {
  if (v === false) return 'none';
  const s = String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (s === 'none' || s === 'fixed' || s === 'no') return 'none';
  if (s === 'pinlast' || s === 'pin') return 'pinLast';
  return 'all';
}

// 데이터의 shuffle 값과 정규식 판정 가운데 더 엄격한 쪽을 쓴다(BUILD_BRIEF 4절).
export function resolveShuffle(dataValue, texts) {
  const fromData = readDataMode(dataValue);
  const found = detectShuffle(texts);
  const mode = STRICT[fromData] >= STRICT[found.mode] ? fromData : found.mode;
  if (mode === 'none') return { mode: 'none', pinned: 0 };
  if (mode === 'pinLast') {
    const pinned = found.mode === 'pinLast' ? found.pinned : 1;
    // 섞을 보기가 둘은 남아야 뜻이 있다.
    return texts.length - pinned >= 2 ? { mode, pinned } : { mode: 'none', pinned: 0 };
  }
  return { mode: 'all', pinned: 0 };
}

export function shuffleArray(arr, random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 저장용 순서 문자열. 보기 글자가 한 글자면 붙여 쓰고('CADB'), 아니면 쉼표로 잇는다.
export function encodeOrder(ids) {
  return ids.every((id) => id.length === 1) ? ids.join('') : ids.join(',');
}

export function decodeOrder(text) {
  const s = String(text ?? '');
  if (!s) return [];
  return s.includes(',') ? s.split(',') : s.split('');
}

// 보기 순서를 새로 만든다. avoid(직전에 낸 순서)와 같으면 몇 번 다시 뽑는다.
export function makeOrder(question, random, avoid) {
  const ids = question.options.map((o) => o.id);
  const { mode, pinned } = question.shuffle;
  if (mode === 'none') return ids;
  const cut = ids.length - pinned;
  const free = ids.slice(0, cut);
  const tail = ids.slice(cut);
  let out = ids;
  for (let i = 0; i < 4; i++) {
    out = shuffleArray(free, random).concat(tail);
    if (!avoid || encodeOrder(out) !== avoid) break;
  }
  return out;
}
