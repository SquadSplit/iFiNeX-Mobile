/* iFiNeX Standalone — on-device data engine.
   A drop-in replacement for the parts of supabase-js that the app uses. Everything is stored on THIS device
   (IndexedDB, with localStorage as a fallback). No internet, no account, no login.
   Public extras:  window.IFX_LOCAL.exportAll() / importAll(obj) / wipe() / counts() / meta */
(function () {
  'use strict';
  var W = window;
  if (!(W.IFX_CFG && W.IFX_CFG.mode === 'standalone')) return;   // v8.7: ships in every build, wakes up ONLY when the user chose Standalone
  var DB_NAME = 'ifinex-standalone', STORE = 'kv', KEY = 'db', LSKEY = 'ifx_sa_db';
  var FORMAT = 'ifinex-standalone-backup', VERSION = 2;      // v2 (web 14.6): squads, squad_months, squad_bills + new squad columns. v1 files still restore (they are migrated on import).
  var LOCAL_EMAIL = 'me@this-device.local';
  var state = null, ready = null, saving = Promise.resolve();

  // ── persistence ─────────────────────────────────────────────────────────────
  function idb() {
    return new Promise(function (res, rej) {
      if (!W.indexedDB) return rej(new Error('no idb'));
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
  }
  async function readStore() {
    try {
      var d = await idb();
      var v = await new Promise(function (res, rej) { var q = d.transaction(STORE).objectStore(STORE).get(KEY); q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); }; });
      if (v) return v;
    } catch (e) {}
    try { var s = localStorage.getItem(LSKEY); if (s) return JSON.parse(s); } catch (e) {}
    return null;
  }
  function writeStore() {
    var snap = JSON.stringify(state);
    saving = saving.then(async function () {
      try {
        var d = await idb();
        await new Promise(function (res, rej) { var t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(JSON.parse(snap), KEY); t.oncomplete = res; t.onerror = function () { rej(t.error); }; });
        try { localStorage.removeItem(LSKEY); } catch (e) {}
      } catch (e) { try { localStorage.setItem(LSKEY, snap); } catch (x) { console.error('ifx local save failed', x); } }
    });
    return saving;
  }
  function fresh() {
    var now = new Date().toISOString();
    return {
      format: FORMAT, version: VERSION, created: now, seq: 1000, tables: {
        app_users: [{ id: 1, email: LOCAL_EMAIL, name: 'Me', emoji: '😀', color: '#4d96ff', group_type: 'squad_split', is_admin: true, delegate_email: null, created_at: now }],
        members_config: [{ id: 'me', name: 'Me', email: LOCAL_EMAIL, emoji: '😀', color: '#4d96ff', is_admin: true, sort_order: 0, created_by: LOCAL_EMAIL }],
        squads: [{ id: 1, name: 'My Squad', emoji: '👥', color: '#4d96ff', sort_order: 0, is_archived: false, retention_months: null, created_by: LOCAL_EMAIL, created_at: now }],
        squad_members: [{ squad_id: 1, member_id: 'me', sort_order: 0, role: 'owner' }],
        squad_months: [], squad_bills: [], expenses: [], settlements: [], prev_balances: []
      }
    };
  }
  // v14.6: bring ANY state (old standalone install, old backup file) to the v10.1 shape. Returns true when something changed.
  function migrate() {
    var T = state.tables, ch = false, now = new Date().toISOString();
    ['squads', 'squad_members', 'squad_months', 'squad_bills', 'expenses', 'settlements', 'prev_balances', 'members_config'].forEach(function (n) { if (!Array.isArray(T[n])) { T[n] = []; ch = true; } });
    T.members_config.forEach(function (m) { if (m.created_by == null) { m.created_by = LOCAL_EMAIL; ch = true; } });
    if (!T.squads.length) {
      T.squads.push({ id: 1, name: 'My Squad', emoji: '👥', color: '#4d96ff', sort_order: 0, is_archived: false, retention_months: null, created_by: LOCAL_EMAIL, created_at: now });
      T.members_config.slice().sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); }).forEach(function (m, i) {
        T.squad_members.push({ squad_id: 1, member_id: m.id, sort_order: i, role: low(m.email) === low(LOCAL_EMAIL) ? 'owner' : 'member' });
      });
      ch = true;
    }
    var first = T.squads.slice().sort(function (a, b) { return a.id - b.id; })[0].id;
    T.squads.forEach(function (q) { if (!q.created_by) { q.created_by = LOCAL_EMAIL; ch = true; } if (q.is_archived == null) { q.is_archived = false; ch = true; } if (q.retention_months === undefined) { q.retention_months = null; ch = true; } });
    T.squad_members.forEach(function (x) { if (!x.role) { x.role = 'member'; ch = true; } });
    T.expenses.forEach(function (e) {
      if (e.squad_id == null) { e.squad_id = first; ch = true; }
      if (!e.split_mode) { e.split_mode = 'equal'; ch = true; }
      if (e.split_weights === undefined) { e.split_weights = null; ch = true; }
      if (e.is_fixed == null) { e.is_fixed = false; ch = true; }
      if (e.note === undefined) { e.note = null; ch = true; }
      if (e.created_by == null) { e.created_by = LOCAL_EMAIL; ch = true; }
      if (e.date && !e.month) { e.month = monthOf(e.date); ch = true; }
    });
    T.settlements.forEach(function (e) { if (e.squad_id == null) { e.squad_id = first; ch = true; } if (e.created_by == null) { e.created_by = LOCAL_EMAIL; ch = true; } });
    T.prev_balances.forEach(function (e) { if (e.squad_id == null) { e.squad_id = first; ch = true; } if (e.created_by == null) { e.created_by = LOCAL_EMAIL; ch = true; } if (!e.source) { e.source = 'manual'; ch = true; } });
    if (state.version !== VERSION) { state.version = VERSION; ch = true; }
    return ch;
  }
  function init() {
    if (!ready) ready = (async function () {
      var s = await readStore();
      state = (s && s.tables) ? s : fresh();
      if (!state.tables.app_users || !state.tables.app_users.length) state.tables.app_users = fresh().tables.app_users;
      if (!state.tables.members_config || !state.tables.members_config.length) state.tables.members_config = fresh().tables.members_config;
      var ch = migrate();
      try { if (sqRetention() > 0) ch = true; } catch (e) { console.error('ifx retention', e); }   // v14.6: old CLOSED months of squads with a retention rule are purged on open
      if (!s || ch) await writeStore();
    })();
    return ready;
  }

  // ── table rules (emulating the cloud schema) ─────────────────────────────────
  var UNIQUE = { squad_members: ['squad_id', 'member_id'], squad_months: ['squad_id', 'month'], bill_card_shares: ['card_id', 'shared_with_email'], bill_card_payments: ['card_id', 'month'], bill_user_prefs: ['user_email'], et_kinds: ['user_email', 'key'] };
  var CASCADE = {            // when a row of <table> is deleted: [childTable, fk, 'delete'|'null']
    bill_cards: [['bill_card_shares', 'card_id', 'delete'], ['bill_card_payments', 'card_id', 'delete'], ['bill_expenses', 'card_id', 'null'], ['bill_plans', 'card_id', 'null'], ['bill_payee_entries', 'card_id', 'null']],
    bill_plans: [['bill_plan_payments', 'plan_id', 'delete']],
    bill_payees: [['bill_payee_entries', 'payee_id', 'delete'], ['bill_plans', 'payee_id', 'null']],
    et_trackers: [['et_entries', 'tracker_id', 'delete']],
    squads: [['squad_members', 'squad_id', 'delete'], ['squad_months', 'squad_id', 'delete'], ['squad_bills', 'squad_id', 'delete'], ['expenses', 'squad_id', 'delete'], ['settlements', 'squad_id', 'delete'], ['prev_balances', 'squad_id', 'delete']],
    members_config: [['squad_members', 'member_id', 'delete']]
  };
  function tbl(n) { return state.tables[n] || (state.tables[n] = []); }
  function nextId(table) { var rows = tbl(table), m = state.seq; rows.forEach(function (r) { if (typeof r.id === 'number' && r.id > m) m = r.id; }); state.seq = m + 1; return state.seq; }
  var low = function (v) { return String(v == null ? '' : v).toLowerCase(); };
  function monthOf(d) { return d ? String(d).slice(0, 7) : d; }
  function prepare(table, row, isNew) {
    var now = new Date().toISOString(), r = Object.assign({}, row);
    if (isNew) {
      if (r.id === undefined || r.id === null) { if (table !== 'members_config') r.id = nextId(table); }
      if (!r.created_at && table !== 'members_config') r.created_at = now;
    }
    if (/^(bill_expenses|bill_payee_entries)$/.test(table) && r.date && !r.month) r.month = monthOf(r.date);
    if (table === 'expenses' && r.date && !r.month) r.month = monthOf(r.date);
    if (isNew && table === 'squads') { if (r.created_by == null) r.created_by = LOCAL_EMAIL; if (r.is_archived == null) r.is_archived = false; if (r.retention_months === undefined) r.retention_months = null; }
    if (isNew && table === 'squad_members' && !r.role) r.role = 'member';
    if (isNew && table === 'members_config' && r.created_by == null) r.created_by = LOCAL_EMAIL;
    if (table === 'bill_expenses' && !r.category) r.category = 'other';
    if (table === 'bill_payee_entries' && !r.payment_method) r.payment_method = 'cash';
    if (table === 'bill_cards' && r.reminder_enabled === undefined) r.reminder_enabled = true;
    if (table === 'bill_notifications') { if (r.is_read === undefined) r.is_read = false; if (r.read === undefined) r.read = false; }
    return r;
  }
  function dupErr(table) { return { code: '23505', message: 'duplicate key value violates unique constraint on ' + table, details: '', hint: null }; }
  function findDup(table, row, skipRow) {
    var u = UNIQUE[table]; if (!u) return null;
    return tbl(table).find(function (r) { return r !== skipRow && u.every(function (k) { return low(r[k]) === low(row[k]); }); }) || null;
  }
  function cascadeDelete(table, row) {
    (CASCADE[table] || []).forEach(function (c) {
      var child = c[0], fk = c[1], mode = c[2];
      if (mode === 'delete') {
        var kill = tbl(child).filter(function (r) { return r[fk] === row.id; });
        kill.forEach(function (k) { cascadeDelete(child, k); });
        state.tables[child] = tbl(child).filter(function (r) { return r[fk] !== row.id; });
      } else tbl(child).forEach(function (r) { if (r[fk] === row.id) r[fk] = null; });
    });
  }

  // ── Squad Split v10.1 (mirror of the cloud triggers + functions; see SQL/body.sql) ──────────
  var FLAG = { purge: false, close: false };           // = the ifx.sq_purge / ifx.sq_close switches of the cloud
  var GUARDED = { expenses: 1, settlements: 1, prev_balances: 1, members_config: 1 };
  function sqErr(m) { var e = new Error(m); e.code = 'P0001'; return e; }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function today() { if (W.__IFX_TODAY) return String(W.__IFX_TODAY).slice(0, 10); var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function isDate(s) { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; var d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }
  function dayNum(s) { return Math.round(Date.parse(s + 'T00:00:00Z') / 864e5); }
  function addMonths(ym, n) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + pad2(m + 1); }
  function lastDay(ym) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7); return ym + '-' + pad2(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
  function r2(x) { x = Number(x) || 0; return (x < 0 ? -1 : 1) * Math.round(Math.abs(x) * 100 + 1e-7) / 100; }
  var same = function (a, b) { return String(a) === String(b); };
  var sqLow = function (v) { return String(v == null ? '' : v).toLowerCase(); };
  function squadRow(id) { return tbl('squads').find(function (q) { return same(q.id, id); }) || null; }
  function isMem(sid, mid) { return tbl('squad_members').some(function (x) { return same(x.squad_id, sid) && same(x.member_id, mid); }); }
  function meMember(sid) { return tbl('squad_members').filter(function (x) { if (!same(x.squad_id, sid)) return false; var m = tbl('members_config').find(function (p) { return same(p.id, x.member_id); }); return m && m.email && sqLow(m.email) === sqLow(LOCAL_EMAIL); })[0] || null; }
  function isIn(sid) { return !!(squadRow(sid) && meMember(sid)); }
  function isOwner(sid) { var q = squadRow(sid), m = meMember(sid); return !!(q && m && (sqLow(q.created_by) === sqLow(LOCAL_EMAIL) || m.role === 'owner' || m.role === 'admin')); }
  function isClosed(sid, month) { return tbl('squad_months').some(function (x) { return same(x.squad_id, sid) && x.month === month; }); }
  function personName(id) { var m = tbl('members_config').find(function (p) { return same(p.id, id); }); return m ? m.name : id; }

  function guardExpense(op, n, o) {                         // before insert / update / delete on expenses
    if (op === 'delete') { if (!FLAG.purge && isClosed(o.squad_id, o.month)) throw sqErr('month_closed'); return n; }
    if (op === 'insert') { n.created_by = LOCAL_EMAIL; if (n.squad_id == null) n.squad_id = (tbl('squads').slice().sort(function (a, b) { return a.id - b.id; })[0] || {}).id; }
    else { n.created_by = o.created_by; n.squad_id = o.squad_id; }
    if (!n.date) throw sqErr('bad_date');
    n.month = monthOf(n.date);
    n.amount = Number(n.amount);
    if (!isFinite(n.amount) || n.amount <= 0 || n.amount > 10000000) throw sqErr('bad_amount');
    if (!String(n.name == null ? '' : n.name).trim()) throw sqErr('bad_name');
    var sp = Array.isArray(n.split_between) ? n.split_between : [];
    if (!sp.length) throw sqErr('need_split');
    var seen = {}; n.split_between = sp.filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; });
    if (!isMem(n.squad_id, n.paid_by)) throw sqErr('bad_member');
    if (n.split_between.some(function (x) { return !isMem(n.squad_id, x); })) throw sqErr('bad_member');
    if (n.split_mode === 'weights') {
      var w = n.split_weights;
      if (!w || typeof w !== 'object' || Array.isArray(w)) throw sqErr('bad_weights');
      Object.keys(w).forEach(function (k) { if (n.split_between.indexOf(k) < 0) throw sqErr('bad_weights'); });
      n.split_between.forEach(function (k) { var v = w[k] == null || w[k] === '' ? NaN : Number(w[k]); if (!isFinite(v) || v <= 0 || v > 100000) throw sqErr('bad_weights'); });
    } else { n.split_mode = 'equal'; n.split_weights = null; }
    if (n.is_fixed == null) n.is_fixed = false;
    if (n.note === undefined) n.note = null;
    if (isClosed(n.squad_id, n.month)) throw sqErr('month_closed');
    if (op === 'update' && o.month !== n.month && isClosed(o.squad_id, o.month)) throw sqErr('month_closed');
    return n;
  }
  function guardMoney(op, n, o) {                           // settlements + prev_balances
    if (op === 'delete') { if (!FLAG.purge && isClosed(o.squad_id, o.month)) throw sqErr('month_closed'); return n; }
    if (op === 'insert') { n.created_by = LOCAL_EMAIL; if (n.squad_id == null) n.squad_id = (tbl('squads').slice().sort(function (a, b) { return a.id - b.id; })[0] || {}).id; }
    else { n.created_by = o.created_by; n.squad_id = o.squad_id; }
    n.amount = Number(n.amount);
    if (!isFinite(n.amount) || n.amount <= 0 || n.amount > 10000000) throw sqErr('bad_amount');
    if (same(n.from_member, n.to_member)) throw sqErr('bad_member');
    if (!isMem(n.squad_id, n.from_member) || !isMem(n.squad_id, n.to_member)) throw sqErr('bad_member');
    if (!n.month || !/^\d{4}-\d{2}$/.test(n.month)) throw sqErr('bad_month');
    if (isClosed(n.squad_id, n.month) && !FLAG.close) throw sqErr('month_closed');
    return n;
  }
  function guardRow(table, op, n, o) {
    if (table === 'expenses') return guardExpense(op, n, o);
    if (table === 'settlements') return guardMoney(op, n, o);
    if (table === 'prev_balances') { if (op === 'insert' && !n.source) n.source = 'manual'; return guardMoney(op, n, o); }
    if (table === 'members_config' && op === 'update') { n.created_by = o.created_by; return n; }
    return n;
  }

  // the numbers of a period (= sq_bill_data)
  function billData(sid, kind, from, to) {
    var vMonth = from.slice(0, 7), vPrev = addMonths(vMonth, -1), full = kind === 'month';
    var es = tbl('expenses').filter(function (e) { var d = String(e.date).slice(0, 10); return same(e.squad_id, sid) && d >= from && d <= to; });
    var paid = {}, owed = {}, pv = {}, st = {};
    var add = function (o, k, v) { o[k] = (o[k] || 0) + v; };
    es.forEach(function (e) {
      add(paid, e.paid_by, Number(e.amount));
      var sp = e.split_between || [], wsum = 0;
      if (e.split_mode === 'weights' && e.split_weights) sp.forEach(function (y) { wsum += Number(e.split_weights[y]); });
      sp.forEach(function (m) {
        var sh = (e.split_mode === 'weights' && e.split_weights) ? (wsum ? Number(e.amount) * Number(e.split_weights[m]) / wsum : 0) : Number(e.amount) / sp.length;
        add(owed, m, sh);
      });
    });
    if (full) {
      tbl('prev_balances').forEach(function (b) { if (same(b.squad_id, sid) && b.month === vPrev) { add(pv, b.from_member, -Number(b.amount)); add(pv, b.to_member, Number(b.amount)); } });
      tbl('settlements').forEach(function (b) { if (same(b.squad_id, sid) && b.month === vMonth) { add(st, b.from_member, Number(b.amount)); add(st, b.to_member, -Number(b.amount)); } });
    }
    var ppl = tbl('squad_members').filter(function (x) { return same(x.squad_id, sid); }).sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0); })
      .map(function (x) { return { mid: x.member_id, name: personName(x.member_id) }; });
    var nameOf = function (id) { var p = ppl.filter(function (q) { return same(q.mid, id); })[0]; return p ? p.name : id; };
    var total = es.reduce(function (t, e) { return t + Number(e.amount); }, 0);
    var cat = {}; es.forEach(function (e) { var c = cat[e.category] || (cat[e.category] = { category: e.category, t: 0, n: 0 }); c.t += Number(e.amount); c.n++; });
    var day = {}; es.forEach(function (e) { var d = String(e.date).slice(0, 10); day[d] = (day[d] || 0) + Number(e.amount); });
    var lines = es.slice().sort(function (a, b) { var x = String(a.date).slice(0, 10), y = String(b.date).slice(0, 10); return x < y ? -1 : x > y ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
    return {
      kind: kind, from: from, to: to, total: r2(total), count: es.length,
      people: ppl.map(function (p) { var a = paid[p.mid] || 0, b = owed[p.mid] || 0, c = pv[p.mid] || 0, d = st[p.mid] || 0; return { id: p.mid, name: p.name, paid: r2(a), share: r2(b), prev: r2(c), settled: r2(d), net: r2(a - b + c + d) }; }),
      by_category: Object.keys(cat).map(function (k) { return cat[k]; }).sort(function (a, b) { return b.t - a.t; }).map(function (c) { return { category: c.category, total: r2(c.t), count: c.n }; }),
      by_day: Object.keys(day).sort().map(function (d) { return { date: d, total: r2(day[d]) }; }),
      lines: lines.map(function (e) {
        return { date: String(e.date).slice(0, 10), name: e.name, category: e.category, amount: Number(e.amount), fixed: !!e.is_fixed, paid_by: nameOf(e.paid_by), mode: e.split_mode || 'equal',
          split: (e.split_between || []).map(function (y) { return { name: nameOf(y), w: e.split_mode === 'weights' && e.split_weights ? Number(e.split_weights[y]) : null }; }) };
      })
    };
  }
  function purgeInternal(sid, before, strict) {
    if (!before || !/^\d{4}-(0[1-9]|1[0-2])$/.test(before) || before > today().slice(0, 7)) throw sqErr('bad_month');
    var ms = {}; tbl('expenses').concat(tbl('settlements')).forEach(function (r) { if (same(r.squad_id, sid) && r.month < before) ms[r.month] = 1; });
    var list = Object.keys(ms).sort();
    for (var i = 0; i < list.length; i++) if (!isClosed(sid, list[i])) { if (strict) throw sqErr('month_not_closed:' + list[i]); return { skipped: list[i] }; }
    var keep = addMonths(before, -1), cnt = function (t, f) { var n0 = tbl(t).length; state.tables[t] = tbl(t).filter(function (r) { return !(same(r.squad_id, sid) && f(r)); }); return n0 - state.tables[t].length; };
    return { expenses: cnt('expenses', function (r) { return r.month < before; }), settlements: cnt('settlements', function (r) { return r.month < before; }), balances: cnt('prev_balances', function (r) { return r.month < keep; }) };
  }
  function sqRetention() {            // = squad_run_retention(); returns the number of squads that have a rule
    var n = 0, cut = 0;
    tbl('squads').slice().forEach(function (q) {
      if (q.retention_months == null) return; n++;
      var r = purgeInternal(q.id, addMonths(today().slice(0, 7), -q.retention_months), false);
      cut += (r.expenses || 0) + (r.settlements || 0) + (r.balances || 0);
    });
    return cut;
  }
  function rid() { return 'm' + Math.random().toString(16).slice(2, 7) + Date.now().toString(16).slice(-5); }
  function cp(s) { return Array.from(String(s == null ? '' : s)).length; }
  function ensurePerson(email) {
    var e = sqLow(String(email == null ? '' : email).trim() || LOCAL_EMAIL);
    if (e !== sqLow(LOCAL_EMAIL)) throw sqErr('forbidden');
    var m = tbl('members_config').find(function (p) { return sqLow(p.email) === e; });
    if (m) return m.id;
    var u = tbl('app_users').find(function (p) { return sqLow(p.email) === e; }); if (!u) throw sqErr('not_registered');
    var id = rid(); tbl('members_config').push({ id: id, name: (u.name || '').trim() || e.split('@')[0], email: e, emoji: u.emoji || '😎', color: u.color || '#4d96ff', is_admin: false, sort_order: tbl('members_config').reduce(function (a, x) { return Math.max(a, x.sort_order || 0); }, -1) + 1, created_by: e });
    return id;
  }
  function hasData(sid, mid) {
    return tbl('expenses').some(function (e) { return same(e.squad_id, sid) && (same(e.paid_by, mid) || (e.split_between || []).some(function (x) { return same(x, mid); })); }) ||
      tbl('settlements').some(function (s) { return same(s.squad_id, sid) && (same(s.from_member, mid) || same(s.to_member, mid)); }) ||
      tbl('prev_balances').some(function (s) { return same(s.squad_id, sid) && (same(s.from_member, mid) || same(s.to_member, mid)); });
  }
  function rngCheck(from, to) { if (!isDate(from) || !isDate(to) || dayNum(to) < dayNum(from) || dayNum(to) - dayNum(from) > 400) throw sqErr('bad_range'); }
  var SQ = {
    sq_ensure_person: function (a) { return { data: ensurePerson(a.p_email) }; },
    squad_add_person: function (a) {
      var name = String(a.p_name == null ? '' : a.p_name).trim(), email = sqLow(String(a.p_email == null ? '' : a.p_email).trim());
      var emoji = (cp(a.p_emoji) >= 1 && cp(a.p_emoji) <= 8) ? a.p_emoji : '😎', color = /^#[0-9a-fA-F]{6}$/.test(a.p_color || '') ? a.p_color : '#4d96ff';
      if (!name || name.length > 60) throw sqErr('bad_name');
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw sqErr('bad_email');
      if (tbl('members_config').filter(function (m) { return sqLow(m.created_by) === sqLow(LOCAL_EMAIL); }).length >= 200) throw sqErr('too_many');
      if (email) { var ex = tbl('members_config').find(function (m) { return sqLow(m.email) === email; }); if (ex) return { data: ex.id }; }
      var id = rid(); tbl('members_config').push({ id: id, name: name, email: email, emoji: emoji, color: color, is_admin: false, sort_order: tbl('members_config').reduce(function (a2, x) { return Math.max(a2, x.sort_order || 0); }, -1) + 1, created_by: LOCAL_EMAIL });
      return { data: id };
    },
    squad_save: function (a) {
      var id = a.p_id == null ? null : a.p_id, name = String(a.p_name == null ? '' : a.p_name).trim();
      var emoji = (cp(a.p_emoji) >= 1 && cp(a.p_emoji) <= 8) ? a.p_emoji : '👥', color = /^#[0-9a-fA-F]{6}$/.test(a.p_color || '') ? a.p_color : '#4d96ff';
      if (!name || name.length > 60) throw sqErr('bad_name');
      var seen = {}, mem = (a.p_members || []).filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; });
      if (id == null) {
        var myp = ensurePerson(); if (mem.indexOf(myp) < 0) mem.unshift(myp);
        if (tbl('squads').filter(function (q) { return sqLow(q.created_by) === sqLow(LOCAL_EMAIL); }).length >= 50) throw sqErr('too_many');
      } else if (!isOwner(id)) throw sqErr('owner_only');
      if (!mem.length) throw sqErr('need_member');
      if (mem.length > 60) throw sqErr('too_many');
      if (mem.some(function (x) { return !tbl('members_config').some(function (m) { return same(m.id, x); }); })) throw sqErr('unknown_member');
      var q;
      if (id == null) {
        id = nextId('squads');
        q = { id: id, name: name, emoji: emoji, color: color, sort_order: tbl('squads').reduce(function (m, x) { return Math.max(m, x.sort_order || 0); }, -1) + 1, is_archived: false, retention_months: null, created_by: sqLow(LOCAL_EMAIL), created_at: new Date().toISOString() };
        tbl('squads').push(q);
      } else {
        q = squadRow(id); if (!q) throw sqErr('squad_not_found');
        var gone = tbl('squad_members').filter(function (x) { return same(x.squad_id, id) && mem.indexOf(x.member_id) < 0 && !mem.some(function (m) { return same(m, x.member_id); }); });
        gone.forEach(function (x) {
          var p = tbl('members_config').find(function (m) { return same(m.id, x.member_id); }) || {};
          if (sqLow(p.email) === sqLow(q.created_by)) throw sqErr('cannot_remove_owner');
          if (hasData(id, x.member_id)) throw sqErr('member_has_data:' + p.name);
        });
        q.name = name; q.emoji = emoji; q.color = color;
        state.tables.squad_members = tbl('squad_members').filter(function (x) { return gone.indexOf(x) < 0; });
      }
      mem.forEach(function (x, i) {
        var ex = tbl('squad_members').find(function (r) { return same(r.squad_id, id) && same(r.member_id, x); });
        if (ex) { ex.sort_order = i + 1; return; }
        var p = tbl('members_config').find(function (m) { return same(m.id, x); }) || {};
        tbl('squad_members').push({ squad_id: id, member_id: x, sort_order: i + 1, role: (p.email && sqLow(p.email) === sqLow(q.created_by)) ? 'owner' : 'member' });
      });
      return { data: id };
    },
    squad_set_role: function (a) {
      if (!isOwner(a.p_squad)) throw sqErr('owner_only');
      if (a.p_role !== 'admin' && a.p_role !== 'member' && a.p_role !== 'viewer') throw sqErr('bad_role');
      var x = tbl('squad_members').find(function (r) { return same(r.squad_id, a.p_squad) && same(r.member_id, a.p_member) && r.role !== 'owner'; });
      if (!x) throw sqErr('unknown_member'); x.role = a.p_role; return { data: null };
    },
    squad_invite_info: function () { return { data: { enabled: false, guest: false, guests_can_invite: false, expiry_days: 7 } }; },
    squad_invite_claim: function () { return { data: { claimed: 0, squads: [], guest: false, registered: true } }; },
    squad_invite_peek: function () { return { data: { state: 'unknown' } }; },
    squad_person_set_email: function () { throw sqErr('invites_disabled'); },
    squad_person_update: function () { throw sqErr('owner_only'); },
    squad_invite_list: function () { return { data: [] }; },
    squad_invite_create: function () { throw sqErr('invites_disabled'); },
    squad_invite_renew: function () { throw sqErr('invites_disabled'); },
    squad_invite_revoke: function () { throw sqErr('invites_disabled'); },
    squad_set_archived: function (a) {
      if (!isOwner(a.p_id)) throw sqErr('owner_only');
      if (a.p_archived && !tbl('squads').some(function (s) { return !same(s.id, a.p_id) && !s.is_archived && isIn(s.id); })) throw sqErr('last_squad');
      var q = squadRow(a.p_id); if (!q) throw sqErr('squad_not_found'); q.is_archived = !!a.p_archived; return { data: null };
    },
    squad_set_retention: function (a) {
      if (!isOwner(a.p_squad)) throw sqErr('owner_only');
      if (a.p_months != null && !(Number.isInteger(Number(a.p_months)) && a.p_months >= 1 && a.p_months <= 60)) throw sqErr('bad_retention');
      squadRow(a.p_squad).retention_months = a.p_months == null ? null : Number(a.p_months); return { data: null };
    },
    squad_delete: function (a) {
      if (!isOwner(a.p_id)) throw sqErr('owner_only');
      var q = squadRow(a.p_id); cascadeDelete('squads', q); state.tables.squads = tbl('squads').filter(function (x) { return x !== q; }); return { data: null };
    },
    squad_summary: function (a) {
      if (!isIn(a.p_squad)) throw sqErr('forbidden'); rngCheck(a.p_from, a.p_to);
      return { data: billData(a.p_squad, ['week', 'month', 'range'].indexOf(a.p_kind) >= 0 ? a.p_kind : 'range', a.p_from, a.p_to) };
    },
    squad_save_bill: function (a) {
      if (!isIn(a.p_squad)) throw sqErr('forbidden');
      if (['week', 'month', 'range'].indexOf(a.p_kind) < 0) throw sqErr('bad_kind');
      rngCheck(a.p_from, a.p_to);
      if (!String(a.p_title == null ? '' : a.p_title).trim()) throw sqErr('bad_name');
      var b = { id: nextId('squad_bills'), squad_id: a.p_squad, title: String(a.p_title).trim().slice(0, 120), kind: a.p_kind, from_date: a.p_from, to_date: a.p_to, is_final: false, data: billData(a.p_squad, a.p_kind, a.p_from, a.p_to), created_by: sqLow(LOCAL_EMAIL), created_at: new Date().toISOString() };
      tbl('squad_bills').push(b); return { data: b.id };
    },
    squad_delete_bill: function (a) {
      var b = tbl('squad_bills').find(function (x) { return same(x.id, a.p_id); }); if (!b) throw sqErr('not_found');
      if (!(isOwner(b.squad_id) || (isIn(b.squad_id) && sqLow(b.created_by) === sqLow(LOCAL_EMAIL)))) throw sqErr('owner_only');
      if (tbl('squad_months').some(function (m) { return same(m.bill_id, a.p_id); })) throw sqErr('bill_is_month_close');
      state.tables.squad_bills = tbl('squad_bills').filter(function (x) { return x !== b; }); return { data: null };
    },
    squad_close_month: function (a) {
      var sid = a.p_squad, month = a.p_month, carry = a.p_carry == null ? true : !!a.p_carry;
      if (!isOwner(sid)) throw sqErr('owner_only');
      if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw sqErr('bad_month');
      var from = month + '-01', to = lastDay(month);
      if (from > today()) throw sqErr('future_month');
      if (isClosed(sid, month)) throw sqErr('already_closed');
      var data = billData(sid, 'month', from, to), carried = [];
      if (carry) {
        var net = {}, ids = []; data.people.forEach(function (p) { net[p.id] = p.net; ids.push(p.id); });
        ids.sort();
        for (var n = 1; n <= 300; n++) {
          var c = null, d = null;
          ids.forEach(function (k) { if (net[k] > 0.004 && (c === null || net[k] > net[c])) c = k; if (net[k] < -0.004 && (d === null || net[k] < net[d])) d = k; });
          if (c === null || d === null) break;
          var pay = r2(Math.min(net[c], -net[d])); if (pay <= 0) break;
          tbl('prev_balances').push({ id: nextId('prev_balances'), squad_id: sid, from_member: d, to_member: c, amount: pay, month: month, source: 'close', created_by: sqLow(LOCAL_EMAIL), created_at: new Date().toISOString() });
          net[d] = r2(net[d] + pay); net[c] = r2(net[c] - pay);
          carried.push({ from: d, to: c, amount: pay });
        }
      }
      data.carry = carried; data.note = (a.p_note && String(a.p_note).trim()) || null;
      var b = { id: nextId('squad_bills'), squad_id: sid, title: 'Month close ' + month, kind: 'month', from_date: from, to_date: to, is_final: true, data: data, created_by: sqLow(LOCAL_EMAIL), created_at: new Date().toISOString() };
      tbl('squad_bills').push(b);
      tbl('squad_months').push({ squad_id: sid, month: month, closed_at: new Date().toISOString(), closed_by: sqLow(LOCAL_EMAIL), bill_id: b.id });
      return { data: b.id };
    },
    squad_reopen_month: function (a) {
      if (!isOwner(a.p_squad)) throw sqErr('owner_only');
      var m = tbl('squad_months').find(function (x) { return same(x.squad_id, a.p_squad) && x.month === a.p_month; }); if (!m) throw sqErr('not_closed');
      if (tbl('squad_months').some(function (x) { return same(x.squad_id, a.p_squad) && x.month > a.p_month; })) throw sqErr('later_month_closed');
      state.tables.prev_balances = tbl('prev_balances').filter(function (r) { return !(same(r.squad_id, a.p_squad) && r.month === a.p_month && r.source === 'close'); });
      state.tables.squad_months = tbl('squad_months').filter(function (x) { return x !== m; });
      var b = tbl('squad_bills').find(function (x) { return same(x.id, m.bill_id); });
      if (b) { b.is_final = false; if (!/\(reopened\)$/.test(b.title)) b.title += ' (reopened)'; }
      return { data: null };
    },
    squad_purge: function (a) { if (!isOwner(a.p_squad)) throw sqErr('owner_only'); return { data: purgeInternal(a.p_squad, a.p_before, true) }; },
    squad_run_retention: function () { var n = tbl('squads').filter(function (q) { return q.retention_months != null; }).length; sqRetention(); return { data: n }; }
  };

  // ── filters ──────────────────────────────────────────────────────────────────
  function likeRe(p) {
    var out = '', s = String(p == null ? '' : p);
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '\\' && i + 1 < s.length) { out += s[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
      else if (ch === '%') out += '.*'; else if (ch === '_') out += '.';
      else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp('^' + out + '$', 'i');
  }
  function cmp(a, b) { var na = Number(a), nb = Number(b); if (a !== '' && b !== '' && !isNaN(na) && !isNaN(nb) && typeof a !== 'object') return na < nb ? -1 : na > nb ? 1 : 0; a = String(a); b = String(b); return a < b ? -1 : a > b ? 1 : 0; }
  var OPS = {
    eq: function (v, x) { return v !== null && v !== undefined && String(v) === String(x); },
    neq: function (v, x) { return String(v) !== String(x); },
    gt: function (v, x) { return v != null && cmp(v, x) > 0; }, gte: function (v, x) { return v != null && cmp(v, x) >= 0; },
    lt: function (v, x) { return v != null && cmp(v, x) < 0; }, lte: function (v, x) { return v != null && cmp(v, x) <= 0; },
    in: function (v, x) { return (x || []).some(function (y) { return String(y) === String(v); }); },
    ilike: function (v, x) { return v != null && likeRe(x).test(String(v)); },
    like: function (v, x) { return v != null && likeRe(x).test(String(v)); },
    is: function (v, x) { return x === null ? (v === null || v === undefined) : v === x; },
    contains: function (v, x) { return Array.isArray(v) && (x || []).every(function (y) { return v.some(function (z) { return String(z) === String(y); }); }); }
  };

  // ── query builder ────────────────────────────────────────────────────────────
  function Q(table) { this.t = table; this.op = 'select'; this.f = []; this.p = null; this.ord = []; this.lim = null; this.mode = 'many'; this.ret = false; this.conf = null; this.cnt = false; this.head = false; this.ign = false; }
  ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'ilike', 'like', 'is', 'contains'].forEach(function (o) { Q.prototype[o] = function (c, v) { this.f.push([o, c, v]); return this; }; });
  Q.prototype.not = function (c, o, v) { this.f.push(['not', c, [o, v]]); return this; };
  Q.prototype.match = function (obj) { var s = this; Object.keys(obj || {}).forEach(function (k) { s.f.push(['eq', k, obj[k]]); }); return this; };
  Q.prototype.filter = function (c, o, v) { this.f.push([o === 'in' ? 'in' : o, c, v]); return this; };
  Q.prototype.select = function (cols, o) { if (this.op === 'select') { this.cnt = !!(o && o.count); this.head = !!(o && o.head); } else this.ret = true; return this; };
  Q.prototype.insert = function (p, o) { this.op = 'insert'; this.p = p; this.ign = !!(o && o.ignoreDuplicates); return this; };
  Q.prototype.update = function (p) { this.op = 'update'; this.p = p; return this; };
  Q.prototype.delete = function () { this.op = 'delete'; return this; };
  Q.prototype.upsert = function (p, o) { this.op = 'upsert'; this.p = p; this.conf = o && o.onConflict ? String(o.onConflict).split(',').map(function (s) { return s.trim(); }) : null; this.ign = !!(o && o.ignoreDuplicates); return this; };
  Q.prototype.order = function (c, o) { this.ord.push([c, !(o && o.ascending === false)]); return this; };
  Q.prototype.limit = function (n) { this.lim = n; return this; };
  Q.prototype.range = function (a, b) { this.off = a; this.lim = b - a + 1; return this; };
  Q.prototype.single = function () { this.mode = 'single'; return this; };
  Q.prototype.maybeSingle = function () { this.mode = 'maybe'; return this; };
  Q.prototype.then = function (a, b) { return this.run().then(a, b); };
  Q.prototype.catch = function (b) { return this.run().catch(b); };
  Q.prototype.match_ = function (r) {
    return this.f.every(function (f) {
      var v = r[f[1]];
      if (f[0] === 'not') return !OPS[f[2][0]](v, f[2][1]);
      return OPS[f[0]] ? OPS[f[0]](v, f[2]) : true;
    });
  };
  Q.prototype.shape = function (rows) {
    if (this.mode === 'single') { if (rows.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } }; return { data: rows[0], error: null }; }
    if (this.mode === 'maybe') return { data: rows[0] || null, error: null };
    return { data: rows, error: null };
  };
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  Q.prototype.run = async function () {
    await init(); var self = this, t = this.t, rows = tbl(t), out;
    var snap = (GUARDED[t] && this.op !== 'select') ? JSON.stringify(rows) : null;   // a refused statement changes nothing (like a database transaction)
    try {
      if (this.op === 'select') {
        out = rows.filter(function (r) { return self.match_(r); });
        var total = out.length;
        this.ord.slice().reverse().forEach(function (o) { out.sort(function (a, b) { var x = a[o[0]], y = b[o[0]]; if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return cmp(x, y) * (o[1] ? 1 : -1); }); });
        if (this.off) out = out.slice(this.off); if (this.lim != null) out = out.slice(0, this.lim);
        var res = this.head ? { data: null, error: null } : this.shape(clone(out));
        if (this.cnt) res.count = total; return res;
      }
      if (this.op === 'insert' || this.op === 'upsert') {
        var arr = Array.isArray(this.p) ? this.p : [this.p], made = [];
        for (var i = 0; i < arr.length; i++) {
          var row = prepare(t, arr[i], true), dup = findDup(t, row, null);
          if (!dup && this.conf) dup = rows.find(function (r) { return self.conf.every(function (k) { return low(r[k]) === low(row[k]); }); });
          if (dup) {
            if (this.op === 'upsert' && !this.ign) { Object.assign(dup, arr[i]); made.push(dup); continue; }
            if (this.ign) continue;
            return { data: null, error: dupErr(t) };
          }
          if (GUARDED[t]) guardRow(t, 'insert', row, null);
          rows.push(row); made.push(row);
        }
        await writeStore();
        return this.ret ? this.shape(clone(made)) : { data: null, error: null };
      }
      if (this.op === 'update') {
        var hit = rows.filter(function (r) { return self.match_(r); });
        if (GUARDED[t]) { var upd = hit.map(function (r) { return guardRow(t, 'update', Object.assign({}, r, self.p), r); }); hit.forEach(function (r, i) { Object.assign(r, upd[i]); }); }
        hit.forEach(function (r) { if (!GUARDED[t]) Object.assign(r, self.p); if (/^(bill_expenses|bill_payee_entries|expenses)$/.test(t) && self.p.date && !self.p.month) r.month = monthOf(self.p.date); });
        await writeStore();
        return this.ret ? this.shape(clone(hit)) : { data: null, error: null };
      }
      if (this.op === 'delete') {
        var gone = rows.filter(function (r) { return self.match_(r); });
        if (GUARDED[t]) gone.forEach(function (r) { guardRow(t, 'delete', null, r); });
        gone.forEach(function (r) { cascadeDelete(t, r); });
        state.tables[t] = tbl(t).filter(function (r) { return gone.indexOf(r) < 0; });
        await writeStore();
        return this.ret ? this.shape(clone(gone)) : { data: null, error: null };
      }
    } catch (e) { if (snap) state.tables[t] = JSON.parse(snap); return { data: null, error: { message: String(e && e.message || e), code: e && e.code } }; }
    return { data: null, error: { message: 'unsupported' } };
  };

  // ── RPC (server functions re-implemented locally) ────────────────────────────
  async function hist(src, owner, party, amount, type, note, created, reason) {
    tbl('bill_deleted_history').push({ id: nextId('bill_deleted_history'), source: src, owner_email: owner, party_email: party || null, amount: amount, entry_type: type || null, note: note || null, original_created_at: created || null, deleted_at: new Date().toISOString(), deleted_by_email: LOCAL_EMAIL, reason: reason });
  }
  function needReason(r) { return !r || !String(r).trim(); }
  var RPC = {
    ifx_bulk_import: function (a) {
      var kind = a.p_kind, owner = a.p_owner, rows = a.p_rows || [];
      var map = { bill_expenses: 'bill_expenses', bill_owed: 'bill_owed', bill_payee_entries: 'bill_payee_entries' };
      if (!map[kind]) return { error: { message: 'unsupported_kind' } };
      rows.forEach(function (x) { var r = prepare(kind, Object.assign({ user_email: owner }, x), true); if (kind === 'bill_payee_entries') r.created_by_email = LOCAL_EMAIL; tbl(kind).push(r); });
      return { data: { ok: true, inserted: rows.length } };
    },
    delete_owed_entry: function (a) { return delOne('bill_owed', a.p_id, a.p_reason, function (r) { hist('owed', r.user_email, null, r.amount, null, r.note, r.created_at, a.p_reason); }); },
    delete_settlement_entry: function (a) { return delOne('bill_settlements', a.p_id, a.p_reason, function (r) { hist('settlement', r.user_email, null, r.amount, null, r.month, r.created_at, a.p_reason); }); },
    delete_payee_entry: function (a) {
      return delOne('bill_payee_entries', a.p_entry_id, a.p_reason, function (r) {
        var p = tbl('bill_payees').find(function (x) { return x.id === r.payee_id; }) || {};
        hist('payee_entry', r.user_email, p.party_email, r.amount, r.entry_type, r.note, r.date, a.p_reason);
      });
    },
    delete_payee_with_reason: function (a) {
      var p = tbl('bill_payees').find(function (x) { return x.id === a.p_payee_id; });
      if (!p) return { data: { ok: false, error: 'not_found' } }; if (needReason(a.p_reason)) return { data: { ok: false, error: 'reason_required' } };
      var es = tbl('bill_payee_entries').filter(function (e) { return e.payee_id === p.id; });
      es.forEach(function (r) { hist('payee_entry', r.user_email, p.party_email, r.amount, r.entry_type, r.note, r.date, a.p_reason); });
      cascadeDelete('bill_payees', p); state.tables.bill_payees = tbl('bill_payees').filter(function (x) { return x !== p; });
      return { data: { ok: true, archived: es.length } };
    },
    register_device: function () { return { data: null }; }, unregister_device: function () { return { data: null }; }
  };
  Object.keys(SQ).forEach(function (k) { RPC[k] = SQ[k]; });
  function delOne(table, id, reason, archive) {
    var r = tbl(table).find(function (x) { return String(x.id) === String(id); });
    if (!r) return { data: { ok: false, error: 'not_found' } };
    if (needReason(reason)) return { data: { ok: false, error: 'reason_required' } };
    archive(r); state.tables[table] = tbl(table).filter(function (x) { return x !== r; });
    return { data: { ok: true } };
  }

  // ── client ───────────────────────────────────────────────────────────────────
  var session = function () { var exp = Math.floor(Date.now() / 1000) + 86400 * 365; return { access_token: 'local', refresh_token: 'local', token_type: 'bearer', expires_in: 31536000, expires_at: exp, user: { id: 'local-user', email: LOCAL_EMAIL, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } }; };
  var auth = {
    getSession: async function () { await init(); return { data: { session: session() }, error: null }; },
    refreshSession: async function () { await init(); return { data: { session: session(), user: session().user }, error: null }; },
    getUser: async function () { return { data: { user: session().user }, error: null }; },
    signInWithOtp: async function () { return { data: {}, error: null }; },
    verifyOtp: async function () { return { data: { session: session(), user: session().user }, error: null }; },
    signOut: async function () { return { error: null }; },
    onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; }
  };
  var blobs = {};
  var storage = {
    from: function (bucket) {
      return {
        upload: async function (path, blob) {
          var url = await new Promise(function (res) { var f = new FileReader(); f.onload = function () { res(f.result); }; f.readAsDataURL(blob); });
          await init(); var k = bucket + '/' + path; (state.blobs = state.blobs || {})[k] = url; await writeStore(); blobs[k] = url; return { data: { path: path }, error: null };
        },
        getPublicUrl: function (path) { var k = bucket + '/' + path; return { data: { publicUrl: blobs[k] || (state && state.blobs && state.blobs[k]) || '' } }; },
        remove: async function (paths) { await init(); (paths || []).forEach(function (p) { if (state.blobs) delete state.blobs[bucket + '/' + p]; }); await writeStore(); return { data: [], error: null }; }
      };
    }
  };
  var client = {
    from: function (t) { return new Q(t); },
    rpc: async function (name, args) {
      await init(); var f = RPC[name]; if (!f) return { data: null, error: { message: 'function ' + name + ' is not available in the standalone app' } };
      var snap = SQ[name] ? JSON.stringify(state) : null, r;      // squad functions are all-or-nothing, like in the cloud
      try { r = f(args || {}); }
      catch (e) { if (snap) state = JSON.parse(snap); return { data: null, error: { message: String(e && e.message || e), code: e && e.code } }; }
      finally { FLAG.purge = false; FLAG.close = false; }
      await writeStore(); return r.error ? { data: null, error: r.error } : { data: r.data === undefined ? null : r.data, error: null };
    },
    auth: auth, storage: storage,
    channel: function () { var c = { on: function () { return c; }, subscribe: function () { return c; }, unsubscribe: function () {} }; return c; },
    removeChannel: function () {},
    functions: { invoke: async function () { return { data: null, error: { message: 'Email reports need the internet and the cloud edition.' } }; } }
  };
  W.__IFX_SUPABASE_LIB = W.supabase;   // v15.0: keep the real library — Squad Split can open a second, server-backed client for a shared squad
  W.supabase = { createClient: function () { return client; } };

  // ── backup / restore API ─────────────────────────────────────────────────────
  var NOTE = 'Everything the app stores on this device. Keep this file safe — it contains all your money records.';
  W.IFX_LOCAL = {
    email: LOCAL_EMAIL, ready: init,
    exportAll: async function () {
      await init();
      var out = { format: FORMAT, version: VERSION, app: 'iFiNeX', exported_at: new Date().toISOString(), note: NOTE, counts: {}, tables: clone(state.tables), blobs: clone(state.blobs || {}), settings: {} };
      Object.keys(out.tables).forEach(function (k) { out.counts[k] = out.tables[k].length; });
      try { Object.keys(localStorage).forEach(function (k) { if (/^ifx_(theme|bg|appearance)|^ifx_keep_/.test(k) && !/^ifx_(prof|sqcache)_/.test(k)) out.settings[k] = localStorage.getItem(k); }); } catch (e) {}
      return out;
    },
    validate: function (o) {
      if (!o || o.format !== FORMAT || !o.tables || typeof o.tables !== 'object') return 'This is not an iFiNeX standalone backup file.';
      if (o.version > VERSION) return 'This backup was made by a newer version of the app. Update the app first.';
      var bad = Object.keys(o.tables).find(function (k) { return !Array.isArray(o.tables[k]); });
      return bad ? 'Backup file is damaged (table "' + bad + '").' : null;
    },
    importAll: async function (o) {
      var err = this.validate(o); if (err) throw new Error(err);
      await init();
      var keepMe = state.tables.app_users;
      state = { format: FORMAT, version: VERSION, created: new Date().toISOString(), seq: 1000, tables: clone(o.tables), blobs: clone(o.blobs || {}) };
      if (!state.tables.app_users || !state.tables.app_users.length) state.tables.app_users = keepMe;
      // the local login is always this device's user — keep every record under it
      state.tables.app_users.forEach(function (u) { if (u.is_admin) u.email = LOCAL_EMAIL; });
      state.tables.members_config = (state.tables.members_config || []).map(function (m) { return m.is_admin ? Object.assign({}, m, { email: LOCAL_EMAIL }) : m; });
      Object.keys(state.tables).forEach(function (k) { state.tables[k].forEach(function (r) { if (typeof r.id === 'number' && r.id > state.seq) state.seq = r.id; }); });
      migrate();           // v14.6: an older backup (no squads yet) is upgraded on the way in
      await writeStore();
      try { Object.keys(o.settings || {}).forEach(function (k) { localStorage.setItem(k, o.settings[k]); }); } catch (e) {}
      try { Object.keys(localStorage).forEach(function (k) { if (/^ifx_(prof|sqcache)_/.test(k)) localStorage.removeItem(k); }); } catch (e) {}
      var c = {}; Object.keys(state.tables).forEach(function (k) { c[k] = state.tables[k].length; }); return c;
    },
    wipe: async function () {
      await init(); var me = state.tables.app_users, mc = state.tables.members_config;
      state = fresh(); state.tables.app_users[0].name = (me && me[0] && me[0].name) || 'Me'; await writeStore();
      try { Object.keys(localStorage).forEach(function (k) { if (/^ifx_(prof|sqcache)_/.test(k)) localStorage.removeItem(k); }); localStorage.removeItem('sq_members_v2'); } catch (e) {}
    },
    counts: async function () { await init(); var c = {}; Object.keys(state.tables).forEach(function (k) { c[k] = state.tables[k].length; }); return c; },
    lastBackup: function () { try { return localStorage.getItem('ifx_sa_lastbackup') || ''; } catch (e) { return ''; } }
  };
  init();
})();
