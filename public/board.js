'use strict';
// 开发页入口：所有编辑行为（保存、拖拽、弹窗编辑、图片上传、源码模式）
// 通过 board-core.js 的扩展钩子挂载，仅开发环境加载

let saveTimer = null;
let lastDragAt = 0;
let detailMode = 'preview';
let descMode = 'preview';
let insertTarget = null;

async function api(path, opts) {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || '请求失败');
  return data;
}

function setStatus(text) {
  $('#save-status').textContent = text;
}

function syncFromDom() {
  state.columns = [...$('#board').querySelectorAll(':scope > .column')].map((el) => ({
    name: el._col.name,
    text: el._col.text,
    cards: [...el.querySelectorAll('.card')].map((c) => c._card)
  }));
}

function scheduleSave() {
  syncFromDom();
  applySearch();
  setStatus('保存中…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 400);
}

async function save() {
  const md = BoardMD.serialize(state);
  try {
    await api('api/boards/' + encodeURIComponent(boardName), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ md })
    });
    setStatus('已保存');
  } catch (e) {
    setStatus('保存失败：' + e.message);
  }
}

function trimLines(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}

function showSource() {
  $('#board').hidden = true;
  $('#board-desc').hidden = true;
  $('#board-desc-empty').hidden = true;
  $('#source-view').hidden = false;
}

function addColumn() {
  const name = prompt('列名');
  if (!name || !name.trim()) return;
  state.columns.push({ name: name.trim(), text: [], cards: [] });
  render();
  scheduleSave();
}

function refreshCard() {
  if (!editingCard) return;
  const nel = cardEl(editingCard._card);
  editingCard.replaceWith(nel);
  editingCard = nel;
}

/* ---------- 卡片详情弹窗（编辑） ---------- */

function openDetail(el) {
  setDetailMode('preview');
  showDetail(el);
}

function setDetailMode(mode) {
  detailMode = mode;
  const src = mode === 'source';
  detailModalLocked = src;
  $('#detail-source').hidden = !src;
  $('#detail-preview').hidden = src;
  $('#detail-subtask').hidden = src;
  $('#detail-mode-btn').hidden = src;
  // 图片插入只在编辑（源码）模式下出现
  $('#detail-upload').hidden = !src;
  $('#detail-imgurl').hidden = !src;
  if (src) {
    $('#detail-text').value = BoardMD.cardToMd(editingCard._card);
    updateDetailLive();
  }
}

// 源码编辑时的实时预览：改完立刻能看到效果，不必先点应用
function updateDetailLive() {
  $('#detail-live').innerHTML = parseMd($('#detail-text').value);
}

function addSubtask() {
  const input = $('#subtask-input');
  const text = input.value.trim();
  if (!text || !editingCard) return;
  const card = editingCard._card;
  card.body = BoardMD.addTask(card.body, text);
  input.value = '';
  refreshCard();
  renderDetail();
  scheduleSave();
}

function bindDetail() {
  $('#detail-title').title = '双击重命名卡片';
  $('#detail-mode-btn').onclick = () => setDetailMode('source');
  $('#detail-revert').onclick = () => setDetailMode('preview');
  $('#detail-text').oninput = updateDetailLive;

  $('#detail-apply').onclick = () => {
    const card = BoardMD.cardFromMd($('#detail-text').value);
    if (!card.title.trim()) {
      alert('第一行需要是「- [ ] 卡片标题」格式，且标题不能为空');
      return;
    }
    const target = editingCard._card;
    target.done = card.done;
    target.title = card.title;
    target.body = card.body;
    refreshCard();
    setDetailMode('preview');
    renderDetail();
    scheduleSave();
  };

  $('#detail-delete').onclick = () => {
    if (!confirm('删除卡片「' + editingCard._card.title + '」？')) return;
    editingCard.remove();
    closeDetail();
    refreshCounts();
    scheduleSave();
  };

  $('#detail-title').ondblclick = () => {
    const card = editingCard._card;
    const title = prompt('卡片标题', card.title);
    if (!title || !title.trim()) return;
    card.title = title.trim();
    refreshCard();
    renderDetail();
    scheduleSave();
  };

  $('#subtask-add').onclick = addSubtask;
  $('#subtask-input').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSubtask();
    }
  };

  // 预览里的子任务：勾选立即切换删除线（改名请用编辑源码）
  $('#detail-preview').addEventListener('change', (e) => {
    const t = e.target;
    if (!t.matches('input[data-task]') || !editingCard) return;
    const card = editingCard._card;
    const line = BoardMD.taskLineIndexes(card.body)[Number(t.dataset.task)];
    card.body = BoardMD.setTaskDone(card.body, line, t.checked);
    t.closest('.task-item').classList.toggle('done', t.checked);
    refreshCard();
    scheduleSave();
  });

  $('#detail-preview').addEventListener('click', (e) => {
    const del = e.target.closest('.task-del');
    if (!del || !editingCard) return;
    const card = editingCard._card;
    const line = BoardMD.taskLineIndexes(card.body)[Number(del.dataset.task)];
    const text = card.body[line].replace(/^- \[[ xX]\]\s?/, '');
    if (!confirm('删除子任务「' + text + '」？')) return;
    card.body = BoardMD.removeTask(card.body, line);
    refreshCard();
    renderDetail();
    scheduleSave();
  });
}

/* ---------- 看板描述弹窗 ---------- */

function openDesc() {
  setDescMode('preview');
  renderDescModal();
  $('#desc-modal').hidden = false;
}

function renderDescModal() {
  const text = state.desc.join('\n');
  $('#desc-preview').innerHTML = text.trim() ? parseMd(text) : '<p class="empty">暂无描述</p>';
}

function setDescMode(mode) {
  descMode = mode;
  const src = mode === 'source';
  $('#desc-source').hidden = !src;
  $('#desc-preview').hidden = src;
  $('#desc-mode-btn').hidden = src;
  // 图片插入只在编辑（源码）模式下出现
  $('#desc-upload').hidden = !src;
  $('#desc-imgurl').hidden = !src;
  if (src) $('#desc-text').value = state.desc.join('\n');
}

function bindDesc() {
  $('#board-desc').onclick = openDesc;
  $('#board-desc-empty').onclick = openDesc;
  $('#desc-mode-btn').onclick = () => setDescMode('source');
  $('#desc-close').onclick = () => {
    $('#desc-modal').hidden = true;
  };
  $('#desc-revert').onclick = () => setDescMode('preview');
  $('#desc-apply').onclick = () => {
    state.desc = trimLines($('#desc-text').value);
    updateDescDom();
    setDescMode('preview');
    renderDescModal();
    scheduleSave();
  };
  $('#desc-modal').onclick = (e) => {
    if (e.target === e.currentTarget && descMode === 'preview') $('#desc-modal').hidden = true;
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#desc-modal').hidden) $('#desc-modal').hidden = true;
  });
}

/* ---------- 图片：上传、链接 ---------- */

function insertAtCursor(ta, text) {
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
  ta.selectionStart = ta.selectionEnd = s + text.length;
  ta.focus();
}

// 图片必须单独成行：否则会粘进行尾（如标题行），markdown 失效导致图片不显示
function insertOnOwnLine(ta, md) {
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const before = ta.value.slice(0, s);
  const after = ta.value.slice(e);
  const text =
    (before && !before.endsWith('\n') ? '\n' : '') + md + (after && !after.startsWith('\n') ? '\n' : '');
  insertAtCursor(ta, text);
}

function appendMdLine(lines, md) {
  const needBlank = lines.length && lines[lines.length - 1].trim();
  return lines.concat(needBlank ? ['', md] : [md]);
}

function insertMdImage(md) {
  if (insertTarget === 'card' && editingCard) {
    if (detailMode === 'source') {
      insertOnOwnLine($('#detail-text'), md);
      return;
    }
    const card = editingCard._card;
    card.body = appendMdLine(card.body, md);
    refreshCard();
    renderDetail();
    scheduleSave();
  } else if (insertTarget === 'desc') {
    if (descMode === 'source') {
      insertOnOwnLine($('#desc-text'), md);
      return;
    }
    state.desc = appendMdLine(state.desc, md);
    updateDescDom();
    renderDescModal();
    scheduleSave();
  } else if (insertTarget === 'board') {
    insertOnOwnLine($('#source-text'), md);
    updateSourcePreview();
  }
}

function pickImage(target) {
  insertTarget = target;
  const fi = $('#file-input');
  fi.value = '';
  fi.click();
}

function insertImageUrl() {
  const url = prompt('图片地址（网址或 uploads/ 开头的路径）', 'https://');
  if (!url || !url.trim()) return;
  insertMdImage('![图片](' + url.trim() + ')');
}

function bindImagesEdit() {
  $('#file-input').onchange = async () => {
    const f = $('#file-input').files[0];
    if (!f) return;
    const alt = f.name.replace(/\.[^.]+$/, '').replace(/[[\]()]/g, '').slice(0, 40) || '图片';
    try {
      const r = await fetch('api/upload?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '上传失败');
      insertMdImage('![' + alt + '](' + d.url + ')');
    } catch (e) {
      alert('图片上传失败：' + e.message);
    }
  };

  $('#detail-upload').onclick = () => pickImage('card');
  $('#detail-imgurl').onclick = () => {
    insertTarget = 'card';
    insertImageUrl();
  };
  $('#desc-upload').onclick = () => pickImage('desc');
  $('#desc-imgurl').onclick = () => {
    insertTarget = 'desc';
    insertImageUrl();
  };
}

/* ---------- 源码模式（整板） ---------- */

function updateSourcePreview() {
  $('#source-preview').innerHTML = parseMd($('#source-text').value);
}

function bindSourceMode() {
  $('#source-btn').onclick = () => {
    syncFromDom();
    $('#source-text').value = BoardMD.serialize(state);
    updateSourcePreview();
    showSource();
    $('#source-text').focus();
  };
  $('#source-text').oninput = updateSourcePreview;
  $('#source-cancel').onclick = showVisual;
  $('#source-apply').onclick = () => {
    state = BoardMD.parse($('#source-text').value);
    if (!state.title) state.title = boardName;
    render();
    showVisual();
    scheduleSave();
  };
  $('#board-upload').onclick = () => pickImage('board');
  $('#board-imgurl').onclick = () => {
    insertTarget = 'board';
    insertImageUrl();
  };
}

/* ---------- 扩展钩子：把编辑行为挂到核心渲染上 ---------- */

loadMdImpl = async () => (await api('api/boards/' + encodeURIComponent(boardName))).md;
settingsImpl = () => api('api/settings');

enhanceBoard = (board) => {
  const add = document.createElement('button');
  add.className = 'add-column';
  add.textContent = '新建列';
  add.onclick = addColumn;
  board.append(add);
};

enhanceColumn = (el, col) => {
  const head = el.querySelector('.col-head');
  const h2 = head.querySelector('h2');
  h2.title = '双击重命名列';
  h2.ondblclick = () => {
    if (Date.now() - lastDragAt < 250) return;
    const name = prompt('列名', col.name);
    if (!name || !name.trim()) return;
    col.name = name.trim();
    h2.textContent = col.name;
    scheduleSave();
  };

  const del = document.createElement('button');
  del.className = 'col-del danger';
  del.textContent = '删除列';
  del.onclick = () => {
    if (!confirm('删除列「' + col.name + '」？该列下的 ' + col.cards.length + ' 张卡片会一起删除，不可恢复。')) return;
    el.remove();
    syncFromDom();
    refreshCounts();
    scheduleSave();
  };
  head.append(del);

  const list = el.querySelector('.card-list');
  const add = document.createElement('button');
  add.className = 'add-card';
  add.textContent = '添加卡片';
  add.onclick = () => {
    const title = prompt('卡片标题');
    if (!title || !title.trim()) return;
    list.append(cardEl({ done: false, title: title.trim(), body: [] }));
    refreshCounts();
    scheduleSave();
  };
  el.append(add);

  new Sortable(list, {
    group: 'cards',
    animation: 150,
    onEnd: () => {
      lastDragAt = Date.now();
      refreshCounts();
      scheduleSave();
    }
  });
};

enhanceCard = (el, card) => {
  const chk = el.querySelector('.card-top input');
  chk.onchange = () => {
    card.done = chk.checked;
    el.classList.toggle('done', card.done);
    scheduleSave();
  };

  const ops = document.createElement('div');
  ops.className = 'card-ops';
  const del = document.createElement('button');
  del.className = 'danger';
  del.textContent = '删除';
  del.onclick = () => {
    if (!confirm('删除卡片「' + card.title + '」？')) return;
    el.remove();
    refreshCounts();
    scheduleSave();
  };
  ops.append(del);
  el.append(ops);

  // 点击卡片打开详情（复选框、按钮、链接、图片除外）
  el.addEventListener('click', (e) => {
    if (e.target.closest('input, button, a, img')) return;
    if (Date.now() - lastDragAt < 250) return;
    openDetail(el);
  });
};

enhanceDetail = () => {
  for (const item of document.querySelectorAll('#detail-preview .task-item')) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'task-del';
    b.textContent = '删除';
    b.dataset.task = item.querySelector('input').dataset.task;
    item.append(b);
  }
};

/* ---------- 启动 ---------- */

async function boot() {
  // 嵌入模式（?embed=1）：仅预览，清空全部编辑钩子，不挂载任何编辑行为
  if (pageParams.get('embed') === '1') {
    enhanceBoard = null;
    enhanceColumn = null;
    enhanceDetail = null;
    enhanceCard = viewEnhanceCard;
    await startBoard();
    return;
  }

  bindDetail();
  bindDesc();
  bindImagesEdit();
  bindSourceMode();

  // 编辑提示写在代码里，保证导出的 HTML 不含编辑痕迹
  $('#board-title').title = '点击重命名看板';
  $('#board-title').onclick = () => {
    const title = prompt('看板标题', state.title);
    if (!title || !title.trim()) return;
    state.title = title.trim();
    render();
    scheduleSave();
  };
  $('#board-desc').title = '点击查看编辑描述';

  await startBoard();

  new Sortable($('#board'), {
    animation: 150,
    handle: '.col-head',
    draggable: '.column',
    filter: 'button',
    onEnd: () => {
      lastDragAt = Date.now();
      syncFromDom();
      scheduleSave();
    }
  });
  $('#add-col-btn').onclick = addColumn;
}

boot();
