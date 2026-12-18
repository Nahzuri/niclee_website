// niclee.co: theme toggle, keyboard-accessible lightbox, and lazy play-on-view videos. No dependencies.
(function () {
  var root = document.documentElement;

  // Theme: follows the system by default; the toggle stores an override.
  var btn = document.querySelector('[data-theme-toggle]');
  function current() {
    var t = root.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function label() {
    if (!btn) return;
    var isDark = current() === 'dark';
    btn.textContent = isDark ? 'Light' : 'Dark';
    btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  }
  if (btn) {
    label();
    btn.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch (e) {}
      label();
    });
  }

  // Keyboard-accessible lightbox for still images.
  var dlg = document.createElement('dialog');
  dlg.className = 'lb';
  dlg.setAttribute('aria-label', 'Enlarged image');
  dlg.innerHTML = '<img alt=""><p class="t-small i"></p>';
  document.body.appendChild(dlg);
  var big = dlg.querySelector('img'), cap = dlg.querySelector('p');
  var opener = null;

  function openLightbox(img) {
    if (!dlg.showModal) return;
    opener = img;
    big.src = img.currentSrc || img.src;
    big.alt = img.alt;
    var fc = img.closest('figure').querySelector('figcaption');
    cap.textContent = fc ? fc.textContent : '';
    dlg.showModal();
  }

  document.querySelectorAll('figure.zoom img').forEach(function (img) {
    img.setAttribute('tabindex', '0');
    img.setAttribute('role', 'button');
    img.addEventListener('click', function () { openLightbox(img); });
    img.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openLightbox(img);
      }
    });
  });

  dlg.addEventListener('click', function () { dlg.close(); });
  dlg.addEventListener('close', function () {
    if (opener && opener.focus) opener.focus();
  });

  // Videos: lazy play only on viewport entry; disabled when user prefers reduced motion.
  var vids = document.querySelectorAll('video[data-autoplay]');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  vids.forEach(function (v) { v.muted = true; });
  if (!reducedMotion && vids.length && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.play().catch(function () {}); }
        else { e.target.pause(); }
      });
    }, { threshold: 0.1 });
    vids.forEach(function (v) { io.observe(v); });
  }
})();
