/**
 * 수련회 매점 주문 시스템 — 구글 앱스 스크립트 서버
 *
 * 파일 구성 (앱스 스크립트 편집기에 두 파일을 만드세요)
 *   Code.gs : 이 파일. 시트 읽기/쓰기, 요청 받기, 잠금·캐시
 *   Core.gs : 업무 규칙 (assets/core.js 와 같은 내용)
 *
 * 처음 한 번: 편집기 위쪽 함수 목록에서 setup 을 골라 실행 → 시트 탭과 예시 메뉴가 만들어집니다.
 * 배포: 배포 → 새 배포 → 유형 '웹 앱' → 실행 사용자 '나' / 액세스 권한 '모든 사용자'
 */

var TZ = 'Asia/Seoul';

/** 시트 탭 구성: [저장 키, 시트에 보이는 제목] */
var SCHEMA = {
  menu:     { sheet: '메뉴·재고', cols: [['code','코드'],['cat','분류'],['name','품목명'],['optName','옵션명'],['optValue','옵션'],['price','가격'],['stock','재고'],['onSale','판매'],['desc','설명'],['sort','순서'],['paused','임시품절']] },
  orders:   { sheet: '주문', cols: [['id','주문ID'],['no','주문번호'],['day','영업일'],['at','접수시각'],['name','이름'],['memo','요청사항'],['total','합계'],['status','상태'],['prepAt','준비시작'],['readyAt','준비완료'],['doneAt','처리완료'],['paid','결제확인'],['kind','구분']] },
  lines:    { sheet: '주문상세', cols: [['orderId','주문ID'],['no','주문번호'],['day','영업일'],['code','코드'],['cat','분류'],['name','품목명'],['opt','옵션'],['price','단가'],['qty','수량'],['amount','금액'],['canceled','취소']] },
  stockLog: { sheet: '재고기록', cols: [['at','시각'],['code','코드'],['name','품목'],['delta','변동'],['after','변동 후 재고'],['reason','사유'],['no','주문번호']] },
  closings: { sheet: '일일마감', cols: [['day','영업일'],['closedAt','마감시각'],['orders','주문수'],['canceled','취소수'],['qty','판매수량'],['sales','매출'],['drink','음료매출'],['snack','간식매출'],['goods','굿즈매출'],['note','비고']] },
  settings: { sheet: '설정', cols: [['key','키'],['value','값'],['help','설명']] },
  images:   { sheet: '이미지', cols: [['key','품목'],['data','이미지'],['at','저장시각']] }
};
var SETTING_HELP = {
  shopName: '손님 화면 맨 위에 보이는 이름',
  open: '영업중 / 마감 (마감이면 주문을 받지 않음)',
  numbering: '매일 초기화 / 계속 이어서',
  staffPin: '매대·안내판 화면 PIN (숫자 4~8자리)',
  adminPin: '관리자 화면 PIN (숫자 4~8자리)',
  lastNo: '마지막으로 매긴 주문번호 숫자 (직접 고치지 마세요)',
  lastNoDate: '마지막 번호를 매긴 날짜 (직접 고치지 마세요)'
};
/** 날짜만 담는 칸 / 날짜+시각을 담는 칸 — 시트가 날짜로 바꿔 버려도 글자로 되돌려 읽음 */
var DAY_KEYS = { day: 1, lastNoDate: 1 };
/** 이 칸이 비어 있는 행은 빈 행으로 보고 건너뜀 (체크박스만 있는 행 등) */
var REQUIRED = { menu: 'name', orders: 'id', lines: 'orderId', stockLog: 'at', closings: 'day', settings: 'key', images: 'key' };
var TIME_KEYS = { at: 1, prepAt: 1, readyAt: 1, doneAt: 1, closedAt: 1 };

/* =========================== 요청 받기 =========================== */

function doGet(e) {
  // 브라우저 주소창으로 열어 보면 서버가 살아 있는지 확인 가능
  var action = e && e.parameter && e.parameter.action;
  if (action) return respond_(run_(action, e.parameter));
  return respond_({ ok: true, data: { message: '수련회 매점 서버가 작동 중입니다.', time: env_().stamp(new Date()) } });
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return respond_({ ok: false, error: '요청 형식이 올바르지 않아요.', code: 'BAD_JSON' }); }
  return respond_(run_(body.action, body));
}

function respond_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function run_(action, payload) {
  action = String(action || '');
  try {
    // 손님 폰이 자주 묻는 것은 캐시에서 바로 답함 (시트를 열지 않아 빠르고 동시 처리 한도에 여유)
    var cached = fromCache_(action, payload);
    if (cached) return { ok: true, data: cached, cached: true };

    var store = new SheetStore_(), data;
    if (POS_WRITES[action]) {
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(20000)) return { ok: false, error: '주문이 몰리고 있어요. 잠시 후 다시 눌러 주세요.', code: 'BUSY' };
      try {
        data = posHandle(action, payload, store, env_());
        SpreadsheetApp.flush();
        refreshCache_(store, action, data);
      } finally { lock.releaseLock(); }
    } else {
      data = posHandle(action, payload, store, env_());
      if (action === 'menu') CacheService.getScriptCache().put('menu', JSON.stringify(data), 20);
      if (action === 'board') CacheService.getScriptCache().put('board', JSON.stringify(data), 30);
    }
    return { ok: true, data: data };
  } catch (err) {
    if (err && err.posCode) return { ok: false, error: err.message, code: err.posCode };
    console.error(err && err.stack || err);
    return { ok: false, error: '서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.', code: 'SERVER', detail: String(err && err.message || err) };
  }
}

/* =========================== 캐시 =========================== */

function fromCache_(action, payload) {
  var c = CacheService.getScriptCache(), v = null;
  if (action === 'menu') v = c.get('menu');
  else if (action === 'board') v = c.get('board');
  else if (action === 'status' && payload && payload.id) v = c.get('st:' + payload.id);
  return v ? JSON.parse(v) : null;
}

/** 쓰기 작업 직후 안내판·메뉴·주문 상태 캐시를 새 값으로 갈아 끼움 */
function refreshCache_(store, action, data) {
  var c = CacheService.getScriptCache();
  try {
    c.put('board', JSON.stringify(posBoard(store)), 30);
    if (action === 'order' || action === 'saveMenu' || action === 'saveSettings' || action === 'setPaused' || action === 'saveImage' || (action === 'setStatus' && data.status === 'cancel')) {
      c.remove('menu');
    }
    if (data && data.id && data.no && data.status) {
      c.put('st:' + data.id, JSON.stringify({ id: data.id, no: data.no, status: data.status }), 21600);
    }
  } catch (err) { console.warn('캐시 갱신 실패', err); }
}

/* =========================== 환경 =========================== */

function env_() {
  return {
    now: function () { return new Date(); },
    day: function (d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); },
    stamp: function (d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd HH:mm:ss'); },
    uuid: function () { return Utilities.getUuid(); }
  };
}

/* =========================== 시트 저장소 =========================== */

function SheetStore_() {
  this.ss = SpreadsheetApp.getActiveSpreadsheet();
  this.cache = {};
}

SheetStore_.prototype.sheet_ = function (key) {
  var sh = this.ss.getSheetByName(SCHEMA[key].sheet);
  if (!sh) throw new Error('시트 탭 "' + SCHEMA[key].sheet + '"이 없어요. setup 함수를 먼저 실행해 주세요.');
  return sh;
};

/** 시트 → 객체 배열. 제목 행의 글자로 열을 찾으므로 열 순서를 바꿔도 동작 */
SheetStore_.prototype.read_ = function (key) {
  if (this.cache[key]) return this.cache[key];
  var sh = this.sheet_(key), values = sh.getDataRange().getValues();
  var head = values[0] || [], cols = SCHEMA[key].cols, idx = {};
  // 코드를 새 버전으로 바꿨는데 시트에 새 열(예: 임시품절)이 없으면 맨 오른쪽에 제목을 붙여 자동으로 만듦
  var missing = cols.filter(function (c) { return head.indexOf(c[1]) < 0; });
  if (missing.length && head.length) {
    var start = head.length + 1;
    sh.getRange(1, start, 1, missing.length).setValues([missing.map(function (c) { return c[1]; })]).setFontWeight('bold').setBackground('#111111').setFontColor('#ffffff');
    if (key === 'menu' && missing.some(function (c) { return c[0] === 'paused'; })) {
      var pc = start + missing.map(function (c) { return c[0]; }).indexOf('paused');
      var n = Math.max(values.length - 1, 1);
      sh.getRange(2, pc, n, 1).setNumberFormat('0').setValues(values.slice(1).length ? values.slice(1).map(function () { return [false]; }) : [[false]]);
      sh.getRange(2, pc, n, 1).insertCheckboxes();
    }
    values = sh.getDataRange().getValues(); head = values[0];
  }
  cols.forEach(function (c) { idx[c[0]] = head.indexOf(c[1]); });
  var rows = [], need = REQUIRED[key];
  for (var r = 1; r < values.length; r++) {
    var row = values[r], obj = { _row: r + 1 };
    cols.forEach(function (c) {
      var i = idx[c[0]], v = i >= 0 ? row[i] : '';
      if (v instanceof Date) v = DAY_KEYS[c[0]] ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm:ss');
      obj[c[0]] = v;
    });
    if (String(obj[need] === undefined || obj[need] === null ? '' : obj[need]).trim() !== '') rows.push(obj);
  }
  // 마지막으로 내용이 있는 행 (새 행을 이어 붙일 위치) — 체크박스만 있는 빈 행은 무시
  var last = 1;
  rows.forEach(function (o) { if (o._row > last) last = o._row; });
  this.cache[key] = { rows: rows, idx: idx, last: last };
  return this.cache[key];
};

SheetStore_.prototype.rowValues_ = function (key, obj) {
  var t = this.read_(key), width = this.sheet_(key).getLastColumn(), arr = [];
  for (var i = 0; i < width; i++) arr.push('');
  SCHEMA[key].cols.forEach(function (c) { var i = t.idx[c[0]]; if (i >= 0) arr[i] = obj[c[0]] === undefined || obj[c[0]] === null ? '' : obj[c[0]]; });
  return arr;
};

/** 새 행 이어 붙이기. 읽어 둔 내용(cache)도 함께 갱신해 같은 요청 안에서 다시 읽지 않음 */
SheetStore_.prototype.append_ = function (key, objs) {
  if (!objs.length) return;
  var self = this, sh = this.sheet_(key), t = this.read_(key);
  var values = objs.map(function (o) { return self.rowValues_(key, o); });
  var start = t.last + 1;
  sh.getRange(start, 1, values.length, values[0].length).setValues(values);
  objs.forEach(function (o, i) {
    var copy = { _row: start + i };
    SCHEMA[key].cols.forEach(function (c) { copy[c[0]] = o[c[0]] === undefined ? '' : o[c[0]]; });
    t.rows.push(copy);
  });
  t.last = start + values.length - 1;
};

SheetStore_.prototype.setCells_ = function (key, rowNo, patch) {
  var t = this.read_(key), sh = this.sheet_(key), obj = null;
  t.rows.forEach(function (o) { if (o._row === rowNo) obj = o; });
  Object.keys(patch).forEach(function (k) {
    var i = t.idx[k];
    if (i >= 0) sh.getRange(rowNo, i + 1).setValue(patch[k]);
    if (obj) obj[k] = patch[k];
  });
};

SheetStore_.prototype.getSettings = function () {
  var s = {};
  for (var k in POS_DEFAULT_SETTINGS) s[k] = POS_DEFAULT_SETTINGS[k];
  this.read_('settings').rows.forEach(function (r) { if (r.key) s[String(r.key)] = r.value; });
  return s;
};
SheetStore_.prototype.setSettings = function (patch) {
  var self = this, rows = this.read_('settings').rows, add = [];
  Object.keys(patch).forEach(function (k) {
    var hit = null;
    rows.forEach(function (r) { if (String(r.key) === k) hit = r; });
    if (hit) self.setCells_('settings', hit._row, { value: patch[k] });
    else add.push({ key: k, value: patch[k], help: SETTING_HELP[k] || '' });
  });
  if (add.length) this.append_('settings', add);
};

SheetStore_.prototype.getMenu = function () { return this.read_('menu').rows; };
SheetStore_.prototype.setMenuField = function (code, patch) {
  var hit = null;
  this.read_('menu').rows.forEach(function (r) { if (String(r.code) === String(code)) hit = r; });
  if (hit) this.setCells_('menu', hit._row, patch);
};
SheetStore_.prototype.replaceMenu = function (rows) {
  var sh = this.sheet_('menu'), last = sh.getLastRow(), t = this.read_('menu');
  var keys = SCHEMA.menu.cols.map(function (c) { return c[0]; });
  if (last > 1) sh.getRange(2, 1, last - 1, sh.getLastColumn()).clearContent();
  t.rows = []; t.last = 1;
  this.append_('menu', rows);
  // 판매·임시품절 칸 체크박스 다시 깔기 (글자 TRUE/FALSE로 남지 않도록 실제 참/거짓 값으로 다시 씀)
  ['onSale', 'paused'].forEach(function (k) {
    var col = t.idx[k] + 1;
    if (col <= 0 || !rows.length) return;
    sh.getRange(2, col, rows.length, 1).setNumberFormat('0').setValues(rows.map(function (r) { return [r[k] === true]; }));
    sh.getRange(2, col, rows.length, 1).insertCheckboxes();
  });
};
/** 재고 증감. 재고 칸이 비어 있으면(관리 안 함) null */
SheetStore_.prototype.adjustStock = function (code, delta) {
  var rows = this.read_('menu').rows, hit = null;
  rows.forEach(function (r) { if (String(r.code) === String(code)) hit = r; });
  if (!hit) return null;
  var cur = posStock(hit.stock);
  if (cur === null) return null;
  var after = cur + delta;
  this.setCells_('menu', hit._row, { stock: after });
  return after;
};

SheetStore_.prototype.appendOrder = function (order, lines) { this.append_('orders', [order]); this.append_('lines', lines); };
SheetStore_.prototype.listOrders = function () { return this.read_('orders').rows; };
SheetStore_.prototype.listLines = function () { return this.read_('lines').rows; };
SheetStore_.prototype.getOrder = function (id) {
  var hit = null;
  this.read_('orders').rows.forEach(function (o) { if (String(o.id) === String(id)) hit = o; });
  return hit;
};
SheetStore_.prototype.updateOrder = function (id, patch) {
  var o = this.getOrder(id);
  if (o) this.setCells_('orders', o._row, patch);
};
SheetStore_.prototype.cancelLines = function (orderId) {
  var self = this;
  this.read_('lines').rows.filter(function (l) { return String(l.orderId) === String(orderId); })
    .forEach(function (l) { self.setCells_('lines', l._row, { canceled: 'Y' }); });
};
SheetStore_.prototype.appendStockLog = function (rows) { this.append_('stockLog', rows); };
SheetStore_.prototype.listClosings = function () {
  return this.read_('closings').rows.map(function (r) { var o = {}; for (var k in r) if (k !== '_row') o[k] = r[k]; return o; });
};
SheetStore_.prototype.upsertClosing = function (row) {
  var hit = null;
  this.read_('closings').rows.forEach(function (r) { if (r.day === row.day) hit = r; });
  if (hit) this.setCells_('closings', hit._row, row);
  else this.append_('closings', [row]);
};
SheetStore_.prototype.sheetUrl = function () { return this.ss.getUrl(); };

/* ---- 제품 사진 ('이미지' 탭: 품목 | 이미지 | 저장시각) ---- */
SheetStore_.prototype.imgSheet_ = function () {
  var sh = this.ss.getSheetByName(SCHEMA.images.sheet);
  if (!sh) { // 예전 버전으로 만든 시트에는 탭이 없으므로 처음 쓸 때 만듦
    sh = this.ss.insertSheet(SCHEMA.images.sheet);
    sh.getRange(1, 1, 1, 3).setValues([['품목', '이미지', '저장시각']]).setFontWeight('bold').setBackground('#111111').setFontColor('#ffffff');
    sh.setFrozenRows(1); sh.getRange('A:C').setNumberFormat('@'); sh.setColumnWidth(2, 220);
  }
  return sh;
};
/** 품목별 저장시각만 읽음 (사진 본문은 읽지 않아 가벼움) */
SheetStore_.prototype.imageIndex = function () {
  if (this.cache.imgIndex) return this.cache.imgIndex;
  var sh = this.imgSheet_(), last = sh.getLastRow(), m = {};
  if (last > 1) {
    var keys = sh.getRange(2, 1, last - 1, 1).getValues(), ats = sh.getRange(2, 3, last - 1, 1).getValues();
    keys.forEach(function (r, i) { var k = String(r[0] || '').trim(); if (k) m[k] = String(ats[i][0] || ''); });
  }
  this.cache.imgIndex = m;
  return m;
};
SheetStore_.prototype.getImages = function (keys) {
  var c = CacheService.getScriptCache(), out = {}, miss = [];
  var want = keys || Object.keys(this.imageIndex());
  var hit = c.getAll(want.map(function (k) { return 'img:' + k; }));
  want.forEach(function (k) { var v = hit['img:' + k]; if (v) out[k] = JSON.parse(v); else miss.push(k); });
  if (miss.length) {
    var sh = this.imgSheet_(), last = sh.getLastRow();
    if (last > 1) {
      var vals = sh.getRange(2, 1, last - 1, 3).getValues(), put = {};
      vals.forEach(function (r) {
        var k = String(r[0] || '').trim();
        if (k && miss.indexOf(k) >= 0 && r[1]) { out[k] = { data: String(r[1]), at: String(r[2] || '') }; put['img:' + k] = JSON.stringify(out[k]); }
      });
      try { c.putAll(put, 21600); } catch (err) {}
    }
  }
  return out;
};
SheetStore_.prototype.saveImage = function (key, data, at) {
  var sh = this.imgSheet_(), last = sh.getLastRow(), row = 0, c = CacheService.getScriptCache();
  if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r, i) { if (String(r[0]).trim() === key) row = i + 2; });
  if (!data) { if (row) sh.deleteRow(row); c.remove('img:' + key); }
  else {
    if (!row) row = last + 1;
    sh.getRange(row, 1, 1, 3).setValues([[key, data, at]]);
    try { c.put('img:' + key, JSON.stringify({ data: data, at: at }), 21600); } catch (err) {}
  }
  delete this.cache.imgIndex;
};

/* =========================== 처음 설치 =========================== */

/**
 * 시트 탭 6개를 만들고 제목 행, 서식, 예시 메뉴, 기본 설정을 채웁니다.
 * 이미 있는 탭은 건드리지 않으니 여러 번 실행해도 안전합니다.
 */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var made = [];
  Object.keys(SCHEMA).forEach(function (key) {
    var def = SCHEMA[key], sh = ss.getSheetByName(def.sheet);
    if (sh) return;
    sh = ss.insertSheet(def.sheet);
    var heads = def.cols.map(function (c) { return c[1]; });
    sh.getRange(1, 1, 1, heads.length).setValues([heads]).setFontWeight('bold').setBackground('#111111').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    // 주문번호·PIN·옵션처럼 숫자로 바뀌면 안 되는 칸은 글자 서식
    sh.getRange('A:Z').setNumberFormat('@');
    made.push(def.sheet);
  });

  var menu = ss.getSheetByName(SCHEMA.menu.sheet);
  if (menu.getLastRow() < 2) {
    var keys = SCHEMA.menu.cols.map(function (c) { return c[0]; });
    var col = function (k) { return keys.indexOf(k) + 1; };
    // 가격·재고·순서는 숫자, 판매는 체크박스 (글자 서식을 먼저 풀어야 숫자·참거짓으로 저장됨)
    ['stock', 'sort', 'onSale', 'paused'].forEach(function (k) { menu.getRange(2, col(k), 500, 1).setNumberFormat('0'); });
    menu.getRange(2, col('price'), 500, 1).setNumberFormat('#,##0');
    var rows = POS_SAMPLE_MENU.map(function (r) { var o = {}; POS_MENU_KEYS.forEach(function (k, i) { o[k] = r[i]; }); return keys.map(function (k) { return o[k]; }); });
    menu.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    menu.getRange(2, col('onSale'), rows.length, 1).insertCheckboxes();
    menu.getRange(2, col('paused'), rows.length, 1).insertCheckboxes();
    menu.getRange(2, col('cat'), 500, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(POS_CATS, true).build());
    menu.autoResizeColumns(1, keys.length);
  }
  ['orders', 'lines', 'closings'].forEach(function (key) {
    var sh = ss.getSheetByName(SCHEMA[key].sheet), keys = SCHEMA[key].cols.map(function (c) { return c[0]; });
    ['total', 'price', 'qty', 'amount', 'orders', 'canceled', 'sales', 'drink', 'snack', 'goods'].forEach(function (k) {
      var i = keys.indexOf(k); if (i >= 0) sh.getRange(2, i + 1, 2000, 1).setNumberFormat(k === 'qty' || k === 'orders' || k === 'canceled' ? '0' : '#,##0');
    });
  });
  var st = ss.getSheetByName(SCHEMA.settings.sheet);
  if (st.getLastRow() < 2) {
    var srows = Object.keys(POS_DEFAULT_SETTINGS).map(function (k) { return [k, String(POS_DEFAULT_SETTINGS[k]), SETTING_HELP[k] || '']; });
    st.getRange(2, 1, srows.length, 3).setValues(srows);
  }
  var first = ss.getSheets()[0];
  if (first.getName() === '시트1' || first.getName() === 'Sheet1') { if (first.getLastRow() === 0) ss.deleteSheet(first); }
  CacheService.getScriptCache().removeAll(['menu', 'board']);
  var msg = made.length ? '만든 탭: ' + made.join(', ') : '이미 모든 탭이 있어요.';
  msg += '\n기본 PIN — 직원 1111 / 관리자 0000. 관리자 화면 설정에서 꼭 바꿔 주세요.';
  try { SpreadsheetApp.getUi().alert(msg); } catch (err) { console.log(msg); }
}

/** 시트를 직접 고친 뒤 화면에 바로 반영하고 싶을 때 실행 (보통은 20~30초 안에 자동 반영) */
function clearCache() {
  CacheService.getScriptCache().removeAll(['menu', 'board']);
}
