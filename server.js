'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const BOARDS = path.join(DATA, 'boards');
const OUTPUT = path.join(ROOT, 'output');
const UPLOADS = path.join(DATA, 'uploads');
const SETTINGS = path.join(DATA, 'settings.json');
const DEFAULT_SETTINGS = { title: '看板', defaultColumns: ['待办', '进行中', '已完成'], siteUrl: '' };

fs.mkdirSync(BOARDS, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

class HttpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function getSettings() {
  let s;
  try {
    s = { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) };
  } catch {
    s = { ...DEFAULT_SETTINGS };
  }
  // 命令行/CI 可用环境变量 SITE_URL 覆盖站点地址（支持自定义域名，不写回文件）
  if (process.env.SITE_URL) s.siteUrl = process.env.SITE_URL.trim();
  return s;
}

function saveSettings(s) {
  fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2));
}

// 看板名称即文件名，校验防止路径穿越
function boardPath(name) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 50 ||
    /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
    name.includes('..')
  ) {
    throw new HttpError(400, '非法看板名称');
  }
  return path.join(BOARDS, name + '.md');
}

function listBoards() {
  return fs
    .readdirSync(BOARDS)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const name = f.slice(0, -3);
      const md = fs.readFileSync(path.join(BOARDS, f), 'utf8');
      const m = md.match(/^#\s+(.+)$/m);
      return { name, title: m ? m[1].trim() : name };
    });
}

function readBody(req, limit = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  try {
    return JSON.parse(buf.toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'JSON 解析失败');
  }
}

// 子目录看板页：给所有相对资源加 ../ 前缀（不用 <base>，避免 CSP 限制）
function prefixAssets(html, prefix) {
  return html.replace(
    /(href|src)="((?:app\.css|board-md\.js|board-core\.js|board-view\.js|list-view\.js|theme\.js|index\.html|vendor\/[^"]+))"/g,
    '$1="' + prefix + '$2"'
  );
}

// 导出只打包查看相关文件，绝不包含编辑入口、编辑 md 库与拖拽库
const SHIPPED_FILES = ['app.css', 'board-md.js', 'board-core.js', 'board-view.js', 'list-view.js', 'theme.js'];

// 去掉 EDIT_ONLY 标记块（编辑专用 DOM），并把入口脚本换成纯查看版本
function stripEdit(html) {
  return html
    .replace(/<!--EDIT_ONLY-->[\s\S]*?<!--\/EDIT_ONLY-->/g, '')
    .replace('src="board.js"', 'src="board-view.js"')
    .replace('src="list.js"', 'src="list-view.js"');
}

function injectData(html, data) {
  const tag = '<script src="data.js"></script>';
  if (!html.includes(tag)) throw new HttpError(500, '模板缺少 data.js 占位');
  return html.replace(tag, '<script>window.__DATA__=' + JSON.stringify(data) + ';</script>');
}

function boardItem(name) {
  const meta = listBoards().find((b) => b.name === name);
  if (!meta) throw new HttpError(400, '看板不存在：' + name);
  return {
    name: meta.name,
    title: meta.title,
    // 看板页在 boards/ 子目录，图片路径回到根（含 /uploads/ 绝对路径写法）
    md: fs.readFileSync(path.join(BOARDS, meta.name + '.md'), 'utf8').replace(/\]\(\/?uploads\//g, '](../uploads/')
  };
}

// 单个看板的导出版页面（纯查看）
function boardPageHtml(name) {
  const tpl = stripEdit(fs.readFileSync(path.join(PUBLIC, 'board.html'), 'utf8'));
  return prefixAssets(injectData(tpl, { settings: getSettings(), boards: [boardItem(name)] }), '../');
}

// 导出：output/ 下 index.html 列表 + boards/ 每个看板一个 HTML（纯查看）
function exportStatic(selected) {
  const all = listBoards();
  const names = Array.isArray(selected) && selected.length ? selected : all.map((b) => b.name);
  const items = names.map(boardItem);

  const settings = getSettings();
  fs.rmSync(OUTPUT, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT, { recursive: true });
  for (const f of SHIPPED_FILES) fs.copyFileSync(path.join(PUBLIC, f), path.join(OUTPUT, f));
  fs.mkdirSync(path.join(OUTPUT, 'vendor'), { recursive: true });
  fs.copyFileSync(path.join(PUBLIC, 'vendor', 'marked.umd.js'), path.join(OUTPUT, 'vendor', 'marked.umd.js'));

  const indexHtml = injectData(stripEdit(fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')), {
    settings,
    boards: items.map((b) => ({ name: b.name, title: b.title }))
  });
  fs.writeFileSync(path.join(OUTPUT, 'index.html'), indexHtml);

  const boardTpl = stripEdit(fs.readFileSync(path.join(PUBLIC, 'board.html'), 'utf8'));
  fs.mkdirSync(path.join(OUTPUT, 'boards'), { recursive: true });
  for (const it of items) {
    const html = prefixAssets(injectData(boardTpl, { settings, boards: [it] }), '../');
    fs.writeFileSync(path.join(OUTPUT, 'boards', it.name + '.html'), html);
  }

  if (fs.existsSync(UPLOADS) && fs.readdirSync(UPLOADS).length) {
    fs.cpSync(UPLOADS, path.join(OUTPUT, 'uploads'), { recursive: true });
  }
  return { ok: true, boards: items.length, dir: 'output' };
}

async function api(req, res, p, u) {
  if (p === '/api/boards' && req.method === 'GET') return send(res, 200, listBoards());

  if (p === '/api/boards' && req.method === 'POST') {
    const b = await readJson(req);
    const fp = boardPath(b.name);
    if (fs.existsSync(fp)) throw new HttpError(409, '看板已存在');
    const cols = getSettings().defaultColumns;
    fs.writeFileSync(fp, '# ' + b.name.trim() + '\n\n' + cols.map((c) => '## ' + c).join('\n\n') + '\n');
    return send(res, 201, { name: b.name.trim() });
  }

  if (p.startsWith('/api/boards/')) {
    const name = decodeURIComponent(p.slice('/api/boards/'.length));
    if (req.method === 'POST' && p.endsWith('/rename')) {
      const oldName = name.slice(0, -'/rename'.length);
      const from = boardPath(oldName);
      const b = await readJson(req);
      const to = boardPath(b.newName);
      if (!fs.existsSync(from)) throw new HttpError(404, '看板不存在');
      if (fs.existsSync(to)) throw new HttpError(409, '同名看板已存在');
      fs.renameSync(from, to);
      return send(res, 200, { name: String(b.newName).trim() });
    }
    const fp = boardPath(name);
    if (req.method === 'GET') {
      if (!fs.existsSync(fp)) throw new HttpError(404, '看板不存在');
      return send(res, 200, { name, md: fs.readFileSync(fp, 'utf8') });
    }
    if (req.method === 'PUT') {
      const b = await readJson(req);
      if (typeof b.md !== 'string') throw new HttpError(400, 'md 必须是字符串');
      fs.writeFileSync(fp, b.md);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'DELETE') {
      if (!fs.existsSync(fp)) throw new HttpError(404, '看板不存在');
      fs.unlinkSync(fp);
      return send(res, 200, { ok: true });
    }
  }

  if (p === '/api/settings' && req.method === 'GET') return send(res, 200, getSettings());

  if (p === '/api/settings' && req.method === 'PUT') {
    const b = await readJson(req);
    const s = { ...getSettings(), ...b };
    if (typeof s.title !== 'string' || !s.title.trim()) throw new HttpError(400, '标题不能为空');
    if (!Array.isArray(s.defaultColumns)) throw new HttpError(400, 'defaultColumns 必须是数组');
    if (typeof s.siteUrl !== 'string') throw new HttpError(400, 'siteUrl 必须是字符串');
    s.siteUrl = s.siteUrl.trim();
    s.defaultColumns = s.defaultColumns
      .filter((x) => typeof x === 'string' && x.trim())
      .map((x) => x.trim())
      .slice(0, 20);
    if (!s.defaultColumns.length) s.defaultColumns = DEFAULT_SETTINGS.defaultColumns;
    saveSettings(s);
    return send(res, 200, s);
  }

  if (p === '/api/export' && req.method === 'POST') {
    const b = await readJson(req).catch(() => ({}));
    return send(res, 200, exportStatic(b.boards));
  }

  if (p === '/api/upload' && req.method === 'POST') {
    const rawName = u.searchParams.get('name') || 'image.png';
    const ext = path.extname(rawName).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico'].includes(ext)) {
      throw new HttpError(400, '不支持的图片格式：' + ext);
    }
    const buf = await readBody(req, 10 * 1024 * 1024);
    if (!buf.length) throw new HttpError(400, '图片内容为空');
    // 随机文件名，避免覆盖与路径注入
    const saved = 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + ext;
    fs.writeFileSync(path.join(UPLOADS, saved), buf);
    return send(res, 200, { url: 'uploads/' + saved });
  }

  throw new HttpError(404, '接口不存在');
}

function serveFile(res, f) {
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) throw new HttpError(404, '文件不存在');
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  res.end(fs.readFileSync(f));
}

function serveStatic(req, res, p) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '方法不允许');
  const f = path.normalize(path.join(PUBLIC, p === '/' ? 'index.html' : p));
  if (f !== PUBLIC && !f.startsWith(PUBLIC + path.sep)) throw new HttpError(403, '禁止访问');
  serveFile(res, f);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const p = decodeURIComponent(u.pathname);
    if (p.startsWith('/api/')) return await api(req, res, p, u);
    if (p === '/data.js') {
      // 开发模式下没有静态数据，页面回退到 API 请求
      res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
      return res.end('window.__DATA__=null;\n');
    }
    // 上传的图片：path.basename 防目录穿越
    if (p.startsWith('/uploads/')) {
      if (req.method !== 'GET') throw new HttpError(405, '方法不允许');
      return serveFile(res, path.join(UPLOADS, path.basename(p)));
    }
    // 导出版看板页：siteUrl 指向本服务时，嵌入代码 /boards/<名称>.html 可直接访问
    const boardPage = p.match(/^\/boards\/(.+)\.html$/);
    if (boardPage) {
      if (req.method !== 'GET') throw new HttpError(405, '方法不允许');
      const name = boardPage[1];
      boardPath(name); // 校验名称，防路径穿越
      if (!fs.existsSync(path.join(BOARDS, name + '.md'))) throw new HttpError(404, '看板不存在');
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
      return res.end(boardPageHtml(name));
    }
    return serveStatic(req, res, p);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.code, { error: e.message });
    console.error(e);
    return send(res, 500, { error: '服务器内部错误' });
  }
});

// 直接运行时启动服务；被 export.js 等脚本 require 时只导出函数
if (require.main === module) {
  server.listen(PORT, () => {
    console.log('看板已启动: http://localhost:' + PORT);
  });
}

module.exports = { exportStatic, listBoards, getSettings };
