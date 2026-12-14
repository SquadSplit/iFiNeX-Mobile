/* ifinex-nav.js  v15.4 — Back + Home on every screen, and in-app history.
   • ← Back and 🏠 Home buttons sit in the header of the Hub / Bill Tracker and of Squad Split.
   • Every screen change and every pop-up (menu, panel, admin, sheet, dialog) is recorded as a browser-history step, so the phone's Back key
     (Android), the browser Back button and the ← button all go to the PREVIOUS screen instead of leaving the app. At the very first screen Back leaves as usual.
   Nothing here changes data. If anything fails, the app simply behaves as before. */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.ifxNav) return;
  var trail = [], popping = false, silent = 0, openSet = new Set(), booted = false;
  var NOHIST = false;   // demo frame: the browser history cannot be used there, so keep the trail inside the page only
  try { NOHIST = !!(W.__ifxDemoLoad || (W.parent !== W && W.parent.__ifxDemoLoad)); } catch (e) {}
  var HAS_SWITCH = typeof W.switchPage === 'function', HAS_SHOW = typeof W.showPage === 'function';
  var IS_SQ = !HAS_SWITCH && HAS_SHOW;               // Squad Split page
  var PAGEFN = HAS_SWITCH ? 'switchPage' : (HAS_SHOW ? 'showPage' : '');
  var ROOT = IS_SQ ? 'home' : 'hub';
  var SEL = '.modal-overlay,#admin-overlay,.admin-overlay,.drawer,.notif-panel,.ntf-panel,.sq-sheet,.ifxBackup,.ifxGDrive,.ifxCompare,.ifxXfer,.ifxUpdate,.ifxBR,[id^="ifx-"]';

  function curPage() { var p = D.querySelector('.page.active'); return p && p.id ? p.id.replace(/^page-/, '') : ''; }
  function isOpen(el) { var c = el.classList; return c.contains('open') || ((el.id === 'admin-overlay' || c.contains('admin-overlay')) && c.contains('active')); }
  function hist(fn) { try { fn(); } catch (e) {} }
  function push(e) { trail.push(e); if (!NOHIST) hist(function () { history.pushState({ ifx: trail.length }, ''); }); refresh(); }

  function closeOv(el) {
    if (!el || !isOpen(el)) return;
    var id = el.id, c = el.classList;
    try {
      if ((id === 'admin-overlay' || c.contains('admin-overlay')) && typeof W.closeAdmin === 'function') { W.closeAdmin(); }
      else if (c.contains('drawer') && typeof W.closeDrawer === 'function') { W.closeDrawer(); }
      else if (c.contains('notif-panel') && typeof W.closeNotifPanel === 'function') { W.closeNotifPanel(); }
      else if (c.contains('ntf-panel') && typeof W.toggleNtf === 'function') { W.toggleNtf(); }
      else if (c.contains('sq-sheet') && typeof W.closeSqSheet === 'function') { W.closeSqSheet(); }
      else {
        var b = el.querySelector('[data-close],[onclick*="close" i],[onclick*="hide" i],.close,.x,button[aria-label*="lose" i]');
        if (b) b.click();
      }
    } catch (e) {}
    if (isOpen(el)) { el.classList.remove('open'); if (id === 'admin-overlay' || c.contains('admin-overlay')) c.remove('active'); }
    D.querySelectorAll('[class*="scrim"].open').forEach(function (s) { if (!D.querySelector('.drawer.open,.notif-panel.open,.ntf-panel.open,.sq-sheet.open')) s.classList.remove('open'); });
  }

  function goPage(name) {
    var f = W[PAGEFN]; if (typeof f !== 'function' || !name) return;
    var b = D.querySelector('.nav-btn[onclick*="\'' + name + '\'"]');
    f(name, b || undefined);
  }

  // ---- record screen changes
  function wrapPage() {
    var f = W[PAGEFN]; if (typeof f !== 'function' || f.__ifxw) return;
    var w = function () {
      var from = curPage(), r = f.apply(this, arguments), to = curPage();
      if (booted && !popping && from && to && to !== from) push({ t: 'p', from: from });
      refresh(); return r;
    };
    w.__ifxw = 1; W[PAGEFN] = w;
  }

  // ---- record pop-ups opening / closing
  function seen(el) {
    var open = isOpen(el), had = openSet.has(el);
    if (open && !had) { openSet.add(el); if (booted && !popping) push({ t: 'o', el: el }); }
    else if (!open && had) {
      openSet.delete(el);
      for (var i = trail.length - 1; i >= 0; i--) {
        if (trail[i].t === 'o' && trail[i].el === el) {
          if (i === trail.length - 1) { trail.pop(); if (!NOHIST) { silent++; hist(function () { history.back(); }); } } else { trail[i].dead = true; }
          break;
        }
      }
      refresh();
    }
  }
  function scan(n) { if (n.nodeType !== 1) return; if (n.matches && n.matches(SEL)) seen(n); if (n.querySelectorAll) n.querySelectorAll(SEL).forEach(seen); }
  function observe() {
    try {
      new MutationObserver(function (ms) {
        ms.forEach(function (m) {
          if (m.type === 'attributes') { if (m.target.matches && m.target.matches(SEL)) seen(m.target); }
          else m.addedNodes.forEach(scan);
        });
      }).observe(D.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    } catch (e) {}
  }

  // ---- the Back key / button
  function undo() {
    var e = trail.pop();
    while (e && e.dead) e = trail.pop();
    if (!e) return false;
    popping = true;
    try { if (e.t === 'o') closeOv(e.el); else goPage(e.from); } finally { popping = false; }
    refresh(); return true;
  }
  W.addEventListener('popstate', function () {
    if (NOHIST) return;
    if (silent > 0) { silent--; return; }
    if (!undo()) { var st = history.state; if (st && st.ifx) hist(function () { history.back(); }); }   // stale entry from an earlier visit: skip it
  });

  function closeAllOverlays() { for (var i = trail.length - 1; i >= 0; i--) { var e = trail[i]; if (e.t === 'o' && !e.dead) closeOv(e.el); } }

  var api = W.ifxNav = {
    back: function () {
      if (trail.length) { if (NOHIST) undo(); else hist(function () { history.back(); }); return; }
      if (IS_SQ) { location.href = 'bill-tracker.html'; return; }
      if (curPage() && curPage() !== ROOT) { goPage(ROOT); return; }
      if (history.length > 1) { hist(function () { history.back(); }); }
    },
    home: function () {
      closeAllOverlays();
      if (IS_SQ) { location.href = 'bill-tracker.html'; return; }
      if (curPage() !== ROOT) goPage(ROOT);
      try { W.scrollTo(0, 0); } catch (e) {}
    },
    depth: function () { return trail.length; }
  };

  // ---- buttons
  function refresh() {
    var b = D.getElementById('ifx-nb-back'); if (!b) return;
    var atStart = !trail.length && !IS_SQ && (!curPage() || curPage() === ROOT) && history.length <= 1;
    b.style.opacity = atStart ? '.4' : '1'; b.disabled = false; b.setAttribute('aria-disabled', atStart ? 'true' : 'false');
    var h = D.getElementById('ifx-nb-home'); if (h) h.style.opacity = (!IS_SQ && curPage() === ROOT && !trail.length) ? '.55' : '1';
  }
  function inject() {
    var hd = D.querySelector('.app-header'); if (!hd || D.getElementById('ifx-nb-back')) return;
    var st = D.createElement('style');
    st.textContent = '.ifx-nb{flex:0 0 auto;width:36px;height:36px;border-radius:12px;border:1px solid var(--border,#333);background:var(--card2,#1c1c33);color:var(--text,#fff);font-size:1.05rem;line-height:1;cursor:pointer;padding:0;-webkit-tap-highlight-color:transparent}.ifx-nb:active{transform:scale(.94)}@media(max-width:480px){.app-header .hd-word{display:none!important}.ifx-nb{width:34px;height:34px}}';
    D.head.appendChild(st);
    var back = D.createElement('button'); back.id = 'ifx-nb-back'; back.className = 'ifx-nb'; back.type = 'button'; back.title = 'Back'; back.setAttribute('aria-label', 'Back'); back.textContent = '←';
    var home = D.createElement('button'); home.id = 'ifx-nb-home'; home.className = 'ifx-nb'; home.type = 'button'; home.title = 'Home (iFiNeX Hub)'; home.setAttribute('aria-label', 'Home'); home.textContent = '🏠';
    back.addEventListener('click', function (e) { e.preventDefault(); api.back(); });
    home.addEventListener('click', function (e) { e.preventDefault(); api.home(); });
    var hamb = hd.querySelector('.hamb'); if (hamb && hamb.nextSibling) { hd.insertBefore(back, hamb.nextSibling); hd.insertBefore(home, back.nextSibling); } else { hd.insertBefore(home, hd.firstChild); hd.insertBefore(back, hd.firstChild); }
    refresh();
  }

  function start() {
    if (!PAGEFN) { HAS_SWITCH = typeof W.switchPage === 'function'; HAS_SHOW = typeof W.showPage === 'function'; IS_SQ = !HAS_SWITCH && HAS_SHOW; PAGEFN = HAS_SWITCH ? 'switchPage' : (HAS_SHOW ? 'showPage' : ''); ROOT = IS_SQ ? 'home' : 'hub'; }
    if (!NOHIST) hist(function () { history.replaceState({ ifxroot: 1 }, ''); });
    wrapPage(); observe(); inject();
    D.querySelectorAll(SEL).forEach(seen);
    setTimeout(function () { booted = true; }, 2500);   // ignore the app's own start-up screen changes
    // the header is rebuilt after login on some screens: keep the buttons present
    var tries = 0, t = setInterval(function () { inject(); if (++tries > 40) clearInterval(t); }, 500);
  }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', start); else start();
})();
