'use strict';
// API 冒烟测试：自行拉起 server.js，跑完即关
const { spawn, spawnSync } = require('child_process');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const PORT = 3999;
const BASE = 'http://localhost:' + PORT;
const root = path.join(__dirname, '..');

async function api(p, opts) {
  const r = await fetch(BASE + p, opts);
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

function json(method, body) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function main() {
  const child = spawn(process.execPath, [path.join(root, 'server.js')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stderr.on('data', (d) => process.stderr.write(d));

  try {
    // 等服务就绪
    for (let i = 0; i < 50; i++) {
      try {
        await fetch(BASE + '/api/settings');
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    // 清理上次中断留下的测试夹具（不触碰用户自己的看板）
    for (const n of ['接口测试', '第二个看板', '改名看板']) {
      await api('/api/boards/' + encodeURIComponent(n), { method: 'DELETE' });
    }

    // 设置
    let r = await api('/api/settings');
    assert.strictEqual(r.status, 200);
    assert.ok(Array.isArray(r.data.defaultColumns));
    assert.strictEqual(typeof r.data.siteUrl, 'string', '设置应含 siteUrl 字段');

    // siteUrl 读写（供嵌入分享生成 iframe 使用；测完还原，不破坏用户配置）
    const origSiteUrl = r.data.siteUrl;
    r = await api('/api/settings', json('PUT', { siteUrl: 'https://example.com/kanban' }));
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.siteUrl, 'https://example.com/kanban');
    r = await api('/api/settings', json('PUT', { siteUrl: '   ' }));
    assert.strictEqual(r.data.siteUrl, '', '空白 URL 应被清空');
    r = await api('/api/settings', json('PUT', { siteUrl: origSiteUrl }));
    assert.strictEqual(r.data.siteUrl, String(origSiteUrl).trim(), '测后应还原原 siteUrl');

    // 新建
    r = await api('/api/boards', json('POST', { name: '接口测试' }));
    assert.strictEqual(r.status, 201, JSON.stringify(r.data));
    const name = r.data.name;

    // 重名拒绝
    r = await api('/api/boards', json('POST', { name }));
    assert.strictEqual(r.status, 409);

    // 列表包含新看板
    r = await api('/api/boards');
    assert.ok(r.data.some((b) => b.name === name && b.title === name));

    // 写入并读回
    const md = '# 接口测试\n\n## 待办\n- [ ] 一张卡\n  正文\n  ![图](uploads/test.png)\n  ![图2](/uploads/test2.png)\n';
    r = await api('/api/boards/' + encodeURIComponent(name), json('PUT', { md }));
    assert.strictEqual(r.status, 200);
    r = await api('/api/boards/' + encodeURIComponent(name));
    assert.strictEqual(r.data.md, md);

    // 路径穿越与非法名称被拒绝
    r = await api('/api/boards/' + encodeURIComponent('../server'), json('PUT', { md: 'x' }));
    assert.strictEqual(r.status, 400);
    r = await api('/api/boards/' + encodeURIComponent('a/b'), json('PUT', { md: 'x' }));
    assert.strictEqual(r.status, 400);

    // 非法 PUT 被拒绝
    r = await api('/api/boards/' + encodeURIComponent(name), json('PUT', { md: 123 }));
    assert.strictEqual(r.status, 400);

    // 页面与静态资源
    for (const p of ['/', '/index.html', '/board.html', '/app.css', '/board.js', '/vendor/marked.umd.js', '/vendor/sortable.min.js']) {
      const resp = await fetch(BASE + p);
      assert.strictEqual(resp.status, 200, p);
    }
    const dataJs = await (await fetch(BASE + '/data.js')).text();
    assert.ok(dataJs.includes('window.__DATA__=null'));

    // 导出：只导出选中的看板，每个看板一个 HTML
    await api('/api/boards', json('POST', { name: '第二个看板' }));
    r = await api('/api/export', json('POST', { boards: [name] }));
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.boards, 1);
    assert.strictEqual(r.data.dir, 'output');
    assert.ok(fs.existsSync(path.join(root, 'output', 'index.html')));
    assert.ok(fs.existsSync(path.join(root, 'output', 'boards', name + '.html')), '每个看板一个 HTML');
    assert.ok(!fs.existsSync(path.join(root, 'output', 'boards', '第二个看板.html')), '未选中的不导出');
    assert.ok(!fs.existsSync(path.join(root, 'output', 'board.html')), '模板文件不应部署');
    assert.ok(!fs.existsSync(path.join(root, 'output', 'data.js')), '不再生成集中数据文件');
    const idxHtml = fs.readFileSync(path.join(root, 'output', 'index.html'), 'utf8');
    assert.ok(idxHtml.includes('window.__DATA__='));
    assert.ok(idxHtml.includes(name), '列表页应包含导出的看板');
    const bHtml = fs.readFileSync(path.join(root, 'output', 'boards', name + '.html'), 'utf8');
    assert.ok(bHtml.includes('href="../app.css"'), '子目录页资源路径应回到根');
    assert.ok(bHtml.includes('src="../board-view.js"'), '入口应换成纯查看脚本');
    assert.ok(bHtml.includes('src="../theme.js"'), 'theme.js 路径应回到根');
    assert.ok(!bHtml.includes('<base '), '不再依赖 base 标签（受 CSP 限制）');
    assert.ok(bHtml.includes('"md"'), '看板页应内嵌自己的 md');
    assert.ok(!bHtml.includes('data.js'), '看板页不应引用 data.js');
    assert.ok(bHtml.includes('](../uploads/test.png)'), 'md 里的图片路径应改写到根');
    assert.ok(bHtml.includes('](../uploads/test2.png)'), '绝对路径 /uploads/ 也应改写');

    // 纯查看导出：编辑 DOM、编辑脚本、拖拽库一个都不能有
    for (const bad of ['id="source-view"', 'id="desc-modal"', 'id="detail-source"', 'id="detail-subtask"', 'id="file-input"', 'id="new-form"', 'id="settings-panel"', 'EDIT_ONLY']) {
      assert.ok(!bHtml.includes(bad), '看板页不应包含编辑元素：' + bad);
    }
    assert.ok(!bHtml.includes('src="../board.js"'), '不应引用编辑入口 board.js');
    assert.ok(!bHtml.includes('sortable'), '不应加载拖拽库');
    assert.ok(!idxHtml.includes('id="new-form"'), '列表页不应包含新建表单');
    assert.ok(!idxHtml.includes('src="list.js"'), '列表页入口应换成查看版');
    assert.ok(idxHtml.includes('list-view.js'), '列表页应引用 list-view.js');
    for (const f of ['board.js', 'list.js', 'board-edit-md.js', 'board.html', 'data.js', path.join('vendor', 'sortable.min.js')]) {
      assert.ok(!fs.existsSync(path.join(root, 'output', f)), 'output 不应包含编辑文件：' + f);
    }
    for (const f of ['board-core.js', 'board-view.js', 'list-view.js', 'board-md.js', 'theme.js']) {
      assert.ok(fs.existsSync(path.join(root, 'output', f)), 'output 缺少查看文件：' + f);
    }

    // 查看侧 JS 不含任何编辑能力
    const readJs = (f) => fs.readFileSync(path.join(root, 'output', f), 'utf8');
    for (const f of ['board-core.js', 'board-view.js', 'list-view.js']) {
      const js = readJs(f);
      for (const bad of ['prompt(', 'confirm(', 'alert(']) {
        assert.ok(!js.includes(bad), f + ' 不应包含 ' + bad);
      }
    }
    assert.ok(!readJs('board-core.js').includes('fetch('), 'board-core.js 不应发请求');
    assert.ok(!readJs('board-core.js').includes('Sortable'), 'board-core.js 不应依赖拖拽库');
    assert.ok(!readJs('list-view.js').includes('fetch('), 'list-view.js 不应发请求');

    // 不传 boards 参数 = 导出全部（数量以当前列表为准，可能有用户自己的看板）
    const allNames = (await api('/api/boards')).data.map((b) => b.name);
    r = await api('/api/export', json('POST', {}));
    assert.strictEqual(r.data.boards, allNames.length);

    // 命令行导出脚本（供 GitHub 工作流调用）
    let cli = spawnSync(process.execPath, [path.join(root, 'export.js')], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 0, cli.stderr);
    assert.ok(fs.existsSync(path.join(root, 'output', 'index.html')), 'CLI 应导出全部');
    cli = spawnSync(process.execPath, [path.join(root, 'export.js'), name], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 0, cli.stderr);
    assert.ok(fs.existsSync(path.join(root, 'output', 'boards', name + '.html')), 'CLI 应导出指定看板');
    assert.ok(!fs.existsSync(path.join(root, 'output', 'boards', '第二个看板.html')), '指定导出不应包含其它看板');
    cli = spawnSync(process.execPath, [path.join(root, 'export.js'), '不存在的看板xyz'], { encoding: 'utf8' });
    assert.notStrictEqual(cli.status, 0, '看板不存在时 CLI 应报错退出');

    // SITE_URL 环境变量可覆盖站点地址（GitHub 工作流自定义域名场景），且不写回配置
    cli = spawnSync(process.execPath, [path.join(root, 'export.js'), name], {
      encoding: 'utf8',
      env: { ...process.env, SITE_URL: 'https://example.org' }
    });
    assert.strictEqual(cli.status, 0, cli.stderr);
    const envPage = fs.readFileSync(path.join(root, 'output', 'boards', name + '.html'), 'utf8');
    assert.ok(envPage.includes('https://example.org'), '导出页应使用 SITE_URL 环境变量');
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'data', 'settings.json'), 'utf8'));
    assert.notStrictEqual(cfg.siteUrl, 'https://example.org', 'SITE_URL 不应写回 settings.json');

    // 重命名看板
    r = await api('/api/boards/' + encodeURIComponent(name) + '/rename', json('POST', { newName: '改名看板' }));
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.name, '改名看板');
    r = await api('/api/boards/' + encodeURIComponent('改名看板'));
    assert.strictEqual(r.status, 200);
    r = await api('/api/boards/' + encodeURIComponent(name));
    assert.strictEqual(r.status, 404, '旧名称应消失');
    r = await api('/api/boards/' + encodeURIComponent('改名看板') + '/rename', json('POST', { newName: '第二个看板' }));
    assert.strictEqual(r.status, 409, '重名拒绝');
    r = await api('/api/boards/' + encodeURIComponent('改名看板') + '/rename', json('POST', { newName: '../hack' }));
    assert.strictEqual(r.status, 400, '非法名称拒绝');

    // 图片上传与访问
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let resp = await fetch(BASE + '/api/upload?name=' + encodeURIComponent('测试图.png'), { method: 'POST', body: png });
    const up = await resp.json();
    assert.strictEqual(resp.status, 200, JSON.stringify(up));
    assert.ok(up.url.startsWith('uploads/'), up.url);
    resp = await fetch(BASE + '/' + up.url);
    assert.strictEqual(resp.status, 200, '上传的图片应可访问');
    resp = await fetch(BASE + '/api/upload?name=x.exe', { method: 'POST', body: png });
    assert.strictEqual(resp.status, 400, '非图片格式拒绝');
    resp = await fetch(BASE + '/api/upload?name=x.png', { method: 'POST', body: Buffer.alloc(0) });
    assert.strictEqual(resp.status, 400, '空文件拒绝');
    resp = await fetch(BASE + '/uploads/' + encodeURIComponent('../server.js'));
    assert.ok(resp.status === 400 || resp.status === 404, '路径穿越应被拒绝');

    // 开发服务器也提供导出版看板页（siteUrl 指向本服务时，嵌入代码可直接访问）
    resp = await fetch(BASE + '/boards/' + encodeURIComponent('改名看板') + '.html?embed=1');
    assert.strictEqual(resp.status, 200, '导出版看板页应可访问');
    const devBoardPage = await resp.text();
    assert.ok(devBoardPage.includes('board-view.js'), '应为纯查看入口');
    assert.ok(devBoardPage.includes('__DATA__'), '应内嵌看板数据');
    assert.ok(!devBoardPage.includes('id="source-view"'), '不应包含编辑元素');
    resp = await fetch(BASE + '/boards/' + encodeURIComponent('不存在的看板xyz') + '.html');
    assert.strictEqual(resp.status, 404, '看板不存在应404');
    resp = await fetch(BASE + '/boards/' + encodeURIComponent('../server') + '.html');
    assert.ok(resp.status === 400 || resp.status === 404, '路径穿越应被拒绝');

    // 删除
    r = await api('/api/boards/' + encodeURIComponent('改名看板'), { method: 'DELETE' });
    assert.strictEqual(r.status, 200);
    r = await api('/api/boards/' + encodeURIComponent('第二个看板'), { method: 'DELETE' });
    assert.strictEqual(r.status, 200);
    r = await api('/api/boards/' + encodeURIComponent('改名看板'));
    assert.strictEqual(r.status, 404);

    // 清理测试产生的上传文件与导出目录，保持工作区干净
    fs.rmSync(path.join(root, 'data', up.url), { force: true });
    fs.rmSync(path.join(root, 'output'), { recursive: true, force: true });

    console.log('API 冒烟测试全部通过');
  } finally {
    child.kill();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
