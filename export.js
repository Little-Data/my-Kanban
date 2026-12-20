'use strict';
// 静态导出脚本，供 GitHub 工作流等命令行场景调用：
//   node export.js                 导出全部看板
//   node export.js 看板A 看板B      导出指定看板（名称需与 data/boards 下的文件名一致）
// 输出到项目根目录 output/，可整体部署到 GitHub Pages
const { exportStatic } = require('./server.js');

try {
  const r = exportStatic(process.argv.slice(2));
  console.log('导出完成：' + r.boards + ' 个看板 → output/');
} catch (e) {
  console.error('导出失败：' + e.message);
  process.exit(1);
}
