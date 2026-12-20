'use strict';
// 开发页入口：看板列表的加载与全部编辑操作（新建/删除/重命名/设置/导出）
const $ = (s) => document.querySelector(s);

async function api(path, opts) {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || '请求失败');
  return data;
}

function json(method, body) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function loadBoards() {
  const [settings, boards] = await Promise.all([api('api/settings'), api('api/boards')]);
  return { settings, boards };
}

function renderBoards(boards) {
  const box = $('#boards');
  box.innerHTML = '';
  $('#empty-tip').hidden = boards.length > 0;
  if (!boards.length) $('#empty-tip').textContent = '还没有看板，先新建一个吧。';
  for (const b of boards) {
    const card = document.createElement('div');
    card.className = 'board-card';
    card.dataset.name = b.name;

    const head = document.createElement('div');
    head.className = 'board-card-head';

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = false;
    check.className = 'export-check';
    check.title = '选择要导出的看板';

    const a = document.createElement('a');
    a.href = 'board.html?name=' + encodeURIComponent(b.name);
    a.textContent = b.title;

    head.append(check, a);

    const small = document.createElement('small');
    small.textContent = b.name;

    const ops = document.createElement('div');
    ops.className = 'board-card-ops';

    const rename = document.createElement('button');
    rename.textContent = '重命名';
    rename.onclick = async () => {
      const newName = prompt('看板文件名（用于链接与导出文件名）', b.name);
      if (!newName || !newName.trim() || newName.trim() === b.name) return;
      try {
        await api('api/boards/' + encodeURIComponent(b.name) + '/rename', json('POST', { newName: newName.trim() }));
        location.reload();
      } catch (e) {
        alert('重命名失败：' + e.message);
      }
    };

    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = '删除';
    del.onclick = async () => {
      if (!confirm('确定删除看板「' + b.title + '」？文件 data/boards/' + b.name + '.md 会被删除，不可恢复。')) return;
      try {
        await api('api/boards/' + encodeURIComponent(b.name), { method: 'DELETE' });
        location.reload();
      } catch (e) {
        alert('删除失败：' + e.message);
      }
    };

    ops.append(rename, del);
    card.append(head, small, ops);
    box.append(card);
  }
}

function applySearch() {
  const q = $('#search-input').value.trim().toLowerCase();
  for (const card of $('#boards').querySelectorAll('.board-card')) {
    const hay = (card.dataset.name + ' ' + card.querySelector('a').textContent).toLowerCase();
    card.hidden = !!q && !hay.includes(q);
  }
}

// 未勾选任何看板 = 导出全部
function updateExportLabel() {
  const n = document.querySelectorAll('.export-check:checked').length;
  $('#export-btn').textContent = n ? '导出选中看板（' + n + '）' : '导出全部看板';
}

async function init() {
  let data;
  try {
    data = await loadBoards();
  } catch (e) {
    $('#empty-tip').hidden = false;
    $('#empty-tip').textContent = '加载失败：' + e.message;
    return;
  }

  document.title = data.settings.title;
  $('#app-title').textContent = data.settings.title;
  renderBoards(data.boards);
  $('#search-input').oninput = applySearch;
  applySearch();
  updateExportLabel();
  $('#boards').addEventListener('change', (e) => {
    if (e.target.classList.contains('export-check')) updateExportLabel();
  });

  $('#new-form').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('#new-name').value.trim();
    if (!name) return;
    try {
      const r = await api('api/boards', json('POST', { name }));
      location.href = 'board.html?name=' + encodeURIComponent(r.name);
    } catch (err) {
      alert('新建失败：' + err.message);
    }
  };

  $('#settings-btn').onclick = () => {
    const p = $('#settings-panel');
    p.hidden = !p.hidden;
    $('#setting-title').value = data.settings.title;
    $('#setting-columns').value = data.settings.defaultColumns.join(', ');
    $('#setting-site-url').value = data.settings.siteUrl || '';
  };

  $('#settings-cancel').onclick = () => {
    $('#settings-panel').hidden = true;
  };

  $('#settings-save').onclick = async () => {
    const settings = {
      title: $('#setting-title').value.trim(),
      defaultColumns: $('#setting-columns').value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      siteUrl: $('#setting-site-url').value.trim()
    };
    try {
      data.settings = await api('api/settings', json('PUT', settings));
      $('#settings-panel').hidden = true;
      $('#app-title').textContent = data.settings.title;
      document.title = data.settings.title;
    } catch (e) {
      alert('保存失败：' + e.message);
    }
  };

  $('#export-btn').onclick = async () => {
    // 一个都没勾选 = 导出全部（服务端按空列表处理）
    const boardNames = [...document.querySelectorAll('.board-card')]
      .filter((card) => card.querySelector('.export-check').checked)
      .map((card) => card.dataset.name);

    const btn = $('#export-btn');
    btn.disabled = true;
    btn.textContent = '导出中…';
    try {
      const r = await api('api/export', json('POST', { boards: boardNames }));
      alert('已导出 ' + r.boards + ' 个看板到 output/ 目录（output/index.html 为列表，output/boards/ 下每个看板一个页面），可直接部署到 GitHub Pages。');
    } catch (e) {
      alert('导出失败：' + e.message);
    } finally {
      btn.disabled = false;
      updateExportLabel();
    }
  };
}

init();
