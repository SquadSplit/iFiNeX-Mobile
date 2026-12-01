/* ============================================================================
   iFiNeX v14.6 — SQUAD SPLIT: shares, period bills, breakdowns, month close, retention
   Loaded by squad.html (and the demo / standalone copies). Reads the page globals expenses, prevBals, settlements, MEMBERS,
   viewMonth, SQ_MONTHS, SQ_BILLS, ACTIVE_SQUAD, sb, currentUser (declared with let/const in squad.html, so they are read through g()).
   Public:  ifxSqShare(e, personId)   ·  sqBill.render()  ·  sqBill.openBreakdown(tab)  ·  sqBill.openBill()
   The numbers MUST equal the database function sq_bill_data (tests/test_parity.py checks it):
     share  = amount ÷ people             (equal split)
            = amount × weight ÷ Σweights  (weighted split, e.g. days present)
     net    = paid − share (+ carried-in balance + settlements, month bills only)
     TO PAY = share − paid  (shown with the carried balance for a month:  to pay = −net)
   ============================================================================ */
(function () {
  'use strict';
  var W = window, D = document;
  var g = function (fn, d) { try { var v = fn(); return v === undefined ? d : v; } catch (e) { return d; } };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var p2 = function (n) { return String(n).padStart(2, '0'); };
  var DH = '<span class="dhs"><svg viewBox="0 0 100 120" xmlns="http://www.w3.org/2000/svg"><path d="M5,5 L5,115 L45,115 C80,115 100,90 100,60 C100,30 80,5 45,5 Z M20,20 L43,20 C68,20 82,35 82,60 C82,85 68,100 43,100 L20,100 Z"/><rect x="0" y="42" width="72" height="10" rx="2"/><rect x="0" y="62" width="72" height="10" rx="2"/></svg></span>';
  var r2 = function (n) { n = Number(n) || 0; var s = n < 0 ? -1 : 1; return s * Math.round(Math.abs(n) * 100 + 1e-9) / 100; };
  var fmt = function (n) { return r2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var money = function (n) { return DH + fmt(n); };
  var ymd = function (d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  var parse = function (s) { var a = String(s).split('-').map(Number); return new Date(a[0], a[1] - 1, a[2] || 1, 12); };
  var lastDay = function (mo) { var a = mo.split('-').map(Number); return new Date(a[0], a[1], 0).getDate(); };
  var shiftMonth = function (mo, d) { var a = mo.split('-').map(Number), x = new Date(a[0], a[1] - 1 + d, 1); return x.getFullYear() + '-' + p2(x.getMonth() + 1); };
  var monthLabel = function (mo) { var a = mo.split('-').map(Number); return new Date(a[0], a[1] - 1, 1).toLocaleString('en', { month: 'long', year: 'numeric' }); };
  var dayLabel = function (d) { return parse(d).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' }); };
  var weekStart = function (s) { var d = parse(s), k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return ymd(d); };
  var addDays = function (s, n) { var d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
  var toast = function (m) { try { if (W.showToast) return W.showToast(m); } catch (e) { } try { alert(m); } catch (e2) { } };
  var CAT = function (c) { return g(function () { return CAT_ICONS[c]; }, '') || '📦'; };

  /* ---------- the maths (same as the database) ---------- */
  function wOf(e, id) { var w = e.split_weights && e.split_weights[id]; w = Number(w); return isFinite(w) && w > 0 ? w : 0; }
  function shareOf(e, id) {
    var sp = e.split_between || []; if (sp.indexOf(id) < 0) return 0;
    var amt = Number(e.amount) || 0;
    if (e.split_mode === 'weights' && e.split_weights) { var tot = 0; sp.forEach(function (x) { tot += wOf(e, x); }); return tot > 0 ? amt * wOf(e, id) / tot : 0; }
    return amt / sp.length;
  }
  W.ifxSqShare = shareOf;

  /* A period of the open squad -> one model that every screen / export uses.
     kind 'month' also carries last month's balance and the settlements of that month (like the database). */
  function period(kind, from, to) {
    var E = g(function () { return expenses; }, []), PB = g(function () { return prevBals; }, []), ST = g(function () { return settlements; }, []), M = g(function () { return MEMBERS; }, []);
    var exps = E.filter(function (e) { return e.date >= from && e.date <= to; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.id).localeCompare(String(b.id), undefined, { numeric: true }); });
    var full = kind === 'month', mo = from.slice(0, 7), pm = shiftMonth(mo, -1);
    var P = {}; M.forEach(function (m) { P[m.id] = { id: m.id, key: m.name, name: m.name, emoji: m.emoji, color: m.color, paid: 0, share: 0, prev: 0, settled: 0 }; });
    var days = {}, total = 0, cats = {};
    exps.forEach(function (e) {
      var amt = Number(e.amount) || 0; total += amt;
      if (P[e.paid_by]) P[e.paid_by].paid += amt;
      var d = days[e.date] || (days[e.date] = { date: e.date, total: 0, items: [] });
      d.total += amt;
      var shares = (e.split_between || []).map(function (id) { var s = shareOf(e, id); if (P[id]) P[id].share += s; return { id: id, name: P[id] ? P[id].name : id, share: s, w: e.split_mode === 'weights' ? wOf(e, id) : null }; });
      d.items.push({ id: e.id, name: e.name, category: e.category, amount: amt, paid_by: P[e.paid_by] ? P[e.paid_by].name : e.paid_by, fixed: !!e.is_fixed, mode: e.split_mode || 'equal', note: e.note || '', shares: shares });
      var c = cats[e.category || 'other'] || (cats[e.category || 'other'] = { category: e.category || 'other', total: 0, count: 0 }); c.total += amt; c.count++;
    });
    if (full) {
      PB.filter(function (b) { return b.month === pm; }).forEach(function (b) { if (P[b.from_member]) P[b.from_member].prev -= Number(b.amount); if (P[b.to_member]) P[b.to_member].prev += Number(b.amount); });
      ST.filter(function (s) { return s.month === mo; }).forEach(function (s) { if (P[s.from_member]) P[s.from_member].settled += Number(s.amount); if (P[s.to_member]) P[s.to_member].settled -= Number(s.amount); });
    }
    var people = M.map(function (m) { var p = P[m.id]; return { id: p.id, key: p.key, name: p.name, emoji: p.emoji, color: p.color, paid: r2(p.paid), share: r2(p.share), prev: r2(p.prev), settled: r2(p.settled), net: r2(p.paid - p.share + p.prev + p.settled) }; });
    return { kind: kind, from: from, to: to, total: r2(total), count: exps.length, people: people, days: Object.keys(days).sort().map(function (k) { days[k].total = r2(days[k].total); return days[k]; }), cats: Object.keys(cats).map(function (k) { cats[k].total = r2(cats[k].total); return cats[k]; }).sort(function (a, b) { return b.total - a.total; }), full: full };
  }
  /* a saved bill (database snapshot) -> the same model */
  function modelFromSnapshot(b) {
    var d = b.data || {}, people = (d.people || []).map(function (p) { return { id: p.id, key: p.name, name: p.name, paid: Number(p.paid), share: Number(p.share), prev: Number(p.prev), settled: Number(p.settled), net: Number(p.net) }; });
    var days = {}, cats = {};
    (d.lines || []).forEach(function (l) {
      var amt = Number(l.amount) || 0, sp = l.split || [], wsum = 0; sp.forEach(function (s) { wsum += Number(s.w) || 0; });
      var x = days[l.date] || (days[l.date] = { date: l.date, total: 0, items: [] }); x.total += amt;
      x.items.push({ name: l.name, category: l.category, amount: amt, paid_by: l.paid_by, fixed: !!l.fixed, mode: l.mode, shares: sp.map(function (s) { return { name: s.name, w: s.w, share: l.mode === 'weights' && wsum > 0 ? amt * Number(s.w) / wsum : amt / (sp.length || 1) }; }) });
      var c = cats[l.category || 'other'] || (cats[l.category || 'other'] = { category: l.category || 'other', total: 0, count: 0 }); c.total += amt; c.count++;
    });
    return { kind: b.kind, from: b.from_date, to: b.to_date, total: Number(d.total) || 0, count: Number(d.count) || 0, people: people, days: Object.keys(days).sort().map(function (k) { return days[k]; }), cats: Object.keys(cats).map(function (k) { return cats[k]; }), full: b.kind === 'month', title: b.title, final: b.is_final, carry: d.carry || [], note: d.note, saved: true };
  }
  W.ifxSqPeriod = period;

  /* ---------- state ---------- */
  var S = { kind: 'month', anchor: null, from: null, to: null, tab: 'spend', open: {} };
  function today() { return ymd(new Date()); }
  function range() {
    if (S.kind === 'month') { var mo = g(function () { return viewMonth; }, today().slice(0, 7)); return { from: mo + '-01', to: mo + '-' + p2(lastDay(mo)) }; }
    if (S.kind === 'week') { var a = S.anchor || today(), f = weekStart(a); return { from: f, to: addDays(f, 6) }; }
    var f2 = S.from || today().slice(0, 8) + '01', t2 = S.to || today(); if (t2 < f2) t2 = f2; return { from: f2, to: t2 };
  }
  function cur() { var r = range(); return period(S.kind, r.from, r.to); }
  function title(m) { var sq = g(function () { return sqById(ACTIVE_SQUAD); }, null), n = sq ? sq.name : 'Squad'; return n + ' · ' + (m.kind === 'month' ? monthLabel(m.from.slice(0, 7)) : m.kind === 'week' ? 'Week ' + m.from + ' → ' + m.to : m.from + ' → ' + m.to); }
  function isClosed(mo) { return g(function () { return SQ_MONTHS; }, []).some(function (x) { return x.month === mo; }); }
  function isOwner() { return !!g(function () { return currentUser.isAdmin; }, false); }
  function legacy() { return !!g(function () { return SQUAD_LEGACY; }, false) || !g(function () { return ACTIVE_SQUAD; }, null); }
  W.sqIsClosed = isClosed;

  /* ---------- styles ---------- */
  var css = D.createElement('style');
  css.textContent = '.sqb-mini{padding:6px 10px;border-radius:9px;border:1px solid var(--border);background:var(--card2);color:var(--text);font-size:.72rem;font-weight:800;cursor:pointer}.sqb-seg{display:flex;gap:6px;margin:6px 0 10px}.sqb-seg button{flex:1;padding:9px 6px;border-radius:12px;border:1px solid var(--border);background:var(--card2);color:var(--text);font-weight:800;font-size:.8rem;cursor:pointer}.sqb-seg button.on{background:linear-gradient(135deg,#4d96ff,#b06aff);color:#fff;border-color:transparent}' +
    '.sqb-kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0}.sqb-kpi{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:10px;text-align:center}.sqb-kpi b{display:block;font-size:1rem}.sqb-kpi span{font-size:.65rem;color:var(--muted)}' +
    '.sqb-btn{display:block;width:100%;padding:12px;border-radius:13px;border:none;font-weight:800;font-size:.9rem;cursor:pointer;margin:6px 0;color:#fff;background:linear-gradient(135deg,#4d96ff,#b06aff)}.sqb-btn.alt{background:var(--card2);color:var(--text);border:1px solid var(--border)}.sqb-btn.warn{background:rgba(255,107,107,.15);color:var(--red,#ff6b6b);border:1px solid rgba(255,107,107,.4)}.sqb-row{display:flex;gap:8px}.sqb-row>*{flex:1}' +
    '.sqb-ov{position:fixed;inset:0;z-index:320;background:rgba(0,0,0,.82);overflow-y:auto;backdrop-filter:blur(4px)}.sqb-box{max-width:560px;margin:14px auto;background:var(--card);border:1px solid var(--border);border-radius:20px;padding:16px}' +
    '.sqb-h{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}.sqb-h b{font-size:1rem}.sqb-x{border:none;background:var(--card2);color:var(--text);border-radius:10px;padding:6px 12px;font-weight:800;cursor:pointer}' +
    '.sqb-tabs{display:flex;gap:4px;margin-bottom:10px}.sqb-tabs button{flex:1;padding:8px 4px;border-radius:10px;border:1px solid var(--border);background:var(--card2);color:var(--text);font-size:.72rem;font-weight:800;cursor:pointer}.sqb-tabs button.on{background:var(--accent4,#4d96ff);color:#fff}' +
    '.sqb-tbl{width:100%;border-collapse:collapse;font-size:.78rem}.sqb-tbl th{font-size:.62rem;color:var(--muted);text-transform:uppercase;text-align:right;padding:6px 4px;border-bottom:1px solid var(--border)}.sqb-tbl th:first-child,.sqb-tbl td:first-child{text-align:left}.sqb-tbl td{padding:8px 4px;border-bottom:1px solid var(--border);text-align:right;white-space:nowrap}.sqb-tbl tr.sqb-tot td{font-weight:900;border-top:2px solid var(--border)}.sqb-tbl .clk{cursor:pointer}' +
    '.sqb-pos{color:var(--red,#ff6b6b);font-weight:900}.sqb-neg{color:var(--green,#6bcb77);font-weight:900}.sqb-sub{font-size:.68rem;color:var(--muted)}' +
    '.sqb-it{display:flex;justify-content:space-between;gap:8px;padding:6px 0 6px 12px;border-bottom:1px dashed var(--border);font-size:.76rem}.sqb-card{background:var(--card2);border:1px solid var(--border);border-radius:12px;padding:10px;margin:6px 0}' +
    '.sqb-note{font-size:.72rem;color:var(--muted);line-height:1.5;margin:6px 0}.sqb-in{width:100%;padding:9px;border-radius:10px;border:1px solid var(--border);background:var(--card2);color:var(--text)}.sqb-wrap{overflow-x:auto}' +
    '@media print{body *{visibility:hidden}.sqb-box,.sqb-box *{visibility:visible}.sqb-box{position:absolute;left:0;top:0;width:100%;margin:0;border:none}.sqb-x,.sqb-noprint{display:none!important}}';
  D.head.appendChild(css);

  /* ---------- the Bill page ---------- */
  function navLabel(m) { return m.kind === 'month' ? monthLabel(m.from.slice(0, 7)) : m.kind === 'week' ? dayLabel(m.from) + ' – ' + dayLabel(m.to) : ''; }
  function render() {
    var el = D.getElementById('bill-body'); if (!el) return;
    var m = cur(), r = range(), heads = m.people.filter(function (p) { return p.share > 0 || p.paid > 0; }).length || 1;
    var closed = m.kind === 'month' && isClosed(m.from.slice(0, 7));
    var h = '<div class="sqb-seg">' + ['month', 'week', 'range'].map(function (k) { return '<button class="' + (S.kind === k ? 'on' : '') + '" onclick="sqBill.setKind(\'' + k + '\')">' + (k === 'month' ? '📅 Month' : k === 'week' ? '🗓️ Week' : '🎯 Custom') + '</button>'; }).join('') + '</div>';
    if (S.kind === 'range') {
      h += '<div class="sqb-row"><div><div class="sqb-sub">From</div><input class="sqb-in" type="date" id="sqb-from" value="' + esc(r.from) + '" onchange="sqBill.setRange()"></div><div><div class="sqb-sub">To</div><input class="sqb-in" type="date" id="sqb-to" value="' + esc(r.to) + '" onchange="sqBill.setRange()"></div></div>';
    } else {
      h += '<div class="month-bar"><button class="month-nav" onclick="sqBill.nav(-1)">‹</button><span>' + esc(navLabel(m)) + '</span><button class="month-nav" onclick="sqBill.nav(1)">›</button></div>';
    }
    if (closed) h += '<div class="info-box">🔒 This month is <b>closed</b> — its bill is saved and nothing can be added or changed. The owner can reopen it.</div>';
    h += '<div class="sqb-kpis"><div class="sqb-kpi"><b>' + money(m.total) + '</b><span>Total spend</span></div><div class="sqb-kpi"><b>' + esc(m.count) + '</b><span>Entries</span></div><div class="sqb-kpi"><b>' + money(m.total / heads) + '</b><span>Average / head</span></div></div>';
    h += '<button class="sqb-btn" onclick="sqBill.openBreakdown(\'spend\')">🔍 Breakdown — spend, shares &amp; who pays</button>';
    h += '<button class="sqb-btn alt" onclick="sqBill.openBill()">🧾 Generate bill (PDF · Excel · share)</button>';
    h += miniTable(m);
    h += monthPanel(m, closed);
    h += savedList();
    el.innerHTML = h;
  }
  function miniTable(m) {
    return '<div class="section-title" style="margin-top:14px;font-size:1rem">⚖️ Who pays what</div><div class="card sqb-wrap" style="padding:8px">' + personTable(m, false) + '</div>';
  }
  function personTable(m, clickable) {
    var due = function (p) { return r2(-(p.net)); };
    var cell = function (v) { v = r2(v); return '<td class="' + (v > 0 ? 'sqb-pos' : v < 0 ? 'sqb-neg' : '') + '">' + (v < 0 ? '−' : '') + money(Math.abs(v)) + '</td>'; };
    var hasCarry = m.full && m.people.some(function (p) { return p.prev || p.settled; });
    var t = '<table class="sqb-tbl"><thead><tr><th>Person</th><th>Spent</th><th>Share</th><th>To pay<br><span style="font-weight:600;text-transform:none">share − spent</span></th>' + (hasCarry ? '<th>Carry/paid</th><th>Final</th>' : '') + '</tr></thead><tbody>';
    var T = { paid: 0, share: 0, d: 0, c: 0, f: 0 };
    m.people.forEach(function (p) {
      var d = r2(p.share - p.paid), c = r2(-(p.prev + p.settled)), f = due(p);
      T.paid += p.paid; T.share += p.share; T.d += d; T.c += c; T.f += f;
      t += '<tr' + (clickable ? ' class="clk" onclick="sqBill.togglePerson(\'' + esc(String(p.key).replace(/[\\'"]/g, '')) + '\')"' : '') + '><td><b style="color:' + esc(p.color || 'inherit') + '">' + esc(p.emoji || '') + ' ' + esc(p.name) + '</b></td><td>' + money(p.paid) + '</td><td>' + money(p.share) + '</td>' + cell(d) + (hasCarry ? cell(c) + cell(f) : '') + '</tr>';
    });
    t += '<tr class="sqb-tot"><td>Total</td><td>' + money(T.paid) + '</td><td>' + money(T.share) + '</td>' + cell(T.d) + (hasCarry ? cell(T.c) + cell(T.f) : '') + '</tr></tbody></table>';
    t += '<div class="sqb-note">🔴 positive = this person <b>still has to pay</b> that amount · 🟢 negative = they <b>get back</b>. Share − spent, so someone who bought more than their share is repaid.</div>';
    return t;
  }

  function monthPanel(m, closed) {
    if (m.kind !== 'month') return '';
    var mo = m.from.slice(0, 7), owner = isOwner(), sq = g(function () { return sqById(ACTIVE_SQUAD); }, null);
    var rec = g(function () { return SQ_MONTHS; }, []).find(function (x) { return x.month === mo; });
    var h = '<div class="section-title" style="margin-top:14px;font-size:1rem">🗓️ Month — close, repeat, keep or delete</div><div class="card">';
    if (!owner) { h += '<div class="sqb-note">Only the squad owner can close a month or change how long data is kept. You can generate and download the bill any time.</div></div>'; return h; }
    if (!legacy()) {
      if (closed) {
        h += '<div class="sqb-note">🔒 Closed' + (rec && rec.closed_at ? ' on ' + esc(String(rec.closed_at).slice(0, 10)) : '') + '. The final bill is in “Saved bills”.</div><button class="sqb-btn warn" onclick="sqBill.reopen(\'' + mo + '\')">🔓 Reopen ' + esc(monthLabel(mo)) + '</button>';
      } else {
        h += '<label class="sqb-note" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="sqb-carry" checked> Carry what is still owed into next month</label><button class="sqb-btn" onclick="sqBill.close(\'' + mo + '\')">🔒 Close ' + esc(monthLabel(mo)) + ' &amp; save final bill</button>' +
          '<div class="sqb-note">Closing locks the month, saves the bill, and (if ticked) turns each person’s unpaid balance into next month’s “previous balance”.</div>';
      }
      h += '<button class="sqb-btn alt" onclick="sqBill.copyFixed()">📌 Copy repeating items (cook salary, gas…) from ' + esc(monthLabel(shiftMonth(mo, -1))) + '</button>';
      var ret = sq && sq.retention_months ? sq.retention_months : '';
      h += '<div class="sqb-note" style="margin-top:10px"><b>🧹 Old data</b> — keep it forever, or let closed months be deleted automatically. Saved bills are never deleted.</div>' +
        '<div class="sqb-row"><select class="sqb-in" id="sqb-ret">' + [['', 'Keep forever'], [1, 'Keep 1 month'], [3, 'Keep 3 months'], [6, 'Keep 6 months'], [12, 'Keep 12 months'], [24, 'Keep 24 months']].map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(ret) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select><button class="sqb-btn alt" style="margin:0" onclick="sqBill.setRetention()">Save</button></div>' +
        '<div class="sqb-row" style="margin-top:8px"><input class="sqb-in" type="month" id="sqb-purge" value="' + esc(shiftMonth(mo, -2)) + '"><button class="sqb-btn warn" style="margin:0" onclick="sqBill.purge()">🗑️ Delete older than…</button></div>' +
        '<div class="sqb-note">“Delete older than” removes entries and payments of CLOSED months before the chosen month. It refuses if an older month is still open.</div>';
    }
    return h + '</div>';
  }
  function savedList() {
    var L = g(function () { return SQ_BILLS; }, []); if (!L.length) return '';
    return '<div class="section-title" style="margin-top:14px;font-size:1rem">💾 Saved bills</div>' + L.slice().sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); }).map(function (b) {
      return '<div class="sqb-card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><div onclick="sqBill.openSaved(' + esc(b.id) + ')" style="cursor:pointer;flex:1"><b>' + (b.is_final ? '🔒 ' : '🧾 ') + esc(b.title) + '</b><div class="sqb-sub">' + esc(b.from_date) + ' → ' + esc(b.to_date) + ' · total ' + fmt(b.data && b.data.total) + '</div></div><button class="sqb-x" onclick="sqBill.delSaved(' + esc(b.id) + ')">🗑️</button></div></div>';
    }).join('');
  }

  /* ---------- actions on the page ---------- */
  function setKind(k) { S.kind = k; if (k === 'week' && !S.anchor) S.anchor = today(); if (k === 'range' && !S.from) { var r = { from: today().slice(0, 8) + '01', to: today() }; S.from = r.from; S.to = r.to; } render(); }
  function nav(d) {
    if (S.kind === 'month') { g(function () { changeMonth(d); }); render(); return; }
    S.anchor = addDays(weekStart(S.anchor || today()), 7 * d); render();
  }
  function setRange() { var f = D.getElementById('sqb-from'), t = D.getElementById('sqb-to'); if (f && f.value) S.from = f.value; if (t && t.value) S.to = t.value; if (S.to < S.from) S.to = S.from; render(); }

  async function rpc(name, args) {
    var s = g(function () { return sb; }, null); if (!s || g(function () { return isDemoMode; }, true)) throw new Error('This needs the live database or the standalone app.');
    var r = await s.rpc(name, args); if (r.error) throw r.error; return r.data;
  }
  async function reloadAll() { try { await loadAllData(); } catch (e) { } try { refresh(); } catch (e) { } render(); }
  async function close(mo) {
    var carry = !(D.getElementById('sqb-carry') && !D.getElementById('sqb-carry').checked);
    if (!confirm('Close ' + monthLabel(mo) + '?\nThe month is locked and the final bill is saved. You can reopen it later.')) return;
    try { await rpc('squad_close_month', { p_squad: g(function () { return ACTIVE_SQUAD; }), p_month: mo, p_carry: carry, p_note: null }); toast('🔒 ' + monthLabel(mo) + ' closed — final bill saved'); await reloadAll(); }
    catch (e) { alert(g(function () { return sqErrMsg(e); }, e.message)); }
  }
  async function reopen(mo) {
    if (!confirm('Reopen ' + monthLabel(mo) + '? The carried balances made when it was closed are removed.')) return;
    try { await rpc('squad_reopen_month', { p_squad: g(function () { return ACTIVE_SQUAD; }), p_month: mo }); toast('🔓 Reopened'); await reloadAll(); }
    catch (e) { alert(g(function () { return sqErrMsg(e); }, e.message)); }
  }
  async function setRetention() {
    var v = D.getElementById('sqb-ret').value;
    try { await rpc('squad_set_retention', { p_squad: g(function () { return ACTIVE_SQUAD; }), p_months: v === '' ? null : Number(v) }); var sq = g(function () { return sqById(ACTIVE_SQUAD); }); if (sq) sq.retention_months = v === '' ? null : Number(v); toast(v === '' ? '✅ Data is kept forever' : '✅ Closed months older than ' + v + ' will be deleted automatically'); render(); }
    catch (e) { alert(g(function () { return sqErrMsg(e); }, e.message)); }
  }
  async function purge() {
    var mo = D.getElementById('sqb-purge').value; if (!mo) return;
    if (!confirm('DELETE all entries and payments of closed months BEFORE ' + monthLabel(mo) + '?\nThis cannot be undone. Saved bills stay.')) return;
    try { var r = await rpc('squad_purge', { p_squad: g(function () { return ACTIVE_SQUAD; }), p_before: mo }); toast('🗑️ Deleted ' + ((r && r.expenses) || 0) + ' entries'); await reloadAll(); }
    catch (e) { alert(g(function () { return sqErrMsg(e); }, e.message)); }
  }
  async function copyFixed() {
    var mo = g(function () { return viewMonth; }), pm = shiftMonth(mo, -1);
    if (isClosed(mo)) return alert('🔒 This month is closed.');
    var src = g(function () { return expenses; }, []).filter(function (e) { return e.month === pm && e.is_fixed; });
    if (!src.length) return alert('No repeating items in ' + monthLabel(pm) + '.\nTick “📌 Repeats every month” when you add the cook salary, gas etc.');
    var have = g(function () { return expenses; }, []).filter(function (e) { return e.month === mo && e.is_fixed; }).map(function (e) { return e.name + '|' + e.amount; });
    var todo = src.filter(function (e) { return have.indexOf(e.name + '|' + e.amount) < 0; });
    if (!todo.length) return toast('Already copied.');
    if (!confirm('Copy ' + todo.length + ' repeating item(s) into ' + monthLabel(mo) + '?\n' + todo.map(function (e) { return '• ' + e.name + ' ' + fmt(e.amount); }).join('\n'))) return;
    var ld = lastDay(mo), rows = todo.map(function (e) { var dd = Math.min(Number(e.date.slice(8, 10)), ld); return { name: e.name, amount: e.amount, paid_by: e.paid_by, split_between: e.split_between, split_mode: e.split_mode || 'equal', split_weights: e.split_weights || null, is_fixed: true, note: e.note || null, category: e.category, date: mo + '-' + p2(dd), month: mo }; });
    try { var s = g(function () { return sb; }); var r = await s.from('expenses').insert(rows.map(function (x) { return g(function () { return sqScope(x); }, x); })).select(); if (r.error) throw r.error; toast('📌 Copied ' + rows.length + ' item(s)'); await reloadAll(); }
    catch (e) { alert(g(function () { return sqErrMsg(e); }, e.message)); }
  }
  async function delSaved(id) {
    if (!confirm('Delete this saved bill?')) return;
    try { await rpc('squad_delete_bill', { p_id: id }); await reloadAll(); toast('Deleted'); } catch (e) { alert(g(function () { return sqErrMsg(e); }, e.message)); }
  }

  /* ---------- overlays ---------- */
  function overlay(id, inner) {
    var o = D.getElementById(id); if (o) o.remove();
    o = D.createElement('div'); o.className = 'sqb-ov'; o.id = id; o.innerHTML = '<div class="sqb-box">' + inner + '</div>'; D.body.appendChild(o);
    o.addEventListener('click', function (ev) { if (ev.target === o) o.remove(); });
    return o;
  }
  var CUR = null;   // the model the open overlay shows
  function spendTab(m) {
    if (!m.days.length) return '<div class="sqb-note">No spend in this period.</div>';
    var h = '<div class="sqb-note">Tap a date to see the items. Newest at the bottom.</div><table class="sqb-tbl"><thead><tr><th>Date</th><th>Items</th><th>Total spend</th></tr></thead><tbody>';
    m.days.forEach(function (d) {
      var o = S.open['d' + d.date];
      h += '<tr class="clk" onclick="sqBill.toggle(\'d' + d.date + '\')"><td><b>' + (o ? '▾ ' : '▸ ') + esc(dayLabel(d.date)) + '</b></td><td>' + d.items.length + '</td><td>' + money(d.total) + '</td></tr>';
      if (o) h += '<tr><td colspan="3" style="padding:0 0 8px">' + d.items.map(function (i) { return '<div class="sqb-it"><span>' + esc(CAT(i.category)) + ' ' + esc(i.name) + (i.fixed ? ' 📌' : '') + '<br><span class="sqb-sub">paid by ' + esc(i.paid_by) + '</span></span><b>' + money(i.amount) + '</b></div>'; }).join('') + '</td></tr>';
    });
    return h + '<tr class="sqb-tot"><td>Total</td><td>' + m.count + '</td><td>' + money(m.total) + '</td></tr></tbody></table>';
  }
  function sharesTab(m) {
    var ppl = m.people.filter(function (p) { return p.share > 0; });
    if (!m.days.length) return '<div class="sqb-note">No spend in this period.</div>';
    var tot = {}, h = '<div class="sqb-note">What each person’s share of each day’s spend was. Tap a date to see which items made it up.</div><div class="sqb-wrap"><table class="sqb-tbl"><thead><tr><th>Date</th>' + ppl.map(function (p) { return '<th>' + esc(p.emoji || '') + ' ' + esc(p.name) + '</th>'; }).join('') + '<th>Day</th></tr></thead><tbody>';
    m.days.forEach(function (d) {
      var row = {}; d.items.forEach(function (i) { i.shares.forEach(function (s) { row[s.name] = (row[s.name] || 0) + s.share; }); });
      var o = S.open['s' + d.date];
      h += '<tr class="clk" onclick="sqBill.toggle(\'s' + d.date + '\')"><td><b>' + (o ? '▾ ' : '▸ ') + esc(dayLabel(d.date)) + '</b></td>' + ppl.map(function (p) { var v = row[p.key] || 0; tot[p.key] = (tot[p.key] || 0) + v; return '<td style="' + (v ? '' : 'color:var(--muted)') + '">' + (v ? fmt(v) : '—') + '</td>'; }).join('') + '<td><b>' + fmt(d.total) + '</b></td></tr>';
      if (o) h += '<tr><td colspan="' + (ppl.length + 2) + '" style="padding:0 0 8px">' + d.items.map(function (i) { return '<div class="sqb-it" style="flex-direction:column"><span>' + esc(CAT(i.category)) + ' <b>' + esc(i.name) + '</b> ' + money(i.amount) + ' <span class="sqb-sub">· ' + (i.mode === 'weights' ? 'by days/weights' : 'equal ÷' + i.shares.length) + '</span></span><span class="sqb-sub">' + i.shares.map(function (s) { return esc(s.name) + (s.w ? ' (' + s.w + ')' : '') + ' ' + fmt(s.share); }).join(' · ') + '</span></div>'; }).join('') + '</td></tr>';
    });
    h += '<tr class="sqb-tot"><td>Total share</td>' + ppl.map(function (p) { return '<td>' + fmt(tot[p.key] || 0) + '</td>'; }).join('') + '<td>' + fmt(m.total) + '</td></tr></tbody></table></div>';
    return h;
  }
  function peopleTab(m) {
    var h = '<div class="sqb-wrap">' + personTable(m, true) + '</div><div class="sqb-note">Tap a person to see their share date by date.</div>';
    m.people.forEach(function (p) {
      if (!S.open['p' + p.key]) return;
      var rows = ''; m.days.forEach(function (d) { d.items.forEach(function (i) { var s = i.shares.find(function (x) { return x.name === p.key; }), paid = i.paid_by === p.key; if (!s && !paid) return; rows += '<div class="sqb-it"><span>' + esc(d.date.slice(5)) + ' · ' + esc(i.name) + '<br><span class="sqb-sub">' + (paid ? 'paid ' + fmt(i.amount) : '') + (paid && s ? ' · ' : '') + (s ? 'share ' + fmt(s.share) + (s.w ? ' (' + s.w + ')' : '') : '') + '</span></span><b>' + (s ? fmt(s.share) : '—') + '</b></div>'; }); });
      h += '<div class="sqb-card"><b>' + esc(p.emoji || '') + ' ' + esc(p.name) + '</b> — share ' + money(p.share) + ' · spent ' + money(p.paid) + ' · to pay ' + money(r2(p.share - p.paid)) + (rows || '<div class="sqb-sub">No entries.</div>') + '</div>';
    });
    return h;
  }
  function breakdownHtml() {
    var m = CUR, tabs = [['spend', '💰 Total spend'], ['shares', '👥 Shares by date'], ['people', '⚖️ Who pays']];
    return '<div class="sqb-h"><b>🔍 ' + esc(m.title || title(m)) + '</b><button class="sqb-x" onclick="document.getElementById(\'sqb-bd\').remove()">✕</button></div>' +
      '<div class="sqb-tabs">' + tabs.map(function (t) { return '<button class="' + (S.tab === t[0] ? 'on' : '') + '" onclick="sqBill.tab(\'' + t[0] + '\')">' + t[1] + '</button>'; }).join('') + '</div>' +
      (S.tab === 'spend' ? spendTab(m) : S.tab === 'shares' ? sharesTab(m) : peopleTab(m)) +
      '<button class="sqb-btn alt" onclick="sqBill.openBill(true)">🧾 Generate bill from this</button>';
  }
  function openBreakdown(tab, model) {
    if (tab) S.tab = tab; CUR = model || cur(); S.open = {}; overlay('sqb-bd', breakdownHtml());
  }
  function redraw() { var o = D.getElementById('sqb-bd'); if (o) o.firstChild.innerHTML = breakdownHtml(); }

  /* ---------- the bill ---------- */
  function settleHint(m) {
    var net = {}; m.people.forEach(function (p) { net[p.key] = p.net; });
    var cr = [], dt = []; Object.keys(net).forEach(function (k) { if (net[k] > 0.01) cr.push({ k: k, a: net[k] }); else if (net[k] < -0.01) dt.push({ k: k, a: -net[k] }); });
    cr.sort(function (a, b) { return b.a - a.a; }); dt.sort(function (a, b) { return b.a - a.a; }); var out = [], i = 0, j = 0;
    while (i < cr.length && j < dt.length) { var pay = Math.min(cr[i].a, dt[j].a); if (pay > 0.01) out.push({ from: dt[j].k, to: cr[i].k, amount: r2(pay) }); cr[i].a -= pay; dt[j].a -= pay; if (cr[i].a < 0.01) i++; if (dt[j].a < 0.01) j++; }
    return out;
  }
  function billHtml(m) {
    var st = settleHint(m);
    var h = '<div class="sqb-h"><b>🧾 ' + esc(m.title || title(m)) + (m.final ? ' 🔒' : '') + '</b><button class="sqb-x" onclick="document.getElementById(\'sqb-bill\').remove()">✕</button></div>' +
      '<div class="sqb-note">' + esc(m.from) + ' → ' + esc(m.to) + ' · ' + m.count + ' entries · total ' + money(m.total) + '</div>' +
      '<div class="sqb-wrap">' + personTable(m, false) + '</div>' +
      '<div class="section-title" style="font-size:.95rem">✅ Who pays whom</div>' + (st.length ? st.map(function (x) { return '<div class="sqb-it" style="padding-left:0"><span>' + esc(x.from) + ' → ' + esc(x.to) + '</span><b>' + money(x.amount) + '</b></div>'; }).join('') : '<div class="sqb-note">Everyone is settled. 🎉</div>') +
      '<div class="section-title" style="font-size:.95rem">📅 By date</div>' + m.days.map(function (d) { return '<div class="sqb-card"><b>' + esc(dayLabel(d.date)) + '</b> — ' + money(d.total) + d.items.map(function (i) { return '<div class="sqb-it"><span>' + esc(CAT(i.category)) + ' ' + esc(i.name) + (i.fixed ? ' 📌' : '') + '<br><span class="sqb-sub">paid by ' + esc(i.paid_by) + ' · ' + (i.mode === 'weights' ? i.shares.map(function (s) { return esc(s.name) + ' ' + (s.w || '') + 'd'; }).join(', ') : 'equal between ' + i.shares.map(function (s) { return esc(s.name); }).join(', ')) + '</span></span><b>' + money(i.amount) + '</b></div>'; }).join('') + '</div>'; }).join('') +
      '<div class="section-title" style="font-size:.95rem">📁 By category</div>' + m.cats.map(function (c) { return '<div class="sqb-it" style="padding-left:0"><span>' + esc(CAT(c.category)) + ' ' + esc(c.category) + ' <span class="sqb-sub">(' + c.count + ')</span></span><b>' + money(c.total) + '</b></div>'; }).join('') +
      '<div class="sqb-noprint" style="margin-top:12px">' + (m.saved ? '' : '<button class="sqb-btn" onclick="sqBill.save()">💾 Save this bill (keeps a snapshot)</button>') +
      '<div class="sqb-row"><button class="sqb-btn alt" onclick="sqBill.xlsx()">📊 Excel</button><button class="sqb-btn alt" onclick="sqBill.pdf()">📄 PDF</button></div>' +
      '<div class="sqb-row"><button class="sqb-btn alt" onclick="sqBill.share()">📋 Share text</button><button class="sqb-btn alt" onclick="window.print()">🖨️ Print</button></div></div>';
    return h;
  }
  function openBill(keep) {
    if (!keep || !CUR) CUR = cur();
    if (!CUR.title) CUR.title = title(CUR);
    var o = D.getElementById('sqb-bd'); if (o) o.remove();
    overlay('sqb-bill', billHtml(CUR));
  }
  function openSaved(id) {
    var b = g(function () { return SQ_BILLS; }, []).find(function (x) { return String(x.id) === String(id); }); if (!b) return;
    CUR = modelFromSnapshot(b); overlay('sqb-bill', billHtml(CUR));
  }
  async function save() {
    var m = CUR, t = prompt('Name this bill', m.title || title(m)); if (!t) return;
    try { await rpc('squad_save_bill', { p_squad: g(function () { return ACTIVE_SQUAD; }), p_title: t, p_kind: m.kind, p_from: m.from, p_to: m.to }); toast('💾 Bill saved'); await reloadAll(); }
    catch (e) { alert(g(function () { return sqErrMsg(e); }, e.message)); }
  }
  function textOf(m) {
    var L = ['*' + (m.title || title(m)) + '*', m.from + ' → ' + m.to, 'Total spend: ' + fmt(m.total), ''];
    m.people.forEach(function (p) { var d = r2(p.share - p.paid); L.push(p.name + ': spent ' + fmt(p.paid) + ' · share ' + fmt(p.share) + ' → ' + (d > 0 ? 'PAY ' + fmt(d) : d < 0 ? 'GETS BACK ' + fmt(-d) : 'settled')); });
    var st = settleHint(m); if (st.length) { L.push('', 'Who pays whom:'); st.forEach(function (x) { L.push(x.from + ' → ' + x.to + ': ' + fmt(x.amount)); }); }
    return L.join('\n');
  }
  async function share() {
    var t = textOf(CUR); try { if (navigator.share) { await navigator.share({ text: t }); return; } } catch (e) { }
    try { await navigator.clipboard.writeText(t); toast('📋 Copied — paste it in your group chat'); } catch (e) { prompt('Copy this text', t); }
  }
  async function saveBlob(b, n) { return W.ifxXfer && W.ifxXfer.saveBlob ? W.ifxXfer.saveBlob(b, n) : Promise.reject(new Error('ifinex-tools.js did not load')); }
  function fileName(m, ext) { return String((m.title || title(m))).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') + '.' + ext; }
  async function xlsx() {
    var m = CUR; if (!W.XLSX) return alert('Excel library is still loading — try again.');
    var wb = XLSX.utils.book_new();
    var sum = [['Person', 'Spent (paid)', 'Share', 'To pay = share − spent', 'Carried in', 'Settled', 'Final to pay']];
    m.people.forEach(function (p) { sum.push([p.name, p.paid, p.share, r2(p.share - p.paid), p.prev, p.settled, r2(-p.net)]); }); sum.push(['TOTAL', r2(m.people.reduce(function (s, p) { return s + p.paid; }, 0)), r2(m.people.reduce(function (s, p) { return s + p.share; }, 0)), r2(m.people.reduce(function (s, p) { return s + p.share - p.paid; }, 0))]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[m.title || title(m)], [m.from + ' → ' + m.to], []].concat(sum)), 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Items', 'Total spend']].concat(m.days.map(function (d) { return [d.date, d.items.length, d.total]; })).concat([['TOTAL', m.count, m.total]])), 'Spend by date');
    var ppl = m.people.filter(function (p) { return p.share > 0; });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date'].concat(ppl.map(function (p) { return p.name; })).concat(['Day total'])].concat(m.days.map(function (d) { var row = {}; d.items.forEach(function (i) { i.shares.forEach(function (s) { row[s.name] = (row[s.name] || 0) + s.share; }); }); return [d.date].concat(ppl.map(function (p) { return r2(row[p.key] || 0); })).concat([d.total]); }))), 'Share by date');
    var items = [['Date', 'Item', 'Category', 'Paid by', 'Amount', 'Split', 'Mode']]; m.days.forEach(function (d) { d.items.forEach(function (i) { items.push([d.date, i.name, i.category, i.paid_by, i.amount, i.shares.map(function (s) { return s.name + (s.w ? '(' + s.w + ')' : '') + ' ' + r2(s.share); }).join('; '), i.mode]); }); });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(items), 'Items');
    await saveBlob(new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName(m, 'xlsx'));
  }
  async function pdf() {
    var m = CUR, J = W.jspdf && W.jspdf.jsPDF; if (!J) return alert('PDF library is still loading — try again.');
    var doc = new J(), y = 16; doc.setFontSize(15); doc.text(String(m.title || title(m)), 14, y); doc.setFontSize(9); doc.text(m.from + ' → ' + m.to + '   ·   total ' + fmt(m.total) + ' · ' + m.count + ' entries', 14, y + 6);
    var at = function (opts) { if (doc.autoTable) doc.autoTable(opts); else if (W.autoTable) W.autoTable(doc, opts); };
    at({ startY: y + 11, head: [['Person', 'Spent', 'Share', 'To pay (share-spent)', 'Carried', 'Final']], body: m.people.map(function (p) { return [p.name, fmt(p.paid), fmt(p.share), fmt(p.share - p.paid), fmt(p.prev + p.settled), fmt(-p.net)]; }), styles: { fontSize: 9 } });
    var y2 = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y + 60) + 6;
    at({ startY: y2, head: [['Date', 'Item', 'Paid by', 'Amount', 'Split']], body: [].concat.apply([], m.days.map(function (d) { return d.items.map(function (i) { return [d.date, i.name, i.paid_by, fmt(i.amount), i.shares.map(function (s) { return s.name + (s.w ? '(' + s.w + ')' : ''); }).join(', ')]; }); })), styles: { fontSize: 8 }, columnStyles: { 4: { cellWidth: 60 } } });
    await saveBlob(doc.output('blob'), fileName(m, 'pdf'));
  }

  W.sqBill = {
    render: render, setKind: setKind, nav: nav, setRange: setRange, openBreakdown: openBreakdown, openBill: openBill, openSaved: openSaved, delSaved: delSaved,
    tab: function (t) { S.tab = t; redraw(); }, toggle: function (k) { S.open[k] = !S.open[k]; redraw(); }, togglePerson: function (k) { S.open['p' + k] = !S.open['p' + k]; redraw(); },
    close: close, reopen: reopen, setRetention: setRetention, purge: purge, copyFixed: copyFixed, save: save, share: share, xlsx: xlsx, pdf: pdf,
    _period: period, _model: cur, _text: textOf, _fromSnapshot: modelFromSnapshot
  };
})();
