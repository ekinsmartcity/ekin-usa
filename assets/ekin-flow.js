/* Ekin — scroll feel for every page.
   1) Mouse wheel glides instead of stepping (touchpads, touch, keyboard and scrollbar stay native).
   2) Content rises in softly; cards in a row follow one another.
   Tune GLIDE (lower = longer glide). Remove the <script> tag to turn everything off. */
(function () {
  'use strict';
  if (!window.matchMedia || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  var GLIDE = 6.5, EASE = 'cubic-bezier(.16,1,.3,1)', root = document.documentElement;

  /* ---------- soft reveals ---------- */
  var st = document.createElement('style');
  st.textContent = '.reveal{transition-duration:1.1s;transition-timing-function:' + EASE + '}';
  document.head.appendChild(st);

  if ('IntersectionObserver' in window && Element.prototype.animate) {
    var ROWS = '.ws-grid,.pe-cards,.awards-grid,.stats,.ab-grid,.off-list,.partner-grid';
    var SOLO = '.home-intro,.pe-head,.ms-off-lead,.ms-statement p,.ms-p,.xs-intro>*';
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        var row = e.target.matches(ROWS), kids = row ? [].slice.call(e.target.children) : [e.target];
        e.target.style.removeProperty('opacity');
        kids.forEach(function (k, i) {
          k.animate([{ opacity: 0, transform: 'translateY(32px)' }, { opacity: 1, transform: 'none' }],
            { duration: 1100, delay: Math.min(i, 8) * 80, easing: EASE, fill: 'backwards' });
        });
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    [].forEach.call(document.querySelectorAll(ROWS + ',' + SOLO), function (el) {
      if (el.getBoundingClientRect().top < innerHeight) return; // already on screen: leave alone
      if (!el.classList.contains('reveal')) el.style.opacity = '0';
      io.observe(el);
    });
  }

  /* ---------- wheel glide (mouse only) ---------- */
  if (!matchMedia('(hover:hover) and (pointer:fine)').matches) return;
  var target = 0, cur = 0, set = 0, raf = 0, last = 0;
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  function limit() { return root.scrollHeight - innerHeight; }
  function step(now) {
    if (Math.abs(scrollY - set) > 2) { raf = 0; return; } // something else moved the page
    var dt = Math.min(.05, (now - last) / 1000); last = now;
    cur += (target - cur) * (1 - Math.exp(-dt * GLIDE));
    var end = Math.abs(target - cur) < .5; if (end) cur = target;
    window.scrollTo({ top: cur, behavior: 'instant' }); set = scrollY;
    raf = end ? 0 : requestAnimationFrame(step);
  }
  function ownScroller(e) { // lists, menus and dialogs that scroll by themselves
    for (var n = e.target; n && n.nodeType === 1 && n !== document.body && n !== root; n = n.parentElement) {
      if (n.scrollHeight <= n.clientHeight + 1) continue;
      var cs = getComputedStyle(n);
      if (!/auto|scroll/.test(cs.overflowY)) continue;
      if (/contain|none/.test(cs.overscrollBehaviorY)) return true;
      if (e.deltaY > 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0) return true;
    }
    return false;
  }
  function isMouse(e) { var w = Math.abs(e.wheelDeltaY || 0); return e.deltaMode === 1 || (w >= 120 && w % 120 === 0); }
  addEventListener('wheel', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey || e.metaKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    if (!isMouse(e)) { stop(); return; }
    if (getComputedStyle(document.body).overflowY === 'hidden' || getComputedStyle(root).overflowY === 'hidden' || ownScroller(e)) { stop(); return; }
    e.preventDefault();
    var d = e.deltaMode === 1 ? e.deltaY * 34 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY;
    if (!raf || Math.abs(scrollY - set) > 2) { stop(); cur = target = set = scrollY; last = performance.now(); }
    target = Math.max(0, Math.min(limit(), target + d));
    if (!raf) raf = requestAnimationFrame(step);
  }, { passive: false });
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (t) { addEventListener(t, stop, { passive: true }); });
})();
