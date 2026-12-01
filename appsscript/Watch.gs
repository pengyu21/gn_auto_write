/**
 * 강언 로테이션 멈춤 감시 — 시트에 붙은 Apps Script 에 '새 파일'로 추가합니다
 * (기존 Code.gs 는 건드리지 않음).
 *
 * 대시보드는 5분마다 '강언게시글로테이션' 탭 M1 에 'yyyy-MM-dd HH:mm' 을 적습니다.
 * 이 스크립트가 5분마다 그 시각을 보고, 15분 넘게 그대로면 메일 + 텔레그램을 보냅니다.
 * 또 프로그램이 '업로드이력' 탭에 적어 둔 업로드 완료·실패를 메일로 보냅니다 (텔레그램은 프로그램이 직접).
 * 구글 서버에서 돌아서 PC 가 꺼져도, 인터넷이 끊겨도 알림이 옵니다.
 * 멈춘 동안은 1시간마다 다시 알리고, 다시 돌기 시작하면 '복구' 알림을 한 번 보냅니다.
 *
 * 설정 (토큰은 코드에 쓰지 않습니다 — 이 파일은 공개 저장소에 있음):
 *   프로젝트 설정(톱니바퀴) → 스크립트 속성 에 세 개 추가
 *     WATCH_TELEGRAM_TOKEN   텔레그램 봇 토큰
 *     WATCH_TELEGRAM_CHAT    알림 받을 대화방 번호
 *     WATCH_EMAIL            알림 받을 메일 주소
 *   그다음 편집기에서 installWatch 를 한 번 실행 → 권한 승인 → 시험 알림이 오면 끝.
 */

const WATCH_SHEET = '강언게시글로테이션';
const WATCH_CELL = 'M1';
const WATCH_STALE_MIN = 15;     // 이 시간 넘게 신호가 없으면 멈춘 것으로 봄
const WATCH_REPEAT_MIN = 60;    // 멈춘 동안 다시 알리는 간격
const WATCH_EVERY_MIN = 5;      // 확인 간격 (트리거) — 바꾸면 installWatch 를 다시 실행
const WATCH_MAIL_TAB = '업로드이력';  // 강남언니·바비톡 업로드 완료·실패를 프로그램이 적어 두면 여기서 메일로 보냄 (unni/notify.py MAIL_TAB 과 같은 이름)
const WATCH_MAIL_KEEP = 500;    // 업로드 이력 탭에 남길 줄 수
const WATCH_TAG = '[폰보드2]';   // 텔레그램 메시지 머리 — 단톡방에 다른 PC 알림도 같이 옴 (unni/notify.py TELEGRAM_TAG 와 같게)

/** 트리거가 부릅니다: 보낼 메일 처리 + 멈춤 확인. */
function watchHeartbeat() {
  try { watchMailQueue_(); } catch (e) { console.error('알림 메일 처리 실패: ' + e); }
  try { watchMarkQueue_(); } catch (e) { console.error('막힌 계정 표시 실패: ' + e); }
  const props = PropertiesService.getScriptProperties();
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(WATCH_SHEET);
  const raw = sh ? String(sh.getRange(WATCH_CELL).getDisplayValue()).trim() : '';
  const tz = Session.getScriptTimeZone();
  let last = null;
  try { last = Utilities.parseDate(raw.slice(0, 16), tz, 'yyyy-MM-dd HH:mm'); } catch (e) { last = null; }
  const now = new Date();
  const ageMin = last ? Math.round((now.getTime() - last.getTime()) / 60000) : null;
  const alertedAt = Number(props.getProperty('WATCH_ALERTED_AT') || 0);

  if (ageMin === null || ageMin > WATCH_STALE_MIN) {
    if (!alertedAt || (now.getTime() - alertedAt) / 60000 >= WATCH_REPEAT_MIN) {
      watchNotify_('⛔ 강언 로테이션이 멈춘 것 같아요',
        '마지막 신호: ' + (raw || '없음') + (ageMin === null ? '' : ' (' + ageMin + '분 전)') + '\n' +
        'PC 전원·인터넷, 대시보드 창이 켜져 있는지 확인해 주세요.\n' +
        '멈춘 동안 ' + WATCH_REPEAT_MIN + '분마다 다시 알립니다.');
      props.setProperty('WATCH_ALERTED_AT', String(now.getTime()));
    }
  } else if (alertedAt) {
    watchNotify_('✅ 강언 로테이션 다시 동작', '마지막 신호: ' + raw);
    props.deleteProperty('WATCH_ALERTED_AT');
  }
}

/** 처음 한 번 실행: 트리거 등록 + 시험 알림 (권한 승인 창이 뜹니다). */
function installWatch() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'watchHeartbeat'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('watchHeartbeat').timeBased().everyMinutes(WATCH_EVERY_MIN).create();
  watchMailTab_();
  watchNotify_('🔔 강언 로테이션 감시 시작',
    WATCH_EVERY_MIN + '분마다 확인하고, ' + WATCH_STALE_MIN + '분 넘게 신호가 없으면 알립니다.\n' +
    '업로드 완료 메일은 \'' + WATCH_MAIL_TAB + '\' 탭을 거쳐 ' + WATCH_EVERY_MIN + '분 안에 옵니다.');
}

/** '업로드이력' 탭 (없으면 만듦). 2026-10-30 열: A 시각 | B 앱 | C 로테이션 | D 제목 | E 내용 | F URL | G 메일 보냄 */
const WATCH_MAIL_HEAD = ['시각', '앱', '로테이션', '제목', '내용', 'URL', '메일 보냄'];
function watchMailTab_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(WATCH_MAIL_TAB);
  if (!sh) {
    sh = ss.insertSheet(WATCH_MAIL_TAB);
    sh.getRange(1, 1, 1, WATCH_MAIL_HEAD.length).setValues([WATCH_MAIL_HEAD]).setFontWeight('bold');
    sh.setColumnWidth(5, 520);
  }
  return sh;
}

/** 아직 안 보낸 줄을 메일로 보내고 '메일 보냄' 칸에 보낸 시각을 적습니다. 여러 건이면 한 통으로.
 *  열은 1행 머리글 이름(제목·내용·메일 보냄)으로 찾음 — 열을 옮겨도(2026-10-30 A~D → A~G) 메일이 잘못 나가지 않게. */
function watchMailQueue_() {
  const email = PropertiesService.getScriptProperties().getProperty('WATCH_EMAIL');
  const lock = LockService.getScriptLock();       // 프로그램이 동시에 줄을 붙이는 것과 겹치지 않게
  lock.waitLock(20000);
  try {
    const sh = watchMailTab_();
    const last = sh.getLastRow();
    const width = Math.max(sh.getLastColumn(), 4);
    const head = sh.getRange(1, 1, 1, width).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
    const T = head.indexOf('제목'), B = head.indexOf('내용'), S = head.indexOf('메일 보냄');
    if (T < 0 || B < 0 || S < 0) { console.error('업로드이력 머리글을 못 찾음: ' + head.join(',')); return; }
    watchRecolor_(sh, last, width, T);
    watchDateCols_(sh, last, head);
    if (last < 2 || !email) return;
    const vals = sh.getRange(2, 1, last - 1, width).getDisplayValues();
    const todo = [], quiet = [];
    // 업로드 완료(✅)는 메일로 보내지 않음 — 실패·문제만 (2026-11-13 요청). 이력에는 남기고 '메일 보냄' 에 '-'
    vals.forEach(function (r, i) {
      if (!r[T] || r[S]) return;
      (String(r[T]).indexOf('✅') === 0 ? quiet : todo).push(i);
    });
    quiet.forEach(function (i) { sh.getRange(i + 2, S + 1).setValue('-'); });
    if (todo.length) {
      // 실패·오류(⚠️)가 섞여 있으면 제목 앞에 먼저 보이게 — 여러 건이 한 통으로 묶여도 놓치지 않게
      const bad = todo.filter(function (i) { return vals[i][T].indexOf('⚠️') === 0; });
      const subject = todo.length === 1 ? vals[todo[0]][T]
        : (bad.length ? '⚠️ 실패 ' + bad.length + '건 포함 — ' : '') + '강언 알림 ' + todo.length + '건 — ' + vals[todo[todo.length - 1]][T];
      const body = todo.map(function (i) { return vals[i][T] + '\n' + vals[i][B]; }).join('\n\n────────\n\n');
      MailApp.sendEmail(email, subject, body);
      const at = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
      todo.forEach(function (i) { sh.getRange(i + 2, S + 1).setValue(at); });
      bad.forEach(function (i) { sh.getRange(i + 2, 1, 1, width).setBackground('#FBE5E2'); });   // 이력 탭에서 실패 줄을 빨갛게
    }
    if (last - 1 > WATCH_MAIL_KEEP + 100) sh.deleteRows(2, last - 1 - WATCH_MAIL_KEEP);
  } finally {
    lock.releaseLock();
  }
}

/** '시각'·'메일 보냄' 열을 날짜 값 + 날짜 서식으로 (2026-10-30 요청). PC 는 글자로 적으므로
 *  ('='·'+' 로 시작하는 내용이 수식이 되지 않게) 여기서 'yyyy-MM-dd HH:mm(:ss)' 글자만 날짜로 바꿈. */
const WATCH_DATE_COLS = {'시각': 'yyyy-mm-dd hh:mm:ss', '메일 보냄': 'yyyy-mm-dd hh:mm'};
function watchDateCols_(sh, last, head) {
  if (last < 2) return;
  const tz = Session.getScriptTimeZone();
  Object.keys(WATCH_DATE_COLS).forEach(function (name) {
    const c = head.indexOf(name);
    if (c < 0) return;
    const rng = sh.getRange(2, c + 1, last - 1, 1);
    const vals = rng.getValues();
    let changed = false;
    vals.forEach(function (r) {
      const s = typeof r[0] === 'string' ? r[0].trim() : '';
      const m = s.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})(:\d{2})?$/);
      if (m) { r[0] = Utilities.parseDate(m[1] + (m[2] || ':00'), tz, 'yyyy-MM-dd HH:mm:ss'); changed = true; }
    });
    if (changed) rng.setValues(vals);
    sh.getRange(2, c + 1, sh.getMaxRows() - 1, 1).setNumberFormat(WATCH_DATE_COLS[name]);
  });
}

/** 줄 배경을 제목에 맞춤: '⚠️' 로 시작하면 빨강, 아니면 없음. 매번 확인 — 열을 옮기거나
 *  실패 줄을 나중에 성공으로 고쳐도(2026-11-03 74·75번 다시 올림) 배경이 따라옴. 바뀐 칸이 있을 때만 씀. */
function watchRecolor_(sh, last, width, T) {
  if (last < 2) return;
  const rng = sh.getRange(2, 1, last - 1, width);
  const now = rng.getBackgrounds();
  const titles = sh.getRange(2, T + 1, last - 1, 1).getDisplayValues();
  let diff = false;
  const want = titles.map(function (r, i) {
    const c = String(r[0]).indexOf('⚠️') === 0 ? '#fbe5e2' : '#ffffff';
    const row = now[i].map(function () { return c; });
    if (now[i].some(function (x) { return String(x).toLowerCase() !== c; })) diff = true;
    return row;
  });
  if (diff) rng.setBackgrounds(want);
}

function uninstallWatch() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'watchHeartbeat'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  PropertiesService.getScriptProperties().deleteProperty('WATCH_ALERTED_AT');
}

function watchNotify_(title, body) {
  const props = PropertiesService.getScriptProperties();
  const email = props.getProperty('WATCH_EMAIL');
  const token = props.getProperty('WATCH_TELEGRAM_TOKEN');
  const chat = props.getProperty('WATCH_TELEGRAM_CHAT');
  if (email) {
    try { MailApp.sendEmail(email, title, body); } catch (e) { console.error('메일 실패: ' + e); }
  }
  if (token && chat) {
    try {
      UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        payload: JSON.stringify({ chat_id: chat, text: WATCH_TAG + ' ' + title + '\n' + body }),   // 단톡방에서 어느 PC 인지
      });
    } catch (e) { console.error('텔레그램 실패: ' + e); }
  }
}


/* ---- 강언아이디 시트에 막힌 계정 표시 (2026-12-01 요청) --------------------------------------------
 * 프로그램(unni/login.py sheet_mark)이 '계정막힘표시' 탭에 [시각, 폰보드, 아이디, 사유, 동작, 처리, 칸] 을 적어 두면
 *   막힘 → 강언아이디의 그 아이디·비번 두 칸을 빨간 배경 + 메모(사유)
 *   해제 → (시트 비밀번호를 고쳐 프로그램이 풀었을 때) 원래 색으로 되돌리고 메모 지움
 * 또 표시해 둔 칸의 아이디가 다른 계정으로 바뀌면(이용 제한 계정을 교체) 저절로 원래대로 되돌림.
 * 칸 서식은 Code.gs 로 못 바꿔서(건드리지 않음) 여기서 함.
 */
const WATCH_MARK_TAB = '계정막힘표시';        // unni/login.py MARK_TAB 과 같은 이름
const WATCH_MARK_HEAD = ['시각', '폰보드', '아이디', '사유', '동작', '처리', '칸'];
const WATCH_ACCOUNT_TAB = '강언아이디';
const WATCH_MARK_RED = '#ff0000';
const WATCH_MARK_KEEP = 300;

function watchMarkTab_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(WATCH_MARK_TAB);
  if (!sh) {
    sh = ss.insertSheet(WATCH_MARK_TAB);
    sh.getRange(1, 1, 1, WATCH_MARK_HEAD.length).setValues([WATCH_MARK_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 그 폰 줄에서 아이디가 정확히 같은 칸 (없으면 시트 전체에서). [행, 열] (1부터) 또는 null */
function watchFindAccount_(data, phone, id) {
  const want = String(id).trim();
  const rows = [];
  for (let r = 0; r < data.length; r++) {
    if (phone && String(data[r][0]).trim() === String(phone).trim()) rows.unshift(r); else rows.push(r);
  }
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k];
    for (let c = 2; c < data[r].length - 1; c++) {
      if (String(data[r][c]).trim() === want) return [r + 1, c + 1];
    }
  }
  return null;
}

/** 빨갛게 칠하기 전 색 — 같은 열에서 가장 가까운 빨갛지 않은 칸의 색 */
function watchRestoreColor_(acc, row, col) {
  const last = acc.getLastRow();
  for (let d = 1; d < last; d++) {
    for (const r of [row - d, row + d]) {
      if (r < 2 || r > last) continue;
      const bg = acc.getRange(r, col, 1, 2).getBackgrounds()[0];
      if (bg[0].toLowerCase() !== WATCH_MARK_RED && bg[1].toLowerCase() !== WATCH_MARK_RED) return bg;
    }
  }
  return ['#ffffff', '#ffffff'];
}

function watchUnmark_(acc, row, col) {
  const range = acc.getRange(row, col, 1, 2);
  range.setBackgrounds([watchRestoreColor_(acc, row, col)]);
  range.clearNote();
}

function watchMarkQueue_() {
  const sh = watchMarkTab_();
  const acc = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(WATCH_ACCOUNT_TAB);
  if (!acc) return;
  const last = sh.getLastRow();
  if (last < 2) return;
  const rows = sh.getRange(2, 1, last - 1, WATCH_MARK_HEAD.length).getDisplayValues();
  const data = acc.getDataRange().getDisplayValues();
  const now = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MM/dd HH:mm');

  rows.forEach(function (r, i) {
    const at = r[0], phone = r[1], id = r[2], why = r[3], action = r[4], done = r[5], cell = r[6];
    const out = sh.getRange(i + 2, 6, 1, 2);
    if (!done) {
      const pos = watchFindAccount_(data, phone, id);
      if (!pos) { out.setValues([['못 찾음 ' + now, '']]); return; }
      const range = acc.getRange(pos[0], pos[1], 1, 2);
      if (action === '해제') {
        watchUnmark_(acc, pos[0], pos[1]);
        out.setValues([['해제함 ' + now, range.getA1Notation()]]);
        rows.forEach(function (p, j) {                 // 같은 계정의 앞선 '막힘' 표시는 끝난 것으로
          if (j < i && p[2] === id && p[4] === '막힘' && p[5].indexOf('표시함') === 0) {
            sh.getRange(j + 2, 6).setValue('해제됨 ' + now);
            p[5] = '해제됨';
          }
        });
      } else {
        const fix = why.indexOf('이용 제한') >= 0
          ? '강남언니가 막은 계정 — 다른 계정으로 바꿔 주세요 (바꾸면 색·메모 자동으로 원래대로)'
          : '비밀번호를 확인·변경해 주세요 (바꾸면 다음 로그인 때 자동으로 풀림)';
        range.setBackground(WATCH_MARK_RED);
        range.setNote('계정 막힘: ' + why + '\n' + at + ' · 폰보드 ' + phone + '번\n' + fix);
        out.setValues([['표시함 ' + now, range.getA1Notation()]]);
      }
      return;
    }
    // 표시해 둔 칸의 아이디가 다른 계정으로 바뀌었으면 원래대로
    if (action === '막힘' && done.indexOf('표시함') === 0 && cell) {
      const range = acc.getRange(cell);
      if (String(range.getCell(1, 1).getDisplayValue()).trim() !== String(id).trim()) {
        watchUnmark_(acc, range.getRow(), range.getColumn());
        out.setValues([['계정 바뀜 → 원래대로 ' + now, cell]]);
      }
    }
  });

  if (last - 1 > WATCH_MARK_KEEP) sh.deleteRows(2, last - 1 - WATCH_MARK_KEEP);
}

