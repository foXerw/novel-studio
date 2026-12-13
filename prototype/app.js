/* Novel Studio 蓝图 demo —— 只有屏幕导航，没有业务功能。 */
(function () {
  const screens = Array.from(document.querySelectorAll('.screen'));
  const order = screens.map((s) => s.id);
  const navButtons = Array.from(document.querySelectorAll('#protoNav [data-screen]'));
  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  function show(id, opts) {
    if (!order.includes(id)) return;
    screens.forEach((s) => s.classList.toggle('active', s.id === id));
    navButtons.forEach((b) => b.classList.toggle('active', b.dataset.screen === id));
    const stage = document.querySelector('.proto-stage');
    if (stage) stage.scrollTop = 0;
    if (!opts || !opts.silent) {
      try { history.replaceState(null, '', '#' + id); } catch (_) { /* file:// is fine */ }
    }
  }

  function currentId() {
    const active = screens.find((s) => s.classList.contains('active'));
    return active ? active.id : order[0];
  }

  function move(delta) {
    const i = order.indexOf(currentId());
    const next = order[Math.max(0, Math.min(order.length - 1, i + delta))];
    if (next && next !== currentId()) show(next);
  }

  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1600);
  }

  navButtons.forEach((btn) => {
    btn.addEventListener('click', () => show(btn.dataset.screen));
  });

  document.addEventListener('click', (e) => {
    const goto = e.target.closest('[data-goto]');
    if (goto) {
      e.preventDefault();
      show(goto.dataset.goto);
      return;
    }
    const action = e.target.closest('.proto-action');
    if (action) {
      e.preventDefault();
      toast('静态原型：此操作不执行');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.target && e.target.matches('input, textarea, select')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); move(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); move(-1); }
  });

  const themeBtn = document.getElementById('themeToggle');
  if (themeBtn) {
    const apply = (dark) => {
      document.body.dataset.theme = dark ? 'dark' : 'light';
      themeBtn.textContent = dark ? '切换浅色' : '切换深色';
    };
    const params = new URLSearchParams(location.search);
    let dark = params.get('theme') === 'dark';
    if (!params.get('theme')) {
      try { dark = localStorage.getItem('ns-proto-theme') === 'dark'; } catch (_) {}
    }
    apply(dark);
    themeBtn.addEventListener('click', () => {
      dark = document.body.dataset.theme !== 'dark';
      apply(dark);
      try { localStorage.setItem('ns-proto-theme', dark ? 'dark' : 'light'); } catch (_) {}
    });
  }

  const hash = (location.hash || '').replace('#', '');
  show(order.includes(hash) ? hash : order[0], { silent: true });
  window.addEventListener('hashchange', () => {
    const id = (location.hash || '').replace('#', '');
    if (order.includes(id)) show(id, { silent: true });
  });
})();
