'use strict';
// 导出页入口：只负责渲染看板列表与搜索（数据来自注入的 window.__DATA__）
const $ = (s) => document.querySelector(s);

function renderBoards(boards) {
  const box = $('#boards');
  box.innerHTML = '';
  $('#empty-tip').hidden = boards.length > 0;
  if (!boards.length) $('#empty-tip').textContent = '还没有看板。';
  for (const b of boards) {
    const card = document.createElement('div');
    card.className = 'board-card';
    card.dataset.name = b.name;

    const head = document.createElement('div');
    head.className = 'board-card-head';
    const a = document.createElement('a');
    a.href = 'boards/' + b.name + '.html';
    a.textContent = b.title;
    head.append(a);

    const small = document.createElement('small');
    small.textContent = b.name;

    card.append(head, small);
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

const data = window.__DATA__;
document.title = data.settings.title;
$('#app-title').textContent = data.settings.title;
renderBoards(data.boards.map((b) => ({ name: b.name, title: b.title })));
$('#search-input').oninput = applySearch;
applySearch();
