/* Certified skin mode controller (main-street/main-warm). External file so the
   CSP never needs an inline script for it. Mode lives in memory first; storage
   is best-effort persistence only. */
(function () {
  var KEY = 'lwt-skin-mode';
  var COLORS = { light: '#ffffff', paper: '#fdfaf6', dark: '#1c1417' };
  var root = document.documentElement;
  var mode = 'system';
  function valid(m) { return m === 'system' || m === 'light' || m === 'paper' || m === 'dark'; }
  try {
    var saved = window.localStorage.getItem(KEY);
    if (valid(saved)) mode = saved;
  } catch (e) { /* storage blocked: stay in memory */ }
  var mq = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function resolved() {
    if (mode === 'light' || mode === 'paper' || mode === 'dark') return mode;
    return mq && mq.matches ? 'dark' : 'paper';
  }
  function apply() {
    var r = resolved();
    root.setAttribute('data-mode', r);
    root.setAttribute('data-mode-pref', mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta && document.head) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    if (meta) meta.setAttribute('content', COLORS[r]);
    try {
      window.dispatchEvent(new CustomEvent('lwt-skin-change', { detail: { mode: mode, resolved: r } }));
    } catch (e) { /* no CustomEvent */ }
  }
  function setMode(next) {
    if (!valid(next)) return;
    mode = next;
    try { window.localStorage.setItem(KEY, next); } catch (e) { /* pinned in memory */ }
    apply();
  }
  if (mq) {
    var onChange = function () { if (mode === 'system') apply(); };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
  }
  window.lwtSkin = { setMode: setMode, getMode: function () { return mode; }, getResolved: resolved };
  apply();
})();
