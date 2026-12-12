/* iFiNeX v15.0 — "Download the Android app" button for the website.
   Asks GitHub for the newest published release of the app repository and opens its .apk (falls back to the releases page).
   Hidden inside the Android app itself (it is already installed there). Nothing is sent to GitHub except the normal request. */
(function (W, D) {
  'use strict';
  var REPO = 'SquadSplit/iFiNeX-Mobile';
  function isNative() { try { return !!(W.Capacitor && W.Capacitor.isNativePlatform && W.Capacitor.isNativePlatform()); } catch (e) { return false; } }
  function toast(m) { try { if (typeof W.showToast === 'function') W.showToast(m); else if (typeof W.toast === 'function') W.toast(m); } catch (e) {} }
  async function latest() {
    try {
      var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 8000);
      var r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' }, signal: ctl.signal, credentials: 'omit' });
      clearTimeout(t); if (!r.ok) throw new Error('http_' + r.status);
      var j = await r.json(), apks = (j.assets || []).filter(function (a) { return /\.apk$/i.test(a.name || '') && /^https:\/\/github\.com\//.test(a.browser_download_url || ''); });
      apks.sort(function (a, b) { return (/debug/i.test(a.name) ? 1 : 0) - (/debug/i.test(b.name) ? 1 : 0); });   // prefer the release build
      return { tag: j.tag_name || '', url: apks.length ? apks[0].browser_download_url : '' };
    } catch (e) { return null; }
  }
  var SITE = 'https://squadsplit.github.io';   // fixed: inside the Android app location.origin is not a public address
  function shareText() { return 'Get the iFiNeX app (Android) — tap to download: ' + SITE + '/get-app.html'; }
  var api = {
    repo: REPO,
    shareUrl: SITE + '/get-app.html',
    // Share this app: opens the phone's share sheet; the link opens a page that goes straight to the newest APK download
    share: async function () {
      var t = shareText();
      try { if (navigator.share) { await navigator.share({ title: 'iFiNeX app', text: t, url: SITE + '/get-app.html' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
      try { await navigator.clipboard.writeText(t); toast('📋 App download link copied — paste it in any chat'); return; } catch (e) {}
      try { W.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank', 'noopener'); } catch (e) { W.prompt('Copy this link:', t); }
    },
    visible: function () { return !isNative(); },
    latest: latest,
    go: async function () {
      toast('📲 Finding the latest app…');
      var l = await latest(), u = (l && l.url) || ('https://github.com/' + REPO + '/releases/latest');
      if (!(l && l.url)) toast('Opening the download page…');
      W.open(u, '_blank', 'noopener');
    },
    mount: function (id) {
      var h = typeof id === 'string' ? D.getElementById(id) : id; if (!h || !api.visible()) return;
      h.textContent = '';
      var b = D.createElement('button'); b.type = 'button'; b.textContent = '📲 Get the Android app';
      b.style.cssText = 'padding:10px 16px;border-radius:12px;border:1px solid var(--border,rgba(255,255,255,.2));background:var(--card2,rgba(255,255,255,.06));color:var(--text,inherit);font-weight:800;font-size:.82rem;cursor:pointer';
      b.onclick = api.go; h.appendChild(b);
      var p = D.createElement('div'); p.textContent = 'Or just keep using this page — both work with the same sign-in.'; p.style.cssText = 'font-size:.68rem;color:var(--muted,#9aa3c7);margin-top:6px'; h.appendChild(p);
    }
  };
  W.ifxGetApp = api;
})(window, document);
