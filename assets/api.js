/**
 * 화면 4개가 함께 쓰는 도구 모음
 *  - POS.api(action, payload): 서버 호출. config.js 의 API_URL 이 비어 있으면 브라우저 안 시연 서버 사용
 *  - 글자 처리, 금액 표시, PIN 기억, 알림 띠, 화면 꺼짐 방지
 * core.js 를 먼저 불러온 뒤 이 파일을 불러와야 합니다.
 */
(function () {
  var CFG = window.POS_CONFIG || {};
  var DEMO_KEY = 'pos-demo-v1';
  var isDemo = !CFG.API_URL;

  /* ---------- 시연 서버: localStorage 에 시트 대신 저장 ---------- */
  function emptyDemo() {
    var s = {}; for (var k in POS_DEFAULT_SETTINGS) s[k] = POS_DEFAULT_SETTINGS[k];
    return {
      settings: s,
      menu: POS_SAMPLE_MENU.map(function (r) { var o = {}; POS_MENU_KEYS.forEach(function (k, i) { o[k] = r[i]; }); return o; }),
      orders: [], lines: [], stockLog: [], closings: [], images: {}
    };
  }
  function loadDemo() {
    try { var raw = localStorage.getItem(DEMO_KEY); if (raw) return JSON.parse(raw); } catch (e) {}
    return emptyDemo();
  }
  function saveDemo(db) { try { localStorage.setItem(DEMO_KEY, JSON.stringify(db)); } catch (e) {} }
  function DemoStore(db) { this.db = db; }
  DemoStore.prototype = {
    getSettings: function () { return Object.assign({}, POS_DEFAULT_SETTINGS, this.db.settings); },
    setSettings: function (p) { Object.assign(this.db.settings, p); },
    getMenu: function () { return this.db.menu; },
    replaceMenu: function (rows) { this.db.menu = rows; },
    setMenuField: function (code, p) { var r = this.db.menu.filter(function (x) { return String(x.code) === String(code); })[0]; if (r) Object.assign(r, p); },
    adjustStock: function (code, d) {
      var r = this.db.menu.filter(function (x) { return String(x.code) === String(code); })[0];
      if (!r) return null; var cur = posStock(r.stock); if (cur === null) return null;
      r.stock = cur + d; return r.stock;
    },
    appendOrder: function (o, lines) { this.db.orders.push(o); this.db.lines = this.db.lines.concat(lines); },
    listOrders: function () { return this.db.orders; },
    listLines: function () { return this.db.lines; },
    getOrder: function (id) { return this.db.orders.filter(function (o) { return o.id === id; })[0] || null; },
    updateOrder: function (id, p) { var o = this.getOrder(id); if (o) Object.assign(o, p); },
    cancelLines: function (id) { this.db.lines.forEach(function (l) { if (l.orderId === id) l.canceled = 'Y'; }); },
    appendStockLog: function (rows) { this.db.stockLog = this.db.stockLog.concat(rows); },
    listClosings: function () { return this.db.closings; },
    upsertClosing: function (row) {
      var i = this.db.closings.findIndex(function (r) { return r.day === row.day; });
      if (i >= 0) this.db.closings[i] = row; else this.db.closings.push(row);
    },
    imageIndex: function () { var m = {}, im = this.db.images || {}; Object.keys(im).forEach(function (k) { m[k] = im[k].at; }); return m; },
    getImages: function (keys) { var im = this.db.images || {}, out = {}; (keys || Object.keys(im)).forEach(function (k) { if (im[k]) out[k] = { data: im[k].data, at: im[k].at }; }); return out; },
    saveImage: function (key, data, at) { this.db.images = this.db.images || {}; if (data) this.db.images[key] = { data: data, at: at }; else delete this.db.images[key]; },
    sheetUrl: function () { return ''; }
  };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var demoEnv = {
    now: function () { return new Date(); },
    day: function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); },
    stamp: function (d) { return demoEnv.day(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); },
    uuid: function () { return (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2)); }
  };
  function demoCall(action, payload) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () {
        var db = loadDemo();
        try {
          var data = posHandle(action, payload, new DemoStore(db), demoEnv);
          if (POS_WRITES[action]) saveDemo(db);
          resolve(JSON.parse(JSON.stringify(data)));
        } catch (e) { var err = new Error(e.message); err.code = e.posCode || 'SERVER'; reject(err); }
      }, 120 + Math.random() * 180); // 실제 서버처럼 약간 늦게 답함
    });
  }

  /* ---------- 실제 서버 호출 ---------- */
  function serverCall(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    // text/plain 으로 보내야 구글 앱스 스크립트가 브라우저 보안 검사(CORS 사전 요청) 없이 받음
    return fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' })
      .then(function (res) { if (!res.ok) throw new Error('서버 응답 오류 (' + res.status + ')'); return res.json(); })
      .then(function (j) {
        if (!j.ok) { var err = new Error(j.error || '요청을 처리하지 못했어요.'); err.code = j.code; throw err; }
        return j.data;
      }, function (e) {
        if (e.code) throw e;
        var err = new Error('인터넷 연결이 불안정해요. 잠시 후 다시 시도해 주세요.'); err.code = 'NETWORK'; throw err;
      });
  }

  /* ---------- 공용 도구 ---------- */
  var esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var won = function (n) { return Number(n || 0).toLocaleString('ko-KR') + '원'; };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('pos.' + k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('pos.' + k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('pos.' + k); } catch (e) {} }
  };
  var toastTimer = null;
  function toast(msg, kind) {
    var t = document.getElementById('pos-toast');
    if (!t) { t = document.createElement('div'); t.id = 'pos-toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'toast'; }, 2600);
  }
  var wake = null;
  function keepAwake() {
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (w) { wake = w; }).catch(function () {}); } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && wake) keepAwake(); });
  /** 시각 문자열 'yyyy-MM-dd HH:mm:ss' → Date */
  function parseStamp(s) { if (!s) return null; var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):?(\d{2})?/.exec(String(s)); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null; }
  function hhmm(s) { var d = parseStamp(s); return d ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : ''; }
  function minsSince(s) { var d = parseStamp(s); return d ? Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000)) : 0; }

  /** 매대·안내판·관리자 화면의 PIN 입력 창. 맞으면 기억해 두고 resolve */
  function pinGate(opts) {
    var level = opts.level, key = 'pin.' + level;
    return new Promise(function (resolve) {
      var saved = store.get(key, '');
      var check = function (pin) { return POS.api(opts.testAction, Object.assign({ pin: pin }, opts.testPayload || {})); };
      var show = function (msg) {
        var g = document.getElementById('gate');
        g.hidden = false;
        g.innerHTML = '<form class="gate-box" id="pinForm"><h2>' + esc(opts.title) + '</h2><p>' + esc(opts.desc) + '</p>' +
          (isDemo ? '<p class="demo-note">시연 모드 · 기본 PIN: 직원 1111 / 관리자 0000</p>' : '') +
          '<input id="pinIn" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="PIN 번호" aria-label="PIN 번호">' +
          '<p class="err" id="pinErr">' + esc(msg || '') + '</p><button class="btn hot big" type="submit">' + esc(opts.button) + '</button></form>';
        var inp = document.getElementById('pinIn'); inp.focus();
        document.getElementById('pinForm').addEventListener('submit', function (e) {
          e.preventDefault();
          var pin = inp.value.trim(); if (!pin) return;
          document.getElementById('pinErr').textContent = '확인 중…';
          check(pin).then(function (data) { store.set(key, pin); g.hidden = true; resolve({ pin: pin, data: data, gesture: true }); },
            function (err) { document.getElementById('pinErr').textContent = err.message; inp.select(); });
        });
      };
      if (saved) {
        check(saved).then(function (data) { resolve({ pin: saved, data: data, gesture: false }); },
          function (err) { if (err.code === 'PIN') { store.del(key); show(); } else show(err.message); });
      } else show();
    });
  }

  /** 제품 사진: index = { '분류|품목명': 저장시각 }. 기기에 보관한 것과 시각이 같으면 다시 받지 않음 */
  function loadImages(index) {
    var out = {}, need = [];
    Object.keys(index || {}).forEach(function (k) {
      if (!index[k]) return;
      var c = null; try { c = JSON.parse(store.get('img.' + k, 'null')); } catch (e) {}
      if (c && c.at === index[k]) out[k] = c.data; else need.push(k);
    });
    if (!need.length) return Promise.resolve(out);
    var batches = []; for (var i = 0; i < need.length; i += 12) batches.push(need.slice(i, i + 12));
    return Promise.all(batches.map(function (keys) {
      return POS.api('images', { keys: keys }).then(function (d) {
        Object.keys(d.images || {}).forEach(function (k) { var v = d.images[k]; out[k] = v.data; store.set('img.' + k, JSON.stringify(v)); });
      }, function () {});
    })).then(function () { return out; });
  }
  /** 고른 사진 파일을 정사각형으로 잘라 작게 줄인 JPEG(data URL)로 바꿈 — 시트 한 칸에 들어가는 크기까지 */
  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) return reject(new Error('사진 파일을 골라 주세요.'));
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var side = Math.min(img.naturalWidth, img.naturalHeight), sx = (img.naturalWidth - side) / 2, sy = (img.naturalHeight - side) / 2;
        var sizes = [320, 280, 240, 200, 160], q = [0.82, 0.76, 0.7, 0.66, 0.6];
        for (var i = 0; i < sizes.length; i++) {
          var c = document.createElement('canvas'); c.width = c.height = sizes[i];
          var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
          g.imageSmoothingQuality = 'high'; g.drawImage(img, sx, sy, side, side, 0, 0, c.width, c.height);
          var d = c.toDataURL('image/jpeg', q[i]);
          if (d.length <= 40000) return resolve(d);
        }
        reject(new Error('사진을 충분히 줄이지 못했어요. 다른 사진으로 해 주세요.'));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('사진을 읽지 못했어요. JPG·PNG 사진으로 해 주세요.')); };
      img.src = url;
    });
  }

  window.POS = {
    loadImages: loadImages, shrinkImage: shrinkImage,
    cfg: CFG, isDemo: isDemo,
    api: function (action, payload) { return isDemo ? demoCall(action, payload || {}) : serverCall(action, payload || {}); },
    resetDemo: function () { try { localStorage.removeItem(DEMO_KEY); } catch (e) {} },
    esc: esc, won: won, store: store, toast: toast, keepAwake: keepAwake, pinGate: pinGate,
    parseStamp: parseStamp, hhmm: hhmm, minsSince: minsSince
  };

  // 시연 모드 표시 띠
  document.addEventListener('DOMContentLoaded', function () {
    if (!isDemo || document.body.hasAttribute('data-no-demo-band')) return;
    var b = document.createElement('div'); b.className = 'demo-band';
    b.innerHTML = '<span>시연 모드 · 서버 없이 이 브라우저 안에서만 동작 (같은 브라우저의 다른 탭과 연동)</span><button type="button" id="demoReset">시연 데이터 초기화</button>';
    document.body.insertBefore(b, document.body.firstChild);
    document.getElementById('demoReset').addEventListener('click', function () {
      var btn = this;
      if (btn.dataset.arm) { POS.resetDemo(); location.reload(); return; }
      btn.dataset.arm = '1'; btn.textContent = '한 번 더 누르면 초기화';
      setTimeout(function () { delete btn.dataset.arm; btn.textContent = '시연 데이터 초기화'; }, 3000);
    });
  });
})();
