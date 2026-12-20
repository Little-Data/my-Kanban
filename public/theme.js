'use strict';
// 主题：默认跟随系统；点击循环 跟随系统 → 浅色 → 深色，选择存 localStorage（导出页同样生效）
// URL 带 theme 参数时（嵌入代码指定）以参数为准，不读写本地存储，并隐藏切换按钮
(function () {
  const KEY = 'kanban-theme';
  const order = ['system', 'light', 'dark'];
  const labels = { system: '跟随系统', light: '浅色', dark: '深色' };

  const urlTheme = new URLSearchParams(location.search).get('theme');
  const fixedByUri = order.includes(urlTheme);
  let cur = 'system';
  if (fixedByUri) {
    cur = urlTheme;
  } else {
    try {
      cur = localStorage.getItem(KEY) || 'system';
    } catch (e) {
      /* 隐私模式下不可用，退回跟随系统 */
    }
    if (!order.includes(cur)) cur = 'system';
  }

  function apply() {
    if (cur === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = cur;
    const btn = document.getElementById('theme-btn');
    if (btn) {
      btn.hidden = fixedByUri;
      btn.textContent = labels[cur];
    }
  }
  apply();

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('#theme-btn');
    if (!btn || fixedByUri) return;
    cur = order[(order.indexOf(cur) + 1) % order.length];
    try {
      localStorage.setItem(KEY, cur);
    } catch (e2) {
      /* 忽略 */
    }
    apply();
  });
})();
