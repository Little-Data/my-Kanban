'use strict';
// 看板 md 格式（编辑侧）：序列化与卡片/子任务改写
// 仅供开发页使用，不随导出分发；依赖 board-md.js 先加载
(function (root) {
  const base =
    typeof BoardMD !== 'undefined' ? BoardMD : require('./board-md.js');

  function indent(line) {
    return line === '' ? '' : '  ' + line;
  }

  function serialize(board) {
    const out = [];
    if (board.title) out.push('# ' + board.title);
    if (board.title && board.desc.length) out.push('');
    out.push(...board.desc);
    for (const col of board.columns) {
      if (out.length) out.push('');
      out.push('## ' + col.name);
      out.push(...col.text);
      for (const c of col.cards) {
        out.push('- [' + (c.done ? 'x' : ' ') + '] ' + c.title);
        out.push(...c.body.map(indent));
      }
    }
    return out.join('\n') + '\n';
  }

  // 卡片序列化为一段 md（复选框行 + 缩进正文），用于详情页源码编辑
  function cardToMd(card) {
    const lines = ['- [' + (card.done ? 'x' : ' ') + '] ' + card.title];
    for (const l of card.body) lines.push(l === '' ? '' : '  ' + l);
    return lines.join('\n');
  }

  function cardFromMd(md) {
    const b = base.parse('## 临时\n' + String(md == null ? '' : md));
    const col = b.columns[0] || { text: [], cards: [] };
    if (col.cards.length) return col.cards[0];
    // 用户删掉了复选框行：整体当正文，保留原标题与完成态
    return { done: false, title: '', body: col.text };
  }

  function addTask(body, text) {
    return body.concat(['- [ ] ' + text]);
  }

  function setTaskDone(body, lineIdx, done) {
    const out = body.slice();
    out[lineIdx] = out[lineIdx].replace(/^- \[[ xX]\]/, '- [' + (done ? 'x' : ' ') + ']');
    return out;
  }

  function removeTask(body, lineIdx) {
    return body.filter((_, i) => i !== lineIdx);
  }

  const api = Object.assign({}, base, {
    serialize,
    cardToMd,
    cardFromMd,
    addTask,
    setTaskDone,
    removeTask
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoardMD = api;
})(typeof self !== 'undefined' ? self : this);
