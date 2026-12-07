/* iFiNeX v14.8 · ifinex-dash.js — one dashboard engine for EVERY module.
   Modules: bill (Bill Tracker) · et (General / Event / Trip trackers) · budget · plans (EPP & Gold) · cards (Shared Card Payment) · squad (Squad Split) · all (hub overview)
   Public API: ifxDash.open(mod)  full-screen dashboard · ifxDash.mount(mod, el)  inline KPI strip + "Full dashboard" button · ifxDash.model(mod, period)  data only (used by tests/exports)
   Read-only: it never writes. Works on the server (Supabase, RLS applies) and in standalone (vendor/ifinex-local.js) because it only uses sb.from(table).select().ilike().
   Charts are plain inline SVG/HTML (no library), theme aware through the app's CSS variables. */
(function () {
  'use strict';
  var W = window, D = document;
  var g = function (fn, d) { try { var v = fn(); return v === undefined || v === null ? d : v; } catch (e) { return d; } };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  var num = function (v) { return Number(v) || 0; };
  var r2 = function (n) { return Math.round(num(n) * 100) / 100; };
  var money = function (n) { return r2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var low = function (s) { return String(s || '').trim().toLowerCase(); };
  var like = function (s) { return String(s || '').replace(/[%_\\]/g, function (m) { return '\\' + m; }); };
  var iso = function (d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  var today = function () { return g(function () { return W.__IFX_TODAY; }, null) || iso(new Date()); };
  var curMonth = function () { return today().slice(0, 7); };
  var shiftM = function (m, d) { var p = m.split('-').map(Number), x = new Date(p[0], p[1] - 1 + d, 1); return x.getFullYear() + '-' + p2(x.getMonth() + 1); };
  var mLabel = function (m) { var p = String(m).split('-').map(Number); return new Date(p[0], p[1] - 1, 1).toLocaleString('en', { month: 'short', year: '2-digit' }); };
  var PAL = ['#4d96ff', '#ff9d4d', '#6bcb77', '#b06aff', '#ff6b6b', '#4dd0e1', '#ffd93d', '#ff92d0', '#8ecae6', '#c3a6ff'];
  var sum = function (a, f) { return a.reduce(function (t, x) { return t + num(f(x)); }, 0); };
  var groupSum = function (a, key, val) { var o = {}; a.forEach(function (x) { var k = key(x); o[k] = (o[k] || 0) + num(val(x)); }); return o; };
  var toItems = function (o, limit) { var a = Object.keys(o).map(function (k) { return { label: k, value: r2(o[k]) }; }).filter(function (x) { return x.value !== 0; }).sort(function (a, b) { return b.value - a.value; }); if (limit && a.length > limit) { var rest = a.slice(limit - 1), t = sum(rest, function (x) { return x.value; }); a = a.slice(0, limit - 1).concat([{ label: 'Others', value: r2(t) }]); } return a.map(function (x, i) { x.color = PAL[i % PAL.length]; return x; }); };

  /* ---------------- period ---------------- */
  var PERIODS = [['month', 'This month'], ['prev', 'Last month'], ['3m', '3 months'], ['year', 'This year'], ['all', 'All time']];
  function range(p) {
    var t = today(), m = t.slice(0, 7), y = t.slice(0, 4);
    if (p === 'month') return { from: m + '-01', to: m + '-31', months: [m] };
    if (p === 'prev') { var q = shiftM(m, -1); return { from: q + '-01', to: q + '-31', months: [q] }; }
    if (p === '3m') return { from: shiftM(m, -2) + '-01', to: m + '-31', months: [shiftM(m, -2), shiftM(m, -1), m] };
    if (p === 'year') { var ms = []; for (var i = 1; i <= +m.slice(5); i++) ms.push(y + '-' + p2(i)); return { from: y + '-01-01', to: y + '-12-31', months: ms }; }
    return { from: '', to: '', months: null };
  }
  var inR = function (R, d) { d = String(d || '').slice(0, 10); if (!d) return !R.from; return (!R.from || d >= R.from) && (!R.to || d <= R.to); };
  var inM = function (R, mo) { return !R.months || R.months.indexOf(String(mo || '').slice(0, 7)) >= 0; };
  function last6(R) { var end = R.months ? R.months[R.months.length - 1] : curMonth(), a = []; for (var i = 5; i >= 0; i--) a.push(shiftM(end, -i)); return a; }

  /* ---------------- data ---------------- */
  var SB = function () { return g(function () { return sb; }, null); };   // bare globals: sb / managing / et* are top-level let/const in the host pages
  var owner = function () { return low(W._effEmail || g(function () { return managing.email; }, '') || g(function () { return currentEmail; }, '') || g(function () { return me.email; }, '')); };
  async function tbl(t, col, own) {
    var s = SB(); if (!s) return [];
    try { var q = s.from(t).select('*'); if (col && own) q = q.ilike(col, like(own)); var r = await q; return r && !r.error ? (r.data || []) : []; } catch (e) { return []; }
  }

  /* ---------------- chart pieces ---------------- */
  function kpi(label, val, sub, tone) { return { label: label, val: val, sub: sub || '', tone: tone || '' }; }
  function kpiHtml(list) {
    return '<div class="dk-grid">' + list.map(function (k) { return '<div class="dk ' + esc(k.tone) + '"><div class="dk-l">' + esc(k.label) + '</div><div class="dk-v">' + esc(k.val) + '</div>' + (k.sub ? '<div class="dk-s">' + esc(k.sub) + '</div>' : '') + '</div>'; }).join('') + '</div>';
  }
  function donut(items) {
    var tot = sum(items, function (x) { return Math.max(0, x.value); }); if (!tot) return '<p class="dk-empty">No data in this period.</p>';
    var R = 54, C = 2 * Math.PI * R, off = 0, seg = '';
    items.forEach(function (x) { if (x.value <= 0) return; var len = C * x.value / tot; seg += '<circle r="' + R + '" cx="70" cy="70" fill="none" stroke="' + x.color + '" stroke-width="22" stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 70 70)"/>'; off += len; });
    var leg = items.map(function (x) { return '<div class="dk-leg"><i style="background:' + x.color + '"></i><span>' + esc(x.label) + '</span><b>' + money(x.value) + '</b><em>' + (100 * x.value / tot).toFixed(0) + '%</em></div>'; }).join('');
    return '<div class="dk-donut"><svg viewBox="0 0 140 140" width="140" height="140" role="img"><g>' + seg + '</g><text x="70" y="66" text-anchor="middle" class="dk-dt">Total</text><text x="70" y="84" text-anchor="middle" class="dk-dv">' + money(tot) + '</text></svg><div class="dk-legs">' + leg + '</div></div>';
  }
  function bars(items, opt) {
    opt = opt || {}; if (!items.length) return '<p class="dk-empty">No data in this period.</p>';
    var mx = Math.max.apply(null, items.map(function (x) { return Math.max(num(x.value), num(x.value2)); })) || 1;
    return '<div class="dk-bars">' + items.map(function (x, i) {
      var c = x.color || PAL[i % PAL.length], w = Math.max(0, 100 * num(x.value) / mx), w2 = x.value2 != null ? Math.max(0, 100 * num(x.value2) / mx) : null;
      return '<div class="dk-b"><div class="dk-bt"><span>' + esc(x.label) + '</span><b>' + (opt.fmt ? opt.fmt(x) : money(x.value)) + (x.value2 != null ? ' <small>/ ' + money(x.value2) + '</small>' : '') + '</b></div><div class="dk-bar"><div style="width:' + w.toFixed(1) + '%;background:' + c + '"></div></div>' + (w2 != null ? '<div class="dk-bar thin"><div style="width:' + w2.toFixed(1) + '%;background:var(--muted,#9aa3c7)"></div></div>' : '') + (x.sub ? '<div class="dk-bs">' + esc(x.sub) + '</div>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function trend(labels, series) {   // grouped vertical bars; series=[{name,color,vals}]
    var mx = Math.max.apply(null, [1].concat([].concat.apply([], series.map(function (s) { return s.vals.map(num); })))), H = 110, gw = 100 / labels.length, bw = gw * 0.7 / series.length, out = '';
    labels.forEach(function (lb, i) {
      series.forEach(function (s, j) { var h = H * num(s.vals[i]) / mx, x = i * gw + gw * 0.15 + j * bw; out += '<rect x="' + x.toFixed(2) + '" y="' + (H - h).toFixed(2) + '" width="' + (bw - 0.4).toFixed(2) + '" height="' + h.toFixed(2) + '" rx="1.2" fill="' + s.color + '"><title>' + esc(s.name + ' ' + lb + ': ' + money(s.vals[i])) + '</title></rect>'; });
      out += '<text x="' + (i * gw + gw / 2).toFixed(2) + '" y="' + (H + 11) + '" text-anchor="middle" class="dk-ax">' + esc(lb) + '</text>';
    });
    var leg = series.length > 1 ? '<div class="dk-tleg">' + series.map(function (s) { return '<span><i style="background:' + s.color + '"></i>' + esc(s.name) + '</span>'; }).join('') + '</div>' : '';
    return leg + '<svg class="dk-trend" viewBox="0 0 100 ' + (H + 14) + '" role="img">' + out + '</svg>';
  }
  function table(head, rows, opt) {
    opt = opt || {}; if (!rows.length) return '<p class="dk-empty">Nothing to show.</p>';
    return '<div class="dk-tw"><table class="dk-t"><thead><tr>' + head.map(function (h, i) { return '<th' + (i ? ' class="n"' : '') + '>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.map(function (r) { return '<tr' + (r._cls ? ' class="' + r._cls + '"' : '') + (r._click ? ' data-dk-go="' + esc(r._click) + '"' : '') + '>' + r.cells.map(function (c, i) { return '<td' + (i ? ' class="n"' : '') + '>' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
  }
  var sec = function (title, body, note) { return '<section class="dk-sec"><h3>' + esc(title) + '</h3>' + (note ? '<p class="dk-note">' + esc(note) + '</p>' : '') + body + '</section>'; };
  var topLabel = function (items) { return items.length ? items[0].label : '—'; };

  /* ================= MODULE MODELS =================
     each returns { title, icon, kpis:[kpi], sections:[html], hint } */

  /* ---- Bill Tracker: card spend, owed to admin, settlements, party ledger ---- */
  async function mBill(R, own) {
    var L = await Promise.all([tbl('bill_expenses', 'user_email', own), tbl('bill_owed', 'user_email', own), tbl('bill_settlements', 'user_email', own), tbl('bill_cards', 'user_email', own), tbl('bill_payees', 'user_email', own), tbl('bill_payee_entries', 'user_email', own)]);
    var exp = L[0], owed = L[1], set = L[2], cards = L[3], payees = L[4], pe = L[5];
    var dOf = function (x) { return x.date || (x.month ? x.month + '-01' : ''); };
    var cur = exp.filter(function (x) { return inR(R, dOf(x)); }), cardName = function (id) { var c = cards.filter(function (c) { return c.id === id; })[0]; return c ? c.card_name : 'No card'; };
    var byCard = toItems(groupSum(cur, function (x) { return cardName(x.card_id); }, function (x) { return x.amount; }), 8);
    var byCat = toItems(groupSum(cur, function (x) { return x.category || 'Other'; }, function (x) { return x.amount; }), 8);
    var months = last6(R), mv = months.map(function (m) { return sum(exp.filter(function (x) { return String(x.month || dOf(x)).slice(0, 7) === m; }), function (x) { return x.amount; }); });
    var total = sum(cur, function (x) { return x.amount; }), prevM = R.months && R.months.length === 1 ? shiftM(R.months[0], -1) : null;
    var prevTot = prevM ? sum(exp.filter(function (x) { return String(x.month || dOf(x)).slice(0, 7) === prevM; }), function (x) { return x.amount; }) : null;
    var delta = prevTot ? ((total - prevTot) / prevTot * 100) : null;
    var owedAll = sum(owed, function (x) { return x.amount; }), setAll = sum(set, function (x) { return x.amount; }), outstanding = r2(owedAll - setAll);
    var types = {}; pe.forEach(function (e) { types[e.entry_type || 'entry'] = 1; }); var tk = Object.keys(types);
    var prow = payees.map(function (p) { var es = pe.filter(function (e) { return e.payee_id === p.id; }); var cells = [esc(p.party_name)]; tk.forEach(function (k) { cells.push(money(sum(es.filter(function (e) { return (e.entry_type || 'entry') === k; }), function (e) { return e.amount; }))); }); return { cells: cells }; });
    var recent = cur.slice().sort(function (a, b) { return String(dOf(b)).localeCompare(String(dOf(a))); }).slice(0, 8).map(function (x) { return { cells: [esc(dOf(x)), esc(x.description || ''), esc(cardName(x.card_id)), money(x.amount)] }; });
    return {
      title: 'Bill Tracker', icon: '🧾',
      kpis: [kpi('Spent (period)', money(total), delta == null ? cur.length + ' entries' : (delta >= 0 ? '▲ ' : '▼ ') + Math.abs(delta).toFixed(0) + '% vs last month', delta > 0 ? 'warn' : 'good'), kpi('Outstanding to pay', money(outstanding), 'owed ' + money(owedAll) + ' − settled ' + money(setAll), outstanding > 0 ? 'bad' : 'good'), kpi('Top category', topLabel(byCat), byCat.length ? money(byCat[0].value) : ''), kpi('All-time spend', money(sum(exp, function (x) { return x.amount; })), exp.length + ' entries')],
      sections: [sec('Spend by card', donut(byCard)), sec('Spend by category', bars(byCat)), sec('Last 6 months', trend(months.map(mLabel), [{ name: 'Spent', color: PAL[0], vals: mv }])),
        sec('Party ledger totals', tk.length ? table(['Party'].concat(tk), prow) : '<p class="dk-empty">No party entries yet.</p>', 'Money given / taken with each party, by entry type.'), sec('Latest entries', table(['Date', 'What', 'Card', 'Amount'], recent))]
    };
  }

  /* ---- Expense trackers (General period / Event / Trip / custom kinds) ---- */
  async function mEt(R, own, kind) {
    var tr = g(function () { return etTrackers; }, []), en = g(function () { return etEntries; }, []);
    if (!tr || !tr.length) { tr = await tbl('et_trackers', 'user_email', own); en = await tbl('et_entries', 'user_email', own); }
    var kinds = {}; tr.forEach(function (t) { kinds[t.kind] = 1; });
    var k = kind || g(function () { return etTab; }, 'all'); if (k !== 'all' && !kinds[k]) k = 'all';
    var T = tr.filter(function (t) { return k === 'all' || t.kind === k; }), ids = {}; T.forEach(function (t) { ids[t.id] = t; });
    var E = en.filter(function (e) { return ids[e.tracker_id] && inR(R, e.entry_date); });
    var total = sum(E, function (e) { return e.amount; }), byTr = toItems(groupSum(E, function (e) { return ids[e.tracker_id].title || 'Tracker'; }, function (e) { return e.amount; }), 10);
    var byCat = toItems(groupSum(E, function (e) { return e.category || 'Other'; }, function (e) { return e.amount; }), 8), byWho = toItems(groupSum(E, function (e) { return e.spent_by || e.created_by_email || '—'; }, function (e) { return e.amount; }), 10);
    var months = last6(R), mv = months.map(function (m) { return sum(en.filter(function (e) { return ids[e.tracker_id] && String(e.entry_date).slice(0, 7) === m; }), function (e) { return e.amount; }); });
    var active = T.filter(function (t) { return (t.status || 'active') !== 'completed'; }).length;
    var recent = E.slice().sort(function (a, b) { return String(b.entry_date).localeCompare(String(a.entry_date)); }).slice(0, 8).map(function (e) { return { cells: [esc(String(e.entry_date).slice(0, 10)), esc(ids[e.tracker_id].title || ''), esc(e.category || ''), money(e.amount)] }; });
    return {
      title: 'Expense Trackers', icon: '🪙', kinds: Object.keys(kinds), kind: k,
      kpis: [kpi('Spent (period)', money(total), E.length + ' entries'), kpi('Trackers', String(T.length), active + ' active · ' + (T.length - active) + ' completed'), kpi('Average / tracker', money(T.length ? total / T.length : 0), ''), kpi('Top category', topLabel(byCat), byCat.length ? money(byCat[0].value) : '')],
      sections: [sec('Spend per tracker', bars(byTr)), sec('By category', donut(byCat)), sec('Who spent (per person)', bars(byWho), 'Uses the "spent by" field of each entry.'), sec('Last 6 months', trend(months.map(mLabel), [{ name: 'Spent', color: PAL[1], vals: mv }])), sec('Latest entries', table(['Date', 'Tracker', 'Category', 'Amount'], recent))]
    };
  }

  /* ---- Budget & salary ---- */
  async function mBudget(R, own) {
    var L = await Promise.all([tbl('bp_income', 'user_email', own), tbl('bp_items', 'user_email', own), tbl('bp_goals', 'user_email', own), tbl('bill_expenses', 'user_email', own), tbl('et_entries', 'user_email', own)]);
    var inc = L[0], items = L[1], goals = L[2], bexp = L[3], ent = L[4];
    var months = R.months || (function () { var s = {}; inc.concat(items).forEach(function (x) { if (x.month) s[x.month] = 1; }); return Object.keys(s).sort(); })();
    var inM2 = function (mo) { return months.indexOf(String(mo).slice(0, 7)) >= 0; };
    var spendRows = bexp.filter(function (x) { return inM2(x.month || x.date); }).map(function (x) { return { cat: x.category || 'Other', amt: num(x.amount) }; }).concat(ent.filter(function (e) { return inM2(e.entry_date); }).filter(function (e) { return !e.spent_by || low(e.spent_by) === own; }).map(function (e) { return { cat: e.category || 'Other', amt: num(e.amount) }; }));
    var income = sum(inc.filter(function (x) { return inM2(x.month); }), function (x) { return x.amount; }), planned = sum(items.filter(function (x) { return inM2(x.month); }), function (x) { return x.planned; }), spent = sum(spendRows, function (x) { return x.amt; });
    var left = income - spent, rate = income ? 100 * left / income : 0;
    var pi = items.filter(function (x) { return inM2(x.month); }), BUCKETS = ['needs', 'wants', 'savings', 'debt'], act = groupSum(spendRows, function (x) { return low(x.cat); }, function (x) { return x.amt; });
    var bucketBars = BUCKETS.map(function (b, i) { var pl = sum(pi.filter(function (x) { return (x.bucket || 'wants') === b; }), function (x) { return x.planned; }), ac = sum(pi.filter(function (x) { return (x.bucket || 'wants') === b; }), function (x) { return act[low(x.category)] || 0; }); return { label: b.charAt(0).toUpperCase() + b.slice(1), value: r2(ac), value2: r2(pl), color: PAL[i], sub: 'spent vs planned' }; }).filter(function (x) { return x.value || x.value2; });
    var over = pi.map(function (x) { return { label: x.category, value: r2(act[low(x.category)] || 0), value2: r2(x.planned) }; }).filter(function (x) { return x.value > x.value2 && x.value2 > 0; }).sort(function (a, b) { return (b.value - b.value2) - (a.value - a.value2); }).slice(0, 6).map(function (x) { x.color = PAL[4]; x.sub = 'over by ' + money(x.value - x.value2); return x; });
    var gb = goals.map(function (x, i) { var pct = num(x.target) ? 100 * num(x.saved) / num(x.target) : 0; return { label: x.name, value: r2(x.saved), value2: r2(x.target), color: PAL[2], sub: pct.toFixed(0) + '% saved' + (x.due_date ? ' · due ' + String(x.due_date).slice(0, 10) : '') }; });
    var m6 = last6(R), iv = m6.map(function (m) { return sum(inc.filter(function (x) { return x.month === m; }), function (x) { return x.amount; }); });
    var sv = m6.map(function (m) { return sum(bexp.filter(function (x) { return String(x.month || x.date).slice(0, 7) === m; }), function (x) { return x.amount; }) + sum(ent.filter(function (e) { return String(e.entry_date).slice(0, 7) === m && (!e.spent_by || low(e.spent_by) === own); }), function (e) { return e.amount; }); });
    return {
      title: 'Budget & Salary', icon: '📈',
      kpis: [kpi('Income', money(income), months.length + ' month(s)', 'good'), kpi('Spent', money(spent), 'planned ' + money(planned), spent > planned && planned ? 'warn' : ''), kpi('Left', money(left), left >= 0 ? 'still available' : 'over income', left >= 0 ? 'good' : 'bad'), kpi('Savings rate', income ? rate.toFixed(0) + '%' : '—', 'of income not spent', rate >= 20 ? 'good' : '')],
      sections: [sec('Spent vs planned by group', bars(bucketBars), 'Bold bar = spent, thin bar = planned.'), sec('Lines over budget', bars(over)), sec('Goals', bars(gb)), sec('Income vs spending (6 months)', trend(m6.map(mLabel), [{ name: 'Income', color: PAL[2], vals: iv }, { name: 'Spent', color: PAL[4], vals: sv }]))]
    };
  }

  /* ---- EPP & Gold plans ---- */
  async function mPlans(R, own) {
    var L = await Promise.all([tbl('bill_plans', 'user_email', own), tbl('bill_plan_payments', 'user_email', own)]);
    var plans = L[0], pays = L[1], t = today();
    var paid = function (p) { return low(p.status) === 'paid'; };
    var open = plans.filter(function (p) { return low(p.status) !== 'completed'; });
    var pid = {}; plans.forEach(function (p) { pid[p.id] = p; });
    var totalC = sum(open, function (p) { return p.total_amount; }), paidAmt = sum(pays.filter(paid), function (p) { return p.amount; }), pend = pays.filter(function (p) { return !paid(p); }), pendAmt = sum(pend, function (p) { return p.amount; });
    var overdue = pend.filter(function (p) { return String(p.due_date).slice(0, 10) < t; }), nxt = pend.filter(function (p) { return String(p.due_date).slice(0, 10) >= t; }).sort(function (a, b) { return String(a.due_date).localeCompare(String(b.due_date)); });
    var prog = plans.map(function (p, i) { var ps = pays.filter(function (x) { return x.plan_id === p.id; }), pd = sum(ps.filter(paid), function (x) { return x.amount; }); return { label: (p.title || p.event_name || 'Plan') + (low(p.status) === 'completed' ? ' ✓' : ''), value: r2(pd), value2: r2(p.total_amount), color: PAL[i % PAL.length], sub: ps.filter(paid).length + '/' + ps.length + ' installments paid' }; });
    var byType = toItems(groupSum(plans, function (p) { return p.plan_type || 'Plan'; }, function (p) { return p.total_amount; }), 6);
    var next = nxt.slice(0, 8).map(function (p) { var pl = pid[p.plan_id] || {}; return { cells: [esc(String(p.due_date).slice(0, 10)), esc(pl.title || pl.event_name || ''), '#' + esc(p.seq || ''), money(p.amount)] }; });
    var ms = []; for (var i = 0; i < 6; i++) ms.push(shiftM(curMonth(), i));
    var pv = ms.map(function (m) { return sum(pend.filter(function (p) { return String(p.due_date).slice(0, 7) === m; }), function (p) { return p.amount; }); }), dv = ms.map(function (m) { return sum(pays.filter(function (p) { return paid(p) && String(p.due_date).slice(0, 7) === m; }), function (p) { return p.amount; }); });
    return {
      title: 'EPP & Gold Plans', icon: '📅',
      kpis: [kpi('Active plans', String(open.length), plans.length - open.length + ' completed'), kpi('Remaining to pay', money(pendAmt), 'paid so far ' + money(paidAmt)), kpi('Overdue', String(overdue.length), money(sum(overdue, function (p) { return p.amount; })), overdue.length ? 'bad' : 'good'), kpi('Next due', nxt.length ? String(nxt[0].due_date).slice(5, 10) : '—', nxt.length ? money(nxt[0].amount) : 'nothing pending')],
      sections: [sec('Plan progress (paid / total)', bars(prog, { fmt: function (x) { return money(x.value); } })), sec('By plan type', donut(byType)), sec('Upcoming installments', table(['Due', 'Plan', 'No.', 'Amount'], next)), sec('Next 6 months', trend(ms.map(mLabel), [{ name: 'Pending', color: PAL[1], vals: pv }, { name: 'Paid', color: PAL[2], vals: dv }]))],
      hint: 'EPP = Easy Payment Plan: a purchase paid in fixed monthly installments. Gold plan = a saving-in-installments schedule.'
    };
  }

  /* ---- Shared Card Payment ---- */
  async function mCards(R, own) {
    var L = await Promise.all([tbl('bill_cards'), tbl('bill_card_payments'), tbl('bill_expenses', 'user_email', own), tbl('bill_card_shares')]);
    var cards = L[0], pays = L[1], exp = L[2], shares = L[3], t = today();
    var mine = cards.filter(function (c) { return low(c.user_email) === own; }), shared = cards.filter(function (c) { return low(c.user_email) !== own; });
    var cur = exp.filter(function (x) { return inR(R, x.date || (x.month ? x.month + '-01' : '')); }), cn = function (id) { var c = cards.filter(function (c) { return c.id === id; })[0]; return c ? c.card_name : 'No card'; };
    var byCard = toItems(groupSum(cur, function (x) { return cn(x.card_id); }, function (x) { return x.amount; }), 8);
    var isPaid = function (p) { return low(p.status) === 'paid'; }, pend = pays.filter(function (p) { return !isPaid(p); });
    var overdue = pend.filter(function (p) { return String(p.due_date).slice(0, 10) < t; }), nxt = pend.filter(function (p) { return String(p.due_date).slice(0, 10) >= t; }).sort(function (a, b) { return String(a.due_date).localeCompare(String(b.due_date)); });
    var dueBars = cards.map(function (c, i) { var ps = pays.filter(function (p) { return p.card_id === c.id; }); return { label: c.card_name + (low(c.user_email) !== own ? ' (shared)' : ''), value: r2(sum(ps.filter(function (p) { return !isPaid(p); }), function (p) { return p.amount_due; })), value2: r2(sum(ps.filter(isPaid), function (p) { return p.amount_due; })), color: PAL[i % PAL.length], sub: 'bold = pending · thin = paid · due day ' + (c.due_day || '—') }; }).filter(function (x) { return x.value || x.value2; });
    var up = nxt.slice(0, 8).map(function (p) { return { cells: [esc(String(p.due_date).slice(0, 10)), esc(cn(p.card_id)), esc(p.month || ''), money(p.amount_due)] }; });
    var ms = []; for (var i = 0; i < 6; i++) ms.push(shiftM(curMonth(), i - 2));
    var pv = ms.map(function (m) { return sum(pays.filter(function (p) { return !isPaid(p) && String(p.due_date).slice(0, 7) === m; }), function (p) { return p.amount_due; }); }), dv = ms.map(function (m) { return sum(pays.filter(function (p) { return isPaid(p) && String(p.due_date).slice(0, 7) === m; }), function (p) { return p.amount_due; }); });
    var sharedWith = {}; shares.filter(function (s) { return low(s.owner_email) === own; }).forEach(function (s) { sharedWith[s.shared_with_email] = (sharedWith[s.shared_with_email] || 0) + 1; });
    return {
      title: 'Shared Card Payment', icon: '💳',
      kpis: [kpi('Cards', String(cards.length), mine.length + ' yours · ' + shared.length + ' shared with you'), kpi('Card spend (period)', money(sum(cur, function (x) { return x.amount; })), cur.length + ' entries'), kpi('Dues pending', money(sum(pend, function (p) { return p.amount_due; })), pend.length + ' statement(s)', pend.length ? 'warn' : 'good'), kpi('Overdue', String(overdue.length), money(sum(overdue, function (p) { return p.amount_due; })), overdue.length ? 'bad' : 'good')],
      sections: [sec('Spend per card', donut(byCard)), sec('Dues per card', bars(dueBars)), sec('Upcoming dues', table(['Due', 'Card', 'Month', 'Amount'], up)), sec('Dues by month', trend(ms.map(mLabel), [{ name: 'Pending', color: PAL[1], vals: pv }, { name: 'Paid', color: PAL[2], vals: dv }])), sec('Shared with', Object.keys(sharedWith).length ? bars(Object.keys(sharedWith).map(function (k, i) { return { label: k, value: sharedWith[k], color: PAL[i % PAL.length], sub: 'card(s) shared' }; }), { fmt: function (x) { return x.value; } }) : '<p class="dk-empty">You have not shared any card.</p>')],
      hint: 'Shared Card Payment = list each credit card, its statement due day, who else can see/pay it, and mark each month\'s statement paid. Reminders go out before the due date.'
    };
  }

  /* ---- Squad Split: all my squads, per person, per squad ---- */
  async function mSquad(R, own) {
    var L = await Promise.all([tbl('squads'), tbl('squad_members'), tbl('members_config'), tbl('expenses')]);
    var squads = L[0], sm = L[1], people = L[2], ex = L[3], me = people.filter(function (p) { return low(p.email) === own; })[0], mid = me ? me.id : null;
    // privacy double-check: only squads the person is a member of (same rule as squad.html)
    squads = squads.filter(function (s) { return mid && sm.some(function (m) { return m.squad_id === s.id && m.member_id === mid; }); });
    var sid = {}; squads.forEach(function (s) { sid[s.id] = s; });
    var pn = function (id) { var p = people.filter(function (p) { return p.id === id; })[0]; return p ? p.name : String(id); };
    var E = ex.filter(function (e) { return sid[e.squad_id] && inR(R, e.date || (e.month ? e.month + '-01' : '')); });
    var share = function (e, id) { return g(function () { return W.ifxSqShare(e, id); }, null) != null ? W.ifxSqShare(e, id) : ((e.split_between || []).indexOf(id) >= 0 ? num(e.amount) / (e.split_between.length || 1) : 0); };
    var per = {}, perSq = {};   // per[pid]={paid,share}, perSq[sid][pid]
    E.forEach(function (e) {
      var a = per[e.paid_by] || (per[e.paid_by] = { paid: 0, share: 0 }); a.paid += num(e.amount);
      var b = perSq[e.squad_id] || (perSq[e.squad_id] = {}); (b[e.paid_by] || (b[e.paid_by] = { paid: 0, share: 0 })).paid += num(e.amount);
      (e.split_between || []).forEach(function (m) { var s = share(e, m); (per[m] || (per[m] = { paid: 0, share: 0 })).share += s; (b[m] || (b[m] = { paid: 0, share: 0 })).share += s; });
    });
    var total = sum(E, function (e) { return e.amount; }), mine = per[mid] || { paid: 0, share: 0 }, toPay = r2(mine.share - mine.paid);
    var sqRows = squads.map(function (s) { var es = E.filter(function (e) { return e.squad_id === s.id; }), my = (perSq[s.id] || {})[mid] || { paid: 0, share: 0 }; return { _click: 'sq:' + s.id, cells: [esc((s.emoji || '') + ' ' + s.name) + (s.is_archived ? ' <small>(archived)</small>' : ''), String(es.length), money(sum(es, function (e) { return e.amount; })), money(my.paid), money(my.share), '<b class="' + (my.share - my.paid > 0.004 ? 'neg' : 'pos') + '">' + money(my.share - my.paid) + '</b>'] }; });
    var pids = Object.keys(per).sort(function (a, b) { return per[b].share - per[a].share; });
    var perRows = pids.map(function (id) {
      var d = per[id], det = squads.filter(function (s) { return (perSq[s.id] || {})[id]; }).map(function (s) { var x = perSq[s.id][id]; return '<tr><td>' + esc(s.name) + '</td><td class="n">' + money(x.paid) + '</td><td class="n">' + money(x.share) + '</td><td class="n">' + money(x.share - x.paid) + '</td></tr>'; }).join('');
      return { cells: ['<details><summary>' + esc(pn(id)) + '</summary><table class="dk-sub"><tr><th>Squad</th><th class="n">Spent</th><th class="n">Share</th><th class="n">To pay</th></tr>' + det + '</table></details>', money(d.paid), money(d.share), '<b class="' + (d.share - d.paid > 0.004 ? 'neg' : 'pos') + '">' + money(d.share - d.paid) + '</b>'] };
    });
    var matrixHead = ['Person'].concat(squads.map(function (s) { return s.name; })).concat(['Total share']);
    var matrix = pids.map(function (id) { return { cells: [esc(pn(id))].concat(squads.map(function (s) { var x = (perSq[s.id] || {})[id]; return x ? money(x.share) : '—'; })).concat(['<b>' + money(per[id].share) + '</b>']) }; });
    var bySq = toItems(groupSum(E, function (e) { return sid[e.squad_id].name; }, function (e) { return e.amount; }), 8), byCat = toItems(groupSum(E, function (e) { return e.category || 'Other'; }, function (e) { return e.amount; }), 8);
    var months = last6(R), mv = months.map(function (m) { return sum(ex.filter(function (e) { return sid[e.squad_id] && String(e.month || e.date).slice(0, 7) === m; }), function (e) { return e.amount; }); });
    return {
      title: 'Squad Split', icon: '👥',
      kpis: [kpi('Squads', String(squads.length), 'you are a member of'), kpi('Total spend (all my squads)', money(total), E.length + ' entries'), kpi('I paid / my share', money(mine.paid) + ' / ' + money(mine.share), ''), kpi(toPay > 0 ? 'I have to pay' : 'I get back', money(Math.abs(toPay)), 'share − spent', toPay > 0.004 ? 'bad' : 'good')],
      sections: [sec('Spend in each squad', table(['Squad', 'Entries', 'Total', 'I spent', 'My share', 'To pay'], sqRows), 'To pay = share − spent. Tap a person below to see them squad by squad.'),
        sec('Each person — total across squads', table(['Person', 'Spent', 'Share', 'To pay'], perRows), 'Only people who share a squad with you are listed.'),
        sec('Share per person in each squad', '<div class="dk-tw wide">' + table(matrixHead, matrix) + '</div>'), sec('Spend by squad', donut(bySq)), sec('By category', bars(byCat)), sec('Last 6 months', trend(months.map(mLabel), [{ name: 'Spent', color: PAL[5], vals: mv }]))]
    };
  }

  var MODELS = { bill: mBill, et: mEt, budget: mBudget, plans: mPlans, cards: mCards, squad: mSquad };
  var ORDER = ['bill', 'et', 'budget', 'plans', 'cards', 'squad'];
  async function model(mod, period, extra) {
    var R = range(period || 'month'), own = owner();
    if (mod === 'all') { var all = await Promise.all(ORDER.map(function (k) { return MODELS[k](R, own).then(function (m) { m.key = k; return m; }).catch(function (e) { return { key: k, title: k, icon: '•', kpis: [], sections: [], err: String(e && e.message || e) }; }); })); return { title: 'All modules', icon: '📊', all: all, kpis: [], sections: [] }; }
    if (!MODELS[mod]) throw new Error('unknown module ' + mod);
    return MODELS[mod](R, own, extra);
  }

  /* ---------------- UI ---------------- */
  var CSS = '.dk-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:8px 0}.dk{border-radius:14px;padding:10px 12px;background:var(--card2,rgba(255,255,255,.06));border:1px solid var(--border,rgba(255,255,255,.12))}.dk-l{font-size:.68rem;color:var(--muted,#9aa3c7);font-weight:700}.dk-v{font-size:1.05rem;font-weight:900;margin-top:2px;word-break:break-word}.dk-s{font-size:.66rem;color:var(--muted,#9aa3c7);margin-top:2px}.dk.good .dk-v{color:#4fcf70}.dk.bad .dk-v{color:#ff6b6b}.dk.warn .dk-v{color:#ffb84d}' +
    '.dk-sec{margin:14px 0}.dk-sec h3{font-size:.9rem;margin:0 0 6px;font-weight:900}.dk-note{font-size:.7rem;color:var(--muted,#9aa3c7);margin:0 0 6px}.dk-empty{font-size:.78rem;color:var(--muted,#9aa3c7);margin:6px 0}' +
    '.dk-donut{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.dk-dt{font-size:9px;fill:var(--muted,#9aa3c7)}.dk-dv{font-size:11px;font-weight:900;fill:var(--text,#fff)}.dk-legs{flex:1;min-width:150px}.dk-leg{display:flex;gap:6px;align-items:center;font-size:.74rem;padding:2px 0}.dk-leg i{width:10px;height:10px;border-radius:3px;flex:none}.dk-leg span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dk-leg em{font-style:normal;color:var(--muted,#9aa3c7);width:34px;text-align:right}' +
    '.dk-b{margin:7px 0}.dk-bt{display:flex;justify-content:space-between;font-size:.76rem;gap:8px}.dk-bar{height:9px;border-radius:6px;background:rgba(127,127,127,.18);overflow:hidden;margin-top:3px}.dk-bar.thin{height:4px}.dk-bar div{height:100%;border-radius:6px}.dk-bs{font-size:.64rem;color:var(--muted,#9aa3c7);margin-top:2px}' +
    '.dk-trend{width:100%;height:auto;max-height:190px}.dk-ax{font-size:4px;fill:var(--muted,#9aa3c7)}.dk-tleg{display:flex;gap:12px;font-size:.7rem;margin-bottom:4px}.dk-tleg i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:4px}' +
    '.dk-tw{overflow-x:auto}.dk-t{width:100%;border-collapse:collapse;font-size:.74rem}.dk-t th{font-size:.66rem;color:var(--muted,#9aa3c7);text-align:left;padding:5px 4px;border-bottom:1px solid var(--border,rgba(255,255,255,.15))}.dk-t td{padding:6px 4px;border-bottom:1px solid var(--border,rgba(255,255,255,.08))}.dk-t .n{text-align:right;white-space:nowrap}.dk-t tr[data-dk-go]{cursor:pointer}.dk-t b.neg{color:#ff6b6b}.dk-t b.pos{color:#4fcf70}.dk-t summary{cursor:pointer;font-weight:700}.dk-sub{width:100%;margin:6px 0;font-size:.68rem}.dk-sub td,.dk-sub th{padding:2px 4px}' +
    '#ifx-dash-ov{position:fixed;inset:0;z-index:99990;background:var(--bg,#0e1020);color:var(--text,#fff);display:none;flex-direction:column}#ifx-dash-ov.open{display:flex}#ifx-dash-ov .dh{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid var(--border,rgba(255,255,255,.15))}#ifx-dash-ov .dh b{flex:1;font-size:1rem}#ifx-dash-ov .dx{background:none;border:0;color:inherit;font-size:1.4rem;cursor:pointer}#ifx-dash-ov .dp{display:flex;gap:6px;overflow-x:auto;padding:8px 14px}#ifx-dash-ov .db{flex:1;overflow-y:auto;padding:0 14px 90px}' +
    '.dk-chip{border:1px solid var(--border,rgba(255,255,255,.2));background:transparent;color:inherit;border-radius:999px;padding:6px 12px;font-size:.74rem;white-space:nowrap;cursor:pointer}.dk-chip.on{background:linear-gradient(135deg,#4d96ff,#b06aff);border-color:transparent;color:#fff;font-weight:800}' +
    '.dk-mini{border-radius:16px;padding:10px 12px;margin:0 0 12px;background:var(--card,rgba(255,255,255,.05));border:1px solid var(--border,rgba(255,255,255,.12))}.dk-mini h4{margin:0 0 4px;font-size:.84rem;display:flex;justify-content:space-between;align-items:center}.dk-open{border:0;border-radius:10px;padding:7px 12px;font-weight:800;font-size:.74rem;color:#fff;background:linear-gradient(135deg,#4d96ff,#b06aff);cursor:pointer}' +
    '.dk-all{display:grid;grid-template-columns:1fr;gap:10px}.dk-tile{border-radius:16px;padding:12px;background:var(--card,rgba(255,255,255,.05));border:1px solid var(--border,rgba(255,255,255,.12));cursor:pointer}.dk-tile h4{margin:0 0 4px;font-size:.88rem}.dk-hint{font-size:.7rem;color:var(--muted,#9aa3c7);margin:6px 0;padding:8px 10px;border-radius:10px;background:rgba(77,150,255,.1)}';
  function css() { if (D.getElementById('ifx-dash-css')) return; var s = D.createElement('style'); s.id = 'ifx-dash-css'; s.textContent = CSS; D.head.appendChild(s); }
  var ST = { mod: 'all', period: 'month', kind: null, busy: 0 };
  function ensure() {
    css(); var ov = D.getElementById('ifx-dash-ov'); if (ov) return ov;
    ov = D.createElement('div'); ov.id = 'ifx-dash-ov'; ov.innerHTML = '<div class="dh"><b id="dk-title">Dashboard</b><button class="dx" data-dk="close" aria-label="Close">×</button></div><div class="dp" id="dk-chips"></div><div class="db" id="dk-body"></div>';
    ov.addEventListener('click', function (e) {
      var t = e.target.closest('[data-dk],[data-dk-go],[data-dk-mod],[data-dk-kind],[data-dk-period]'); if (!t) return;
      if (t.dataset.dk === 'close') return close();
      if (t.dataset.dkPeriod) { ST.period = t.dataset.dkPeriod; return paint(); }
      if (t.dataset.dkMod) { ST.mod = t.dataset.dkMod; ST.kind = null; return paint(); }
      if (t.dataset.dkKind) { ST.kind = t.dataset.dkKind; return paint(); }
      if (t.dataset.dkGo && t.dataset.dkGo.indexOf('sq:') === 0) { var id = t.dataset.dkGo.slice(3); if (g(function () { return typeof switchSquad; }, '') === 'function') { close(); switchSquad(isNaN(+id) ? id : +id); } }
    });
    D.body.appendChild(ov); return ov;
  }
  function chips() {
    var h = PERIODS.map(function (p) { return '<button class="dk-chip' + (ST.period === p[0] ? ' on' : '') + '" data-dk-period="' + p[0] + '">' + p[1] + '</button>'; }).join('');
    return h;
  }
  async function paint() {
    var ov = ensure(), body = D.getElementById('dk-body'), my = ++ST.busy; D.getElementById('dk-chips').innerHTML = chips();
    body.innerHTML = '<p class="dk-empty">Loading…</p>';
    var m; try { m = await model(ST.mod, ST.period, ST.kind); } catch (e) { body.innerHTML = '<p class="dk-empty">Could not build the dashboard: ' + esc(e.message || e) + '</p>'; return; }
    if (my !== ST.busy) return;
    D.getElementById('dk-title').textContent = m.icon + ' ' + m.title + ' — dashboard';
    var nav = '';
    if (ST.mod === 'all') {
      body.innerHTML = '<div class="dk-all">' + m.all.map(function (x) { return '<div class="dk-tile" data-dk-mod="' + x.key + '"><h4>' + x.icon + ' ' + esc(x.title) + '</h4>' + kpiHtml(x.kpis.slice(0, 4)) + (x.err ? '<p class="dk-empty">' + esc(x.err) + '</p>' : '') + '<div class="dk-s" style="font-size:.7rem;color:var(--muted)">Tap for the full dashboard →</div></div>'; }).join('') + '</div>'; return;
    }
    if (m.kinds && m.kinds.length > 1) nav = '<div class="dp" style="padding:0 0 8px"><button class="dk-chip' + (m.kind === 'all' ? ' on' : '') + '" data-dk-kind="all">All kinds</button>' + m.kinds.map(function (k) { return '<button class="dk-chip' + (m.kind === k ? ' on' : '') + '" data-dk-kind="' + esc(k) + '">' + esc(k) + '</button>'; }).join('') + '</div>';
    body.innerHTML = '<button class="dk-chip" data-dk-mod="all" style="margin:4px 0">← All modules</button>' + nav + (m.hint ? '<div class="dk-hint">' + esc(m.hint) + '</div>' : '') + kpiHtml(m.kpis) + m.sections.join('');
  }
  function open(mod) { ST.mod = mod || 'all'; ST.kind = null; var ov = ensure(); ov.classList.add('open'); paint(); }
  function close() { var ov = D.getElementById('ifx-dash-ov'); if (ov) ov.classList.remove('open'); }
  /* inline strip for a module page */
  async function mount(mod, host) {
    if (!host) return; css(); host.className = (host.className || '') + ' dk-mini'; host.innerHTML = '<h4>📊 Dashboard <button class="dk-open" type="button">Full dashboard</button></h4><div class="dk-s">Loading…</div>';
    host.querySelector('.dk-open').onclick = function () { open(mod); };
    try { var m = await model(mod, 'month'); host.innerHTML = '<h4>📊 Dashboard · this month <button class="dk-open" type="button">Full dashboard</button></h4>' + kpiHtml(m.kpis) + (m.hint ? '<div class="dk-hint">' + esc(m.hint) + '</div>' : ''); host.querySelector('.dk-open').onclick = function () { open(mod); }; }
    catch (e) { host.innerHTML = '<h4>📊 Dashboard <button class="dk-open" type="button">Full dashboard</button></h4>'; host.querySelector('.dk-open').onclick = function () { open(mod); }; }
  }
  /* auto-mount on bill-tracker pages */
  var PAGEMOD = { home: 'bill', et: 'et', budget: 'budget', plans: 'plans', cards: 'cards' };
  function hostFor(page) {
    var pg = D.getElementById('page-' + page); if (!pg) return null; var id = 'dk-host-' + page, h = D.getElementById(id);
    if (!h) { h = D.createElement('div'); h.id = id; pg.insertBefore(h, pg.firstChild); }
    return h;
  }
  function boot() {
    css(); if (!D.getElementById('page-et')) return;     // bill-tracker.html only (squad.html mounts its own strip)
    var sp = W.switchPage; if (typeof sp === 'function' && !sp._dk) {   // function declaration => window property; inner calls resolve through window
      var f = function (name) { var r = sp.apply(this, arguments); if (PAGEMOD[name]) { var h = hostFor(name); if (h) mount(PAGEMOD[name], h); } return r; }; f._dk = 1; W.switchPage = f;
    }
    var dr = D.getElementById('drawer'); if (dr && !dr.querySelector('[data-dk-drawer]')) { var b = D.createElement('button'); b.className = 'drawer-item'; b.setAttribute('data-dk-drawer', '1'); b.textContent = '📊 Dashboard — all modules'; b.onclick = function () { if (typeof W.closeDrawer === 'function') W.closeDrawer(); open('all'); }; dr.insertBefore(b, dr.firstChild.nextSibling || null); }
    var h0 = hostFor('home'); if (h0) mount('bill', h0);
  }
  W.ifxDash = { open: open, close: close, mount: mount, model: model, range: range, _kit: { donut: donut, bars: bars, trend: trend, table: table, kpiHtml: kpiHtml } };
  if (D.readyState === 'complete') setTimeout(boot, 0); else W.addEventListener('load', function () { setTimeout(boot, 0); });
})();
