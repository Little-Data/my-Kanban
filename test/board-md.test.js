'use strict';
const assert = require('assert');
const {
  parse,
  serialize,
  cardToMd,
  cardFromMd,
  taskLineIndexes,
  taskProgress,
  addTask,
  setTaskDone,
  setTaskText,
  removeTask
} = require('../public/board-edit-md.js');

function shape(b) {
  return JSON.parse(JSON.stringify(b));
}

// 1. 基本解析
const md = [
  '# 我的看板',
  '',
  '这是描述，**支持 md**',
  '',
  '## 待办',
  '- [ ] 第一张卡',
  '  正文第一行',
  '',
  '  ```js',
  '  code()',
  '  ```',
  '- [X] 第二张卡',
  '',
  '## 进行中',
  '- [ ] 跨列卡片',
  '',
  '## 已完成',
  '- [x] 完成的卡'
].join('\n');

const b = parse(md);
assert.strictEqual(b.title, '我的看板');
assert.strictEqual(b.desc.join('\n'), '这是描述，**支持 md**');
assert.strictEqual(b.columns.length, 3);
assert.strictEqual(b.columns[0].name, '待办');
assert.strictEqual(b.columns[0].cards.length, 2);
assert.strictEqual(b.columns[0].cards[0].title, '第一张卡');
assert.strictEqual(b.columns[0].cards[0].done, false);
assert.strictEqual(b.columns[0].cards[0].body[0], '正文第一行');
assert.ok(b.columns[0].cards[0].body.some((l) => l.startsWith('```')));
assert.strictEqual(b.columns[0].cards[1].done, true, '大写 X 也算完成');
assert.strictEqual(b.columns[2].cards[0].done, true);

// 2. 序列化再解析，结构一致（往返稳定性）
const rt = parse(serialize(b));
assert.deepStrictEqual(shape(rt), shape(b), '往返后结构应一致');

// 3. 无标题看板、无列看板不崩溃
const empty = parse('');
assert.deepStrictEqual(shape(empty), { title: '', desc: [], columns: [] });
assert.strictEqual(serialize(empty), '\n');

// 4. 卡片出现在任何 ## 之前时归入默认列
const early = parse('- [ ] 早卡');
assert.strictEqual(early.columns.length, 1);
assert.strictEqual(early.columns[0].cards[0].title, '早卡');

// 5. 卡片正文里的缩进复选框不会被当成新卡片
const nested = parse('## 列\n- [ ] 父卡\n  - [ ] 子项');
assert.strictEqual(nested.columns[0].cards.length, 1);
assert.deepStrictEqual(nested.columns[0].cards[0].body, ['- [ ] 子项']);

// 6. 未知的顶层文本不丢失，归入所在列
const stray = parse('## 列\n**备注**\n- [ ] 卡');
assert.strictEqual(stray.columns[0].text[0], '**备注**');
const rt6 = parse(serialize(stray));
assert.deepStrictEqual(shape(rt6), shape(stray));

// 7. 单张卡片 md 往返（详情页源码编辑）
const card = { done: true, title: '卡片A', body: ['正文', '', '- [ ] 子任务一', '- [x] 子任务二'] };
assert.deepStrictEqual(shape(cardFromMd(cardToMd(card))), shape(card));

// 8. 子任务行定位与修改（跳过代码块里的复选框）
const body = ['- [ ] 一', '```', '- [ ] 代码里的', '```', '- [x] 二'];
assert.deepStrictEqual(taskLineIndexes(body), [0, 4]);
assert.ok(setTaskDone(body, 0, true)[0].startsWith('- [x] '));
assert.strictEqual(setTaskText(body, 4, '改名')[4], '- [x] 改名');
assert.strictEqual(removeTask(body, 0).length, 4);
assert.deepStrictEqual(addTask([], '新任务'), ['- [ ] 新任务']);

// 9. 卡片源码删掉复选框行时不崩
const noBox = cardFromMd('只剩正文');
assert.strictEqual(noBox.title, '');
assert.deepStrictEqual(noBox.body, ['只剩正文']);

// 10. 卡片上的子任务进度统计
assert.deepStrictEqual(taskProgress(['- [ ] a', '- [x] b', '- [ ] c']), { done: 1, total: 3 });
assert.deepStrictEqual(taskProgress(['只有描述']), { done: 0, total: 0 });
assert.deepStrictEqual(taskProgress([]), { done: 0, total: 0 });

console.log('board-md 测试全部通过');
