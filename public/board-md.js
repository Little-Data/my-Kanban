'use strict';
// 看板 md 格式（查看侧）：解析、子任务定位与进度统计
// 编辑侧的序列化/改写函数在 board-edit-md.js（不随导出分发）
//
// 格式：
//   # 标题
//   描述（任意 md 文本）
//   ## 列名
//   - [ ] 卡片标题
//     缩进两格的卡片正文（任意 md 文本）
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoardMD = api;
})(typeof self !== 'undefined' ? self : this, function () {
  function trimBlank(lines) {
    const out = lines.slice();
    while (out.length && !out[0].trim()) out.shift();
    while (out.length && !out[out.length - 1].trim()) out.pop();
    return out;
  }

  function dedent(line) {
    if (line.startsWith('\t')) return line.slice(1);
    if (line.startsWith('  ')) return line.slice(2);
    return line;
  }

  function parse(md) {
    const board = { title: '', desc: [], columns: [] };
    let col = null;
    let card = null;
    const lines = String(md == null ? '' : md).replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      const h2 = line.match(/^##\s+(.*)$/);
      if (h2) {
        col = { name: h2[1].trim(), text: [], cards: [] };
        card = null;
        board.columns.push(col);
        continue;
      }
      const h1 = line.match(/^#\s+(.*)$/);
      if (h1 && !board.title && !col) {
        board.title = h1[1].trim();
        continue;
      }
      // 仅行首的复选框算卡片，缩进的复选框属于卡片正文
      const task = line.match(/^- \[([ xX])\]\s?(.*)$/);
      if (task) {
        if (!col) {
          col = { name: '待办', text: [], cards: [] };
          board.columns.push(col);
        }
        card = { done: task[1].toLowerCase() === 'x', title: task[2], body: [] };
        col.cards.push(card);
        continue;
      }
      if (card) {
        card.body.push(dedent(line));
        continue;
      }
      if (col) col.text.push(line);
      else board.desc.push(line);
    }
    board.desc = trimBlank(board.desc);
    for (const c of board.columns) {
      c.text = trimBlank(c.text);
      for (const k of c.cards) k.body = trimBlank(k.body);
    }
    return board;
  }

  // 正文里子任务（顶层复选框行）的行号，跳过代码块
  function taskLineIndexes(body) {
    const out = [];
    let inFence = false;
    body.forEach((line, i) => {
      if (/^\s*```/.test(line)) inFence = !inFence;
      else if (!inFence && /^- \[[ xX]\] /.test(line)) out.push(i);
    });
    return out;
  }

  // 卡片上的进度：已完成子任务数 / 子任务总数（无子任务则 0/0）
  function taskProgress(body) {
    const lines = taskLineIndexes(body);
    const done = lines.filter((i) => /^- \[[xX]\]/.test(body[i])).length;
    return { done, total: lines.length };
  }

  return { parse, taskLineIndexes, taskProgress };
});
