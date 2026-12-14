// 기록 내보내기 · 가져오기. 환경마다 되는 길이 달라서 '복사'를 항상 같이 둔다.
import { $, html, fmtStamp } from './dom.js';
import { ctx, nav, LS, applyPrefs } from './ctx.js';
import { openSheet, confirmSheet, toast } from './sheet.js';
import { syncEnabled, disableSync } from './devsync.js';

async function exportText() {
  const e = ctx.engine;
  // 압축한 글(붙여 넣기 편한 길이)을 먼저 쓰고, 안 되는 환경이면 그냥 JSON으로 낸다.
  if (typeof e.exportStateCompact === 'function') {
    try {
      return await e.exportStateCompact();
    } catch {
      // 아래의 JSON으로 간다.
    }
  }
  return e.exportState();
}

// 가져오지 못한 까닭. 엔진이 주는 글 대신 error로 골라 화면의 말투에 맞춘다.
const IMPORT_TEXT = {
  empty: '붙여 넣은 내용이 비어 있어요.',
  'not-json': '기록 글이 중간에 잘렸거나 바뀌었어요. 전체를 다시 복사해 붙여 넣어 주세요.',
  'not-ccsa': '이 앱에서 내보낸 기록이 아니에요.',
  'bad-version': '더 새 버전의 앱에서 내보낸 기록이에요. 앱을 먼저 새 버전으로 바꿔 주세요.',
  'bad-shape': '기록의 모양이 맞지 않아 가져올 수 없어요.',
};

const importer = (text, opts) =>
  typeof ctx.engine.importStateAsync === 'function'
    ? ctx.engine.importStateAsync(text, opts)
    : Promise.resolve(ctx.engine.importState(text, opts));

async function copyText(text, area) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      area.focus();
      area.select();
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

// 글 한 덩어리를 들고 나가는 시트: 파일로 보내기(되는 환경에서만) · 복사 · 닫기. done은 실제로 보냈거나 복사했을 때 부른다.
function shareSheet({ title, intro, label, text, name, shareTitle, sent, done }) {
  let file = null;
  try {
    file = new File([text], name, { type: 'text/plain' });
  } catch {
    file = null;
  }
  const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
  const actions = [];
  if (canShare) {
    actions.push({
      id: 'share', label: '파일로 보내기', kind: 'primary',
      run: async (close) => {
        try {
          await navigator.share({ files: [file], title: shareTitle });
          done();
          close('share');
          toast(sent);
        } catch (err) {
          if (!err || err.name !== 'AbortError') toast('보내지 못했어요. 복사를 써 주세요.');
        }
      },
    });
  }
  actions.push({
    id: 'copy', label: '복사', kind: canShare ? undefined : 'primary',
    run: async (close) => {
      if (await copyText(text, $('#bk-text'))) {
        done();
        close('copy');
        toast('복사했어요. 메모나 나에게 보내기에 붙여 두세요.');
      } else toast('복사하지 못했어요. 글 상자를 길게 눌러 전체 선택한 뒤 복사해 주세요.');
    },
  });
  actions.push({ id: 'close', label: '닫기' });
  return openSheet({
    title,
    text: intro,
    body: html`<label class="sr" for="bk-text">${label}</label><textarea class="field" id="bk-text" readonly rows="4">${text}</textarea>
      <p style="font-size:14px">크기 ${Math.max(1, Math.round(text.length / 1024))}KB</p>`,
    actions,
  });
}

const stamp = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};

export async function exportBackup() {
  const text = await exportText();
  return shareSheet({
    title: '백업 내보내기',
    intro: '지금까지의 기록을 글 한 덩어리로 만들었어요. 파일로 보내 두거나 복사해서 메모에 붙여 두세요. 다른 기기나 새로 깐 앱에서 가져오기로 되살릴 수 있어요.',
    label: '백업 글',
    text,
    name: `ccsa-backup-${stamp()}.txt`,
    shareTitle: 'CCSA 암기 백업',
    sent: '백업 파일을 보냈어요.',
    done: () => {
      LS.set('ccsa.backupAt', Date.now());
      nav.refresh();
    },
  });
}

// 읽지 못한 기록: 저장된 기록이 깨졌거나 더 새 버전의 것이면 엔진이 새로 시작하면서 원래 글을 이 자리에 그대로 남긴다.
// 앱이 되살리지는 못해도 사라지기 전에 들고 나갈 길은 있어야 한다.
const UNREAD_KEY = 'ccsa.state.corrupt';
function unreadText() {
  try {
    return localStorage.getItem(UNREAD_KEY) || '';
  } catch {
    return '';
  }
}
export const hasUnread = () => unreadText().length > 0;
export const unreadKB = () => Math.max(1, Math.round(unreadText().length / 1024));

export function exportUnread() {
  const text = unreadText();
  if (!text) return Promise.resolve(null);
  return shareSheet({
    title: '읽지 못한 기록 내보내기',
    intro: '앱이 열지 못한 예전 기록을 그대로 꺼냈어요. 파일로 보내 두거나 복사해 두세요. 글이 온전하면 나중에 백업 가져오기로 되살릴 수 있어요.',
    label: '읽지 못한 기록',
    text,
    name: `ccsa-unread-${stamp()}.txt`,
    shareTitle: 'CCSA 암기 읽지 못한 기록',
    sent: '파일을 보냈어요.',
    done: () => {},
  });
}

async function checkAndImport(close) {
  const text = $('#bk-in').value;
  const err = $('#bk-err');
  const dry = await importer(text, { dryRun: true });
  if (!dry.ok) {
    err.textContent = IMPORT_TEXT[dry.error] || '가져올 수 없는 글이에요.';
    return;
  }
  close('checked');
  const s = dry.summary;
  const ok = await confirmSheet({
    title: '이 백업으로 바꿀까요?',
    text: [
      `${s.exportedAt ? `${fmtStamp(s.exportedAt)}에 내보낸 기록이에요. ` : ''}푼 문항 ${s.items}개 · 시도 ${s.attempts}번${s.mocks ? ` · 모의고사 ${s.mocks}회` : ''}.`,
      '지금 이 기기의 기록은 사라지고 백업의 기록으로 바뀌어요(합치지 않아요).',
      ...(syncEnabled() ? ['기기 연동은 꺼져요(저장소의 기록과 다시 합쳐지지 않게).'] : []),
    ],
    ok: '바꾸기', cancel: '취소', danger: true,
  });
  if (!ok) return;
  const res = await importer(text);
  if (!res.ok) {
    toast(IMPORT_TEXT[res.error] || '가져오지 못했어요.');
    return;
  }
  LS.del('ccsa.sesslog');
  applyPrefs();
  nav.refresh();
  // 연동을 켜 둔 채면 다음 맞춤에서 저장소 기록이 다시 합쳐져 '바꾸기'가 무르게 된다. 이 기기의 연동을 끈다.
  if (syncEnabled()) {
    disableSync();
    toast('백업을 가져왔어요. 기기 연동은 껐어요.');
  } else toast('백업을 가져왔어요.');
}

export function importBackup() {
  return openSheet({
    title: '백업 가져오기',
    text: '내보낸 백업 글을 붙여 넣거나 백업 파일을 고르세요.',
    body: html`<label class="sr" for="bk-in">백업 글 붙여 넣기</label>
      <textarea class="field" id="bk-in" rows="4" placeholder="여기에 붙여 넣기" autocapitalize="none" autocorrect="off" spellcheck="false"></textarea>
      <input type="file" id="bk-file" accept=".txt,.json,text/plain,application/json" hidden>
      <p class="boot-err" id="bk-err" role="alert"></p>`,
    actions: [
      { id: 'go', label: '확인하고 가져오기', kind: 'primary', run: checkAndImport },
      // 자판을 올리지 않고 붙여 넣는 길(아이폰은 '붙여넣기' 확인이 한 번 뜬다).
      {
        id: 'paste', label: '클립보드에서 붙여 넣기',
        run: async () => {
          try {
            $('#bk-in').value = await navigator.clipboard.readText();
            $('#bk-err').textContent = '';
          } catch {
            $('#bk-err').textContent = '붙여 넣지 못했어요. 글 상자를 길게 눌러 붙여 넣어 주세요.';
          }
        },
      },
      { id: 'file', label: '파일 고르기', run: () => $('#bk-file').click() },
      { id: 'cancel', label: '취소' },
    ],
    onMount: (sheet) => {
      $('#bk-file', sheet).addEventListener('change', async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        try {
          $('#bk-in', sheet).value = await f.text();
          $('#bk-err', sheet).textContent = '';
        } catch {
          $('#bk-err', sheet).textContent = '파일을 읽지 못했어요.';
        }
      });
    },
  });
}
