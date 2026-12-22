// DOM 도우미 · 아이콘 · 날짜와 시간 글

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const root = document.documentElement;

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

// html`…` 안에 넣는 값은 기본으로 이스케이프한다. 믿는 HTML만 raw()로 감싼다.
class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}
export const raw = (s) => new Raw(String(s ?? ''));
const part = (v) =>
  v == null || v === false || v === true ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : esc(v);
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Raw(out);
}

// 24×24 선 아이콘(굵기 2, 둥근 끝). SF Symbols는 웹에 쓸 수 없어 직접 그린다.
const PATHS = {
  check: '<path d="M5 12.8l4.4 4.4L19 7.6"/>',
  x: '<path d="M7 7l10 10M17 7L7 17"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  star: '<path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  home: '<path d="M3.5 10.8 12 3.5l8.5 7.3V19a1.5 1.5 0 0 1-1.5 1.5h-4V15h-6v5.5H5A1.5 1.5 0 0 1 3.5 19z"/>',
  weak: '<circle cx="12" cy="12" r="8.5"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
  stats: '<path d="M5 20v-8M12 20V4.5M19 20v-5.5"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  prefs: '<path d="M4 7.5h9M18.5 7.5H20M4 16.5h1.5M11 16.5h9"/><circle cx="15.8" cy="7.5" r="2.6"/><circle cx="8.2" cy="16.5" r="2.6"/>',
  share: '<path d="M12 14.5V3.5M8.2 7 12 3.3 15.8 7"/><path d="M8 10.5H6.5A1.5 1.5 0 0 0 5 12v7a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7a1.5 1.5 0 0 0-1.5-1.5H16"/>',
  plus: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M12 8.5v7M8.5 12h7"/>',
  warn: '<path d="M12 4.2l8.6 15.3H3.4z"/><path d="M12 10.2v4.3M12 17.3v.1"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.1"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  clock: '<circle cx="12" cy="12.5" r="8.5"/><path d="M12 8v4.8l3 1.9"/>',
  flag: '<path d="M6.5 20.5v-16M6.5 5h10.8l-2.3 3.9 2.3 3.9H6.5"/>',
};
export const icon = (name, cls = '') =>
  raw(`<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] || ''}</svg>`);

// ── 날짜 · 시간 글 ──
const WD = '일월화수목금토';
const ymd = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
  return m ? { y: +m[1], m: +m[2], d: +m[3], wd: WD[new Date(+m[1], +m[2] - 1, +m[3]).getDay()] } : null;
};
export const fmtMD = (s) => {
  const p = ymd(s);
  return p ? `${p.m}월 ${p.d}일` : '';
};
export const fmtMDW = (s) => {
  const p = ymd(s);
  return p ? `${p.m}월 ${p.d}일 ${p.wd}요일` : '';
};
export const dayParts = ymd;
// '2026-12-22T13:30' → '12월 22일 화요일 13:30'
export const fmtExam = (s) => {
  const t = /T(\d{2}:\d{2})/.exec(String(s ?? ''));
  return fmtMDW(s) + (t ? ` ${t[1]}` : '');
};
export const inDays = (n) => (n <= 0 ? '오늘' : n === 1 ? '내일' : `${n}일 뒤`);
export const fmtStamp = (ts) => {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fmtSec = (ms) => {
  if (!Number.isFinite(ms)) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초`;
};
export const fmtClock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const p = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
};
export const pct = (rate) => (rate == null ? '' : `${Math.round(rate * 100)}%`);
