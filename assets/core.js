/**
 * 수련회 매점 주문 시스템 — 공통 업무 규칙 (서버와 시연 모드가 함께 씀)
 *
 * 이 파일은 그대로 두 곳에서 쓰입니다.
 *  1) 구글 앱스 스크립트: gas/Core.gs 로 복사되어 실제 서버 로직이 됨
 *  2) 브라우저 시연 모드: 서버 주소가 비어 있으면 assets/api.js 가 이 규칙으로 브라우저 안에서 서버를 흉내 냄
 *
 * 저장소(store)와 환경(env)만 바꿔 끼우면 같은 규칙으로 동작합니다.
 * store: getSettings, setSettings, getMenu, replaceMenu, setMenuField, adjustStock, appendOrder,
 *        listOrders, listLines, getOrder, updateOrder, cancelLines, appendStockLog,
 *        listClosings, upsertClosing, imageIndex, getImages, saveImage
 * env:   now(), day(date), stamp(date), uuid()
 */

var POS_STATUS = { new: '접수', prep: '준비중', ready: '준비완료', picked: '수령완료', cancel: '취소' };
var POS_STATUS_CODE = { '접수': 'new', '준비중': 'prep', '준비완료': 'ready', '수령완료': 'picked', '취소': 'cancel' };
var POS_CATS = ['음료', '간식', '굿즈'];
var POS_PUBLIC = { ping: 1, menu: 1, order: 1, status: 1, board: 1, images: 1 };
var POS_STAFF = { queue: 1, setStatus: 1, recall: 1, staffMenu: 1, setPaused: 1 };
var POS_ADMIN = { adminData: 1, saveMenu: 1, saveSettings: 1, report: 1, closeDay: 1, saveImage: 1 };
var POS_WRITES = { order: 1, setStatus: 1, recall: 1, saveMenu: 1, saveSettings: 1, closeDay: 1, setPaused: 1, saveImage: 1 };

function posFail(msg, code) { var e = new Error(msg); e.posCode = code || 'BAD_REQUEST'; throw e; }
function posStr(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function posNum(v) { var n = Number(v); return isFinite(n) ? n : 0; }
/** 재고 칸: 비어 있으면 관리 안 함(null), 숫자면 남은 수량 */
function posStock(v) { var s = posStr(v); if (s === '') return null; var n = Math.floor(Number(s)); return isFinite(n) ? n : null; }
function posBool(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1 || v === '1' || v === 'Y' || v === 'O'; }
function posStatusCode(s) { return POS_STATUS_CODE[s] || (POS_STATUS[s] ? s : 'new'); }

/** 주문번호 머리글자: 음료·간식만 A, 굿즈만 B, 섞이면 C */
function posKind(cats) {
  var goods = false, shop = false;
  for (var i = 0; i < cats.length; i++) { if (cats[i] === '굿즈') goods = true; else shop = true; }
  return goods && shop ? 'C' : goods ? 'B' : 'A';
}

function posCheckPin(level, payload, settings) {
  var pin = posStr(payload.pin);
  var admin = posStr(settings.adminPin), staff = posStr(settings.staffPin);
  if (!pin) posFail('PIN 번호를 입력해 주세요.', 'PIN');
  if (level === 'admin' && pin !== admin) posFail('관리자 PIN이 맞지 않습니다.', 'PIN');
  if (level === 'staff' && pin !== admin && pin !== staff) posFail('PIN 번호가 맞지 않습니다.', 'PIN');
}

/** 진입점: action 이름과 요청 내용을 받아 결과 데이터를 돌려줌 (실패 시 예외) */
function posHandle(action, payload, store, env) {
  payload = payload || {};
  var settings = store.getSettings();
  if (POS_STAFF[action]) posCheckPin('staff', payload, settings);
  else if (POS_ADMIN[action]) posCheckPin('admin', payload, settings);
  else if (!POS_PUBLIC[action]) posFail('알 수 없는 요청입니다: ' + action);

  switch (action) {
    case 'ping': return { ok: true, shopName: settings.shopName, time: env.stamp(env.now()) };
    case 'menu': return posMenu(store, settings);
    case 'images': return posImages(payload, store);
    case 'saveImage': return posSaveImage(payload, store, env);
    case 'order': return posOrder(payload, store, env, settings);
    case 'status': return posOrderStatus(payload, store);
    case 'board': return posBoard(store);
    case 'queue': return posQueue(store, env);
    case 'setStatus': return posSetStatus(payload, store, env);
    case 'recall': return posSetStatus({ id: payload.id, status: 'recall' }, store, env);
    case 'staffMenu': return posStaffMenu(store);
    case 'setPaused': return posSetPaused(payload, store, env);
    case 'adminData': return posAdminData(payload, store, env, settings);
    case 'saveMenu': return posSaveMenu(payload, store, env);
    case 'saveSettings': return posSaveSettings(payload, store);
    case 'report': return posReport(store, posStr(payload.day) || 'all');
    case 'closeDay': return posCloseDay(payload, store, env);
  }
}

/* ---------------- 손님용 ---------------- */

/** 메뉴 시트의 행(옵션 하나당 한 행)을 손님 화면용 품목 묶음으로 바꿈 */
function posMenu(store, settings) {
  var rows = store.getMenu(), groups = {}, order = [], imgs = store.imageIndex();
  rows.forEach(function (r) {
    if (!posBool(r.onSale) || !posStr(r.code) || !posStr(r.name)) return;
    var key = posStr(r.cat) + '|' + posStr(r.name); // 앞뒤 빈칸은 무시하고 묶음
    if (!groups[key]) {
      groups[key] = { key: key, cat: r.cat, name: r.name, desc: posStr(r.desc), optName: posStr(r.optName), sort: posNum(r.sort), img: imgs[key] || '', options: [] };
      order.push(key);
    }
    var g = groups[key];
    if (!g.desc && r.desc) g.desc = posStr(r.desc);
    g.options.push({ code: posStr(r.code), value: posStr(r.optValue), price: posNum(r.price), stock: posStock(r.stock), paused: posBool(r.paused) });
  });
  var items = order.map(function (k) { return groups[k]; });
  items.sort(function (a, b) { return POS_CATS.indexOf(a.cat) - POS_CATS.indexOf(b.cat) || a.sort - b.sort; });
  return { shopName: settings.shopName, open: settings.open !== '마감', items: items };
}

function posOrder(p, store, env, settings) {
  if (settings.open === '마감') posFail('지금은 주문을 받지 않는 시간이에요.', 'CLOSED');
  var name = posStr(p.name), memo = posStr(p.memo);
  if (!name) posFail('이름을 적어 주세요.');
  if (name.length > 10) posFail('이름은 10자 이내로 적어 주세요.');
  if (memo.length > 60) posFail('요청 사항은 60자 이내로 적어 주세요.');
  var req = p.items;
  if (!req || !req.length) posFail('담은 품목이 없어요.');
  if (req.length > 20) posFail('한 번에 주문할 수 있는 품목 수를 넘었어요.');

  // 같은 품목을 여러 줄로 보내도 합쳐서 확인
  var want = {}, codes = [];
  req.forEach(function (it) {
    var code = posStr(it.code), qty = Math.floor(posNum(it.qty));
    if (!code || qty < 1 || qty > 20) posFail('수량이 올바르지 않아요.');
    if (!want[code]) { want[code] = 0; codes.push(code); }
    want[code] += qty;
  });

  // 가격과 재고는 반드시 시트 값으로 다시 계산 (손님 화면이 보낸 금액은 믿지 않음)
  var menu = store.getMenu(), byCode = {};
  menu.forEach(function (r) { byCode[posStr(r.code)] = r; });
  var lines = [], total = 0, short = [];
  codes.forEach(function (code) {
    var r = byCode[code];
    if (!r || !posBool(r.onSale)) posFail('판매하지 않는 품목이 들어 있어요. 메뉴를 새로 불러올게요.', 'MENU_CHANGED');
    var st = posStock(r.stock);
    var label = r.name + (posStr(r.optValue) ? ' ' + posStr(r.optValue) : '');
    if (posBool(r.paused)) { short.push(label + '(일시 품절)'); return; }
    if (st !== null && st < want[code]) short.push(label + (st > 0 ? '(' + st + '개 남음)' : '(품절)'));
    var price = posNum(r.price);
    lines.push({ code: code, cat: r.cat, name: r.name, opt: posStr(r.optValue), price: price, qty: want[code], amount: price * want[code] });
    total += price * want[code];
  });
  if (short.length) posFail('지금 주문할 수 없는 품목이 있어요: ' + short.join(', '), 'STOCK');

  var now = env.now(), today = env.day(now), stamp = env.stamp(now);
  // 번호 매기기: '매일 초기화'면 날짜가 바뀌면 1부터
  var last = posNum(settings.lastNo);
  if (settings.numbering !== '계속 이어서' && posStr(settings.lastNoDate) !== today) last = 0;
  var kind = posKind(lines.map(function (l) { return l.cat; }));
  var no = kind + (last + 1);
  store.setSettings({ lastNo: last + 1, lastNoDate: today });

  var id = env.uuid();
  var order = { id: id, no: no, day: today, at: stamp, name: name, memo: memo, total: total, status: POS_STATUS.new, prepAt: '', readyAt: '', doneAt: '', paid: '', kind: kind };
  var logs = [];
  lines.forEach(function (l) {
    l.orderId = id; l.no = no; l.day = today; l.canceled = '';
    var after = store.adjustStock(l.code, -l.qty);
    if (after !== null) logs.push({ at: stamp, code: l.code, name: l.name + (l.opt ? ' ' + l.opt : ''), delta: -l.qty, after: after, reason: '주문', no: no });
  });
  store.appendOrder(order, lines);
  if (logs.length) store.appendStockLog(logs);
  return { id: id, no: no, total: total, status: 'new', at: stamp,
    items: lines.map(function (l) { return { name: l.name, opt: l.opt, qty: l.qty, price: l.price, cat: l.cat }; }) };
}

function posOrderStatus(p, store) {
  var o = store.getOrder(posStr(p.id));
  if (!o) posFail('주문을 찾을 수 없어요.', 'NOT_FOUND');
  return { id: o.id, no: o.no, status: posStatusCode(o.status) };
}

function posActive(o) { var s = posStatusCode(o.status); return s === 'new' || s === 'prep' || s === 'ready'; }

/** 안내판: 준비 중(접수+준비중)과 준비 완료 번호만 — 개인정보 없음 */
function posBoard(store) {
  var prep = [], ready = [];
  store.listOrders().forEach(function (o) {
    var s = posStatusCode(o.status);
    if (s === 'new' || s === 'prep') prep.push({ no: o.no, at: o.at });
    else if (s === 'ready') ready.push({ no: o.no, readyAt: o.readyAt });
  });
  prep.sort(function (a, b) { return a.at < b.at ? -1 : 1; });
  ready.sort(function (a, b) { return a.readyAt < b.readyAt ? 1 : -1; });
  return { prep: prep.map(function (x) { return x.no; }), ready: ready };
}

/* ---------------- 매대용 ---------------- */

function posShape(o, linesBy) {
  return { id: o.id, no: o.no, name: o.name, memo: o.memo, at: o.at, day: o.day, total: posNum(o.total),
    status: posStatusCode(o.status), prepAt: o.prepAt, readyAt: o.readyAt, doneAt: o.doneAt, paid: o.paid, kind: o.kind,
    items: (linesBy[o.id] || []).map(function (l) { return { code: l.code, cat: l.cat, name: l.name, opt: l.opt, qty: posNum(l.qty), price: posNum(l.price) }; }) };
}
function posLinesBy(lines) { var m = {}; lines.forEach(function (l) { (m[l.orderId] = m[l.orderId] || []).push(l); }); return m; }

function posQueue(store, env) {
  var today = env.day(env.now());
  var orders = store.listOrders().filter(function (o) {
    return posActive(o) || o.day === today; // 진행 중인 주문 + 오늘 처리한 주문(처리 내역 탭)
  });
  var ids = {}; orders.forEach(function (o) { ids[o.id] = 1; });
  var linesBy = posLinesBy(store.listLines().filter(function (l) { return ids[l.orderId]; }));
  var done = orders.filter(function (o) { return !posActive(o); })
    .sort(function (a, b) { return a.doneAt < b.doneAt ? 1 : -1; }).slice(0, 80);
  var active = orders.filter(posActive);
  return { orders: active.concat(done).map(function (o) { return posShape(o, linesBy); }), time: env.stamp(env.now()) };
}

/** 상태 바꾸기: prep(만들기 시작) · ready(제조 완료) · picked(수령) · cancel(취소) · back(제조 대기로 되돌리기) · recall(다시 호출) */
function posSetStatus(p, store, env) {
  var o = store.getOrder(posStr(p.id));
  if (!o) posFail('주문을 찾을 수 없어요.', 'NOT_FOUND');
  var cur = posStatusCode(o.status), to = posStr(p.status), stamp = env.stamp(env.now()), patch = null;
  if (to === 'prep') {
    if (cur === 'new') patch = { status: POS_STATUS.prep, prepAt: stamp };
    else if (cur === 'prep') patch = {};
  } else if (to === 'ready') {
    if (cur === 'new' || cur === 'prep') patch = { status: POS_STATUS.ready, readyAt: stamp, prepAt: o.prepAt || stamp };
    else if (cur === 'ready') patch = {};
  } else if (to === 'picked') {
    if (cur === 'ready') patch = { status: POS_STATUS.picked, doneAt: stamp };
    else if (cur === 'picked') patch = {};
  } else if (to === 'back') {
    if (cur === 'ready') patch = { status: POS_STATUS.prep, readyAt: '' };
  } else if (to === 'recall') {
    if (cur === 'ready') patch = { readyAt: stamp }; // 시각이 바뀌면 안내판이 다시 부름
  } else if (to === 'cancel') {
    if (cur === 'cancel') patch = {};
    else if (cur === 'picked') posFail('이미 수령한 주문은 취소할 수 없어요.');
    else {
      patch = { status: POS_STATUS.cancel, doneAt: stamp };
      // 재고 되돌리기
      var lines = store.listLines().filter(function (l) { return l.orderId === o.id; }), logs = [];
      lines.forEach(function (l) {
        var after = store.adjustStock(posStr(l.code), posNum(l.qty));
        if (after !== null) logs.push({ at: stamp, code: l.code, name: l.name + (l.opt ? ' ' + l.opt : ''), delta: posNum(l.qty), after: after, reason: '주문 취소', no: o.no });
      });
      store.cancelLines(o.id);
      if (logs.length) store.appendStockLog(logs);
    }
  } else posFail('알 수 없는 상태입니다: ' + to);
  if (patch === null) posFail('지금 상태(' + POS_STATUS[cur] + ')에서는 할 수 없는 작업이에요.', 'STATE');
  if (Object.keys(patch).length) store.updateOrder(o.id, patch);
  var n = store.getOrder(o.id);
  return { id: n.id, no: n.no, status: posStatusCode(n.status), readyAt: n.readyAt };
}

/* ---------------- 제품 대표 이미지 ---------------- */
/* 이미지는 '분류|품목명' 하나당 한 장. 시트 '이미지' 탭에 작게 줄인 사진(data URL) 또는 외부 이미지 주소로 저장.
   메뉴 응답에는 버전(저장 시각)만 실어 보내고, 화면은 바뀐 것만 따로 받아 기기에 보관함 */
var POS_IMG_MAX = 48000; // 글자 수. 구글 시트 한 칸 한도(5만 자)를 넘지 않도록 화면에서 줄여 보냄

function posImages(p, store) {
  var keys = p.keys && p.keys.length ? p.keys.slice(0, 60) : null;
  return { images: store.getImages(keys) };
}

function posSaveImage(p, store, env) {
  var key = posStr(p.key), data = posStr(p.data);
  if (!key || key.indexOf('|') < 0) posFail('어느 품목의 사진인지 알 수 없어요.');
  if (data) {
    var isData = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(data);
    var isUrl = /^https:\/\/[^\s"'<>]+$/.test(data);
    if (!isData && !isUrl) posFail('사진 형식이 올바르지 않아요. JPG·PNG 사진을 올려 주세요.');
    if (data.length > POS_IMG_MAX) posFail('사진이 너무 커요. 다시 올려 주세요.');
  }
  var at = env.stamp(env.now());
  store.saveImage(key, data, at);
  return { key: key, img: data ? at : '' };
}

/* ---------------- 임시 품절 (매대·관리자) ---------------- */

/** 매대 품절 관리 패널용: 판매 중인 품목 전부, 옵션별 재고·임시 품절 여부 */
function posStaffMenu(store) {
  var groups = {}, order = [];
  store.getMenu().forEach(function (r) {
    if (!posBool(r.onSale) || !posStr(r.code) || !posStr(r.name)) return;
    var key = posStr(r.cat) + '|' + posStr(r.name); // 앞뒤 빈칸은 무시하고 묶음
    if (!groups[key]) { groups[key] = { key: key, cat: r.cat, name: r.name, sort: posNum(r.sort), options: [] }; order.push(key); }
    groups[key].options.push({ code: posStr(r.code), value: posStr(r.optValue), stock: posStock(r.stock), paused: posBool(r.paused) });
  });
  var items = order.map(function (k) { return groups[k]; });
  items.sort(function (a, b) { return POS_CATS.indexOf(a.cat) - POS_CATS.indexOf(b.cat) || a.sort - b.sort; });
  return { items: items };
}

/** 임시 품절 켜기/끄기. 남은 재고 숫자는 건드리지 않음. codes 로 여러 옵션을 한 번에 */
function posSetPaused(p, store, env) {
  var codes = p.codes || (p.code ? [p.code] : []);
  if (!codes.length) posFail('바꿀 품목을 골라 주세요.');
  var on = p.paused === true || p.paused === 'true';
  var byCode = {}; store.getMenu().forEach(function (r) { byCode[posStr(r.code)] = r; });
  var stamp = env.stamp(env.now()), logs = [], done = [];
  codes.forEach(function (c) {
    var r = byCode[posStr(c)];
    if (!r) posFail('품목을 찾을 수 없어요: ' + c, 'NOT_FOUND');
    if (posBool(r.paused) === on) return;
    store.setMenuField(posStr(c), { paused: on });
    done.push(posStr(c));
    var st = posStock(r.stock);
    logs.push({ at: stamp, code: posStr(c), name: r.name + (posStr(r.optValue) ? ' ' + posStr(r.optValue) : ''), delta: 0, after: st === null ? '관리 안 함' : st, reason: on ? '일시 품절' : '판매 재개', no: '' });
  });
  if (logs.length) store.appendStockLog(logs);
  return { codes: done, paused: on };
}

/* ---------------- 관리자용 ---------------- */

function posAdminData(p, store, env, settings) {
  var day = posStr(p.day) || env.day(env.now());
  var all = store.listOrders();
  var days = {}; all.forEach(function (o) { days[o.day] = 1; });
  days[env.day(env.now())] = 1;
  var orders = day === 'all' ? all : all.filter(function (o) { return o.day === day; });
  var ids = {}; orders.forEach(function (o) { ids[o.id] = 1; });
  var linesBy = posLinesBy(store.listLines().filter(function (l) { return ids[l.orderId]; }));
  orders.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
  return {
    day: day, days: Object.keys(days).sort().reverse(),
    settings: { shopName: settings.shopName, open: settings.open, numbering: settings.numbering, staffPin: posStr(settings.staffPin), adminPin: posStr(settings.adminPin), lastNo: posNum(settings.lastNo) },
    images: store.imageIndex(),
    menu: store.getMenu().map(function (r) {
      return { code: posStr(r.code), cat: r.cat, name: r.name, optName: posStr(r.optName), optValue: posStr(r.optValue), price: posNum(r.price), stock: posStock(r.stock), onSale: posBool(r.onSale), paused: posBool(r.paused), desc: posStr(r.desc), sort: posNum(r.sort) };
    }),
    orders: orders.map(function (o) { return posShape(o, linesBy); }),
    report: posReport(store, day),
    closings: store.listClosings(),
    sheetUrl: store.sheetUrl ? store.sheetUrl() : ''
  };
}

function posSaveMenu(p, store, env) {
  var rows = p.rows;
  if (!rows || !rows.length) posFail('저장할 메뉴가 없어요.');
  var old = {}; store.getMenu().forEach(function (r) { old[posStr(r.code)] = r; });
  var used = {}, out = [], logs = [], stamp = env.stamp(env.now());
  // 새 행 코드: 분류 머리글자 + 번호 (D=음료, S=간식, G=굿즈)
  var pre = { '음료': 'D', '간식': 'S', '굿즈': 'G' }, maxN = 0;
  rows.concat(store.getMenu()).forEach(function (r) { var m = /^[A-Z](\d+)$/.exec(posStr(r.code)); if (m) maxN = Math.max(maxN, +m[1]); });
  rows.forEach(function (r, i) {
    var name = posStr(r.name), cat = posStr(r.cat);
    if (!name) posFail((i + 1) + '번째 줄: 품목명을 적어 주세요.');
    if (POS_CATS.indexOf(cat) < 0) posFail((i + 1) + '번째 줄: 분류는 음료·간식·굿즈 중 하나여야 해요.');
    var price = Math.round(posNum(r.price));
    if (price < 0) posFail((i + 1) + '번째 줄: 가격이 올바르지 않아요.');
    var code = posStr(r.code);
    if (!code) code = pre[cat] + (++maxN);
    if (used[code]) posFail('코드가 겹쳐요: ' + code);
    used[code] = 1;
    var stock = posStock(r.stock);
    var prev = old[code] ? posStock(old[code].stock) : null;
    if (stock !== prev && (stock !== null || prev !== null)) {
      logs.push({ at: stamp, code: code, name: name + (posStr(r.optValue) ? ' ' + posStr(r.optValue) : ''), delta: (stock || 0) - (prev || 0), after: stock === null ? '관리 안 함' : stock, reason: '관리자 수정', no: '' });
    }
    out.push({ code: code, cat: cat, name: name, optName: posStr(r.optName), optValue: posStr(r.optValue), price: price, stock: stock === null ? '' : stock, onSale: r.onSale !== false && posBool(r.onSale === undefined ? true : r.onSale), paused: posBool(r.paused), desc: posStr(r.desc), sort: posNum(r.sort) || (i + 1) });
  });
  store.replaceMenu(out);
  if (logs.length) store.appendStockLog(logs);
  return { saved: out.length };
}

function posSaveSettings(p, store) {
  var patch = {};
  if (p.shopName !== undefined) { var n = posStr(p.shopName); if (!n) posFail('매점 이름을 적어 주세요.'); patch.shopName = n; }
  if (p.open !== undefined) patch.open = p.open === '마감' ? '마감' : '영업중';
  if (p.numbering !== undefined) patch.numbering = p.numbering === '계속 이어서' ? '계속 이어서' : '매일 초기화';
  ['staffPin', 'adminPin'].forEach(function (k) {
    if (p[k] === undefined) return;
    var v = posStr(p[k]);
    if (!/^\d{4,8}$/.test(v)) posFail('PIN은 숫자 4~8자리로 정해 주세요.');
    patch[k] = v;
  });
  if (patch.staffPin && patch.adminPin && patch.staffPin === patch.adminPin) posFail('직원 PIN과 관리자 PIN은 서로 달라야 해요.');
  if (p.resetNumber) { patch.lastNo = 0; patch.lastNoDate = ''; }
  store.setSettings(patch);
  return { saved: true };
}

/** 정산 집계: day = 'yyyy-MM-dd' 또는 'all'. 취소된 주문은 매출에서 빠짐 */
function posReport(store, day) {
  var orders = store.listOrders().filter(function (o) { return day === 'all' || o.day === day; });
  var valid = {}, cnt = 0, canceled = 0, waiting = 0;
  orders.forEach(function (o) {
    var s = posStatusCode(o.status);
    if (s === 'cancel') { canceled++; return; }
    valid[o.id] = 1; cnt++;
    if (s !== 'picked') waiting++;
  });
  var items = {}, cats = {}, qty = 0, sales = 0;
  POS_CATS.forEach(function (c) { cats[c] = { cat: c, qty: 0, sales: 0 }; });
  store.listLines().forEach(function (l) {
    if (!valid[l.orderId]) return;
    var key = l.cat + '|' + l.name + '|' + posStr(l.opt), q = posNum(l.qty), a = posNum(l.amount) || posNum(l.price) * q;
    if (!items[key]) items[key] = { cat: l.cat, name: l.name, opt: posStr(l.opt), qty: 0, sales: 0 };
    items[key].qty += q; items[key].sales += a;
    if (cats[l.cat]) { cats[l.cat].qty += q; cats[l.cat].sales += a; }
    qty += q; sales += a;
  });
  var list = Object.keys(items).map(function (k) { return items[k]; });
  list.sort(function (a, b) { return POS_CATS.indexOf(a.cat) - POS_CATS.indexOf(b.cat) || b.qty - a.qty; });
  var stock = store.getMenu().filter(function (r) { return posStock(r.stock) !== null; }).map(function (r) {
    return { code: posStr(r.code), cat: r.cat, name: r.name, opt: posStr(r.optValue), stock: posStock(r.stock), paused: posBool(r.paused) };
  });
  var paused = store.getMenu().filter(function (r) { return posBool(r.paused) && posBool(r.onSale); }).map(function (r) {
    return { code: posStr(r.code), cat: r.cat, name: r.name, opt: posStr(r.optValue) };
  });
  return { day: day, orders: cnt, canceled: canceled, waiting: waiting, qty: qty, sales: sales,
    cats: POS_CATS.map(function (c) { return cats[c]; }), items: list, stock: stock, paused: paused };
}

function posCloseDay(p, store, env) {
  var day = posStr(p.day) || env.day(env.now());
  if (day === 'all') posFail('마감은 날짜를 골라서 해 주세요.');
  var r = posReport(store, day);
  var row = { day: day, closedAt: env.stamp(env.now()), orders: r.orders, canceled: r.canceled, qty: r.qty, sales: r.sales,
    drink: r.cats[0].sales, snack: r.cats[1].sales, goods: r.cats[2].sales, note: posStr(p.note) + (r.waiting ? (posStr(p.note) ? ' / ' : '') + '미수령 ' + r.waiting + '건 포함' : '') };
  store.upsertClosing(row);
  return row;
}

/* ---------------- 처음 설치할 때 넣는 예시 메뉴 ---------------- */
var POS_SAMPLE_MENU = [
  ['D1', '음료', '아메리카노', '온도', 'ICE', 2000, '', true, '원두 커피', 1, false],
  ['D2', '음료', '아메리카노', '온도', 'HOT', 2000, '', true, '원두 커피', 1, false],
  ['D3', '음료', '아이스티', '맛', '복숭아', 1500, '', true, '시원하게 한 잔', 2, false],
  ['D4', '음료', '아이스티', '맛', '레몬', 1500, '', true, '시원하게 한 잔', 2, false],
  ['D5', '음료', '핫초코', '', '', 2000, '', true, '달달하게', 3, false],
  ['D6', '음료', '캔음료', '종류', '콜라', 1000, 24, true, '', 4, false],
  ['D7', '음료', '캔음료', '종류', '사이다', 1000, 18, true, '', 4, false],
  ['D8', '음료', '캔음료', '종류', '환타', 1000, 0, true, '', 4, false],
  ['D9', '음료', '생수', '', '', 500, 60, true, '500ml', 5, false],
  ['S1', '간식', '컵라면', '종류', '신라면', 1500, 20, true, '뜨거운 물 부어 드려요', 1, false],
  ['S2', '간식', '컵라면', '종류', '진라면 순한맛', 1500, 4, true, '뜨거운 물 부어 드려요', 1, false],
  ['S3', '간식', '과자 세트', '', '', 1000, 35, true, '봉지과자 2종', 2, false],
  ['S4', '간식', '핫바', '', '', 2000, 12, true, '데워 드려요', 3, false],
  ['S5', '간식', '초코파이 2개', '', '', 500, 40, true, '', 4, false],
  ['G1', '굿즈', '수련회 티셔츠', '사이즈', 'S', 12000, 5, true, '올해 수련회 공식 티', 1, false],
  ['G2', '굿즈', '수련회 티셔츠', '사이즈', 'M', 12000, 12, true, '올해 수련회 공식 티', 1, false],
  ['G3', '굿즈', '수련회 티셔츠', '사이즈', 'L', 12000, 0, true, '올해 수련회 공식 티', 1, false],
  ['G4', '굿즈', '수련회 티셔츠', '사이즈', 'XL', 12000, 3, true, '올해 수련회 공식 티', 1, false],
  ['G5', '굿즈', '에코백', '', '', 8000, 30, true, '말씀 문구 인쇄', 2, false],
  ['G6', '굿즈', '말씀 스티커 세트', '', '', 2000, 50, true, '10장', 3, false],
  ['G7', '굿즈', '키링', '', '', 4000, 3, true, '수련회 로고', 4, false],
  ['G8', '굿즈', '손수건', '', '', 3000, 0, true, '', 5, false]
];
var POS_MENU_KEYS = ['code', 'cat', 'name', 'optName', 'optValue', 'price', 'stock', 'onSale', 'desc', 'sort', 'paused'];
var POS_DEFAULT_SETTINGS = { shopName: '수련회 매점', open: '영업중', numbering: '매일 초기화', staffPin: '1111', adminPin: '0000', lastNo: 0, lastNoDate: '' };
