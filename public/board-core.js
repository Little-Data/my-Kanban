'use strict';
// 看板核心（查看侧）：解析后的渲染、搜索、灯箱、详情预览、嵌入分享
// 不包含任何编辑逻辑；开发页由 board.js 通过扩展钩子挂载编辑行为，
// 导出页由 board-view.js 挂载纯查看行为。
const $ = (s) => document.querySelector(s);
const READONLY = !!window.__DATA__;
const pageParams = new URLSearchParams(location.search);
const boardName = READONLY
  ? ((window.__DATA__.boards[0] || {}).name || null)
  : pageParams.get('name');
// 嵌入模式：embed=1 永远仅预览（任何情况下不出现编辑功能）；顶栏由 showtopbar 单独控制
const EMBED = pageParams.get('embed') === '1';
const SHOW_TOPBAR = EMBED && pageParams.get('showtopbar') === '1';
if (EMBED) document.body.classList.add('embed');
if (SHOW_TOPBAR) document.body.classList.add('show-topbar');

let state = null;
let editingCard = null;
let detailModalLocked = false; // 源码编辑中时阻止点遮罩关闭

// 扩展钩子：由入口脚本在启动前设置
let enhanceBoard = null;
let enhanceColumn = null;
let enhanceCard = null;
let enhanceDetail = null;
let loadMdImpl = null;
let settingsImpl = null;

function refreshCounts() {
  for (const el of $('#board').querySelectorAll(':scope > .column')) {
    el.querySelector('.count').textContent = el.querySelectorAll('.card').length + ' 张';
  }
}

/* ---------- md 渲染 ---------- */

// md 图片不带 referer：部分图床（如 bilibili CDN）按 referer 返回 403，图片会加载失败
function mdRenderer() {
  const renderer = new marked.Renderer();
  const baseImg = renderer.image;
  renderer.image = function (token) {
    return baseImg.call(this, token).replace('<img ', '<img referrerpolicy="no-referrer" ');
  };
  return renderer;
}

function parseMd(md) {
  return marked.parse(md, { renderer: mdRenderer() });
}

function parseInlineMd(md) {
  return marked.parseInline(md, { renderer: mdRenderer() });
}

// 带子任务复选框的 md 渲染（详情预览用；只读时复选框禁用）
function renderMd(md) {
  const renderer = mdRenderer();
  const base = renderer.listitem;
  let n = 0;
  renderer.listitem = function (token) {
    if (token.task) {
      const i = n++;
      const checked = token.checked ? ' checked' : '';
      const disabled = READONLY || EMBED ? ' disabled' : '';
      const doneCls = token.checked ? ' done' : '';
      return (
        '<li class="task-item' + doneCls + '"><label><input type="checkbox" data-task="' + i + '"' + checked + disabled +
        '><span class="task-text">' + parseInlineMd(token.text) + '</span></label></li>\n'
      );
    }
    return base.call(this, token);
  };
  return marked.parse(md, { renderer });
}

/* ---------- 看板描述与整体渲染 ---------- */

function updateDescDom() {
  const el = $('#board-desc');
  const empty = $('#board-desc-empty');
  const text = state.desc.join('\n');
  const has = !!text.trim();
  el.innerHTML = has ? parseMd(text) : '';
  el.hidden = !has;
  if (empty) empty.hidden = has;
}

function showVisual() {
  const sv = $('#source-view');
  if (sv) sv.hidden = true;
  $('#board').hidden = false;
  updateDescDom();
}

function render() {
  document.title = state.title + ' - 看板';
  $('#board-title').textContent = state.title;
  updateDescDom();
  const board = $('#board');
  board.innerHTML = '';
  for (const col of state.columns) board.append(columnEl(col));
  if (enhanceBoard) enhanceBoard(board);
  refreshCounts();
  applySearch();
}

function columnEl(col) {
  const el = document.createElement('section');
  el.className = 'column';
  el._col = col;

  const head = document.createElement('header');
  head.className = 'col-head';

  const h2 = document.createElement('h2');
  h2.textContent = col.name;

  const count = document.createElement('span');
  count.className = 'count';

  head.append(h2, count);

  const list = document.createElement('div');
  list.className = 'card-list';
  for (const c of col.cards) list.append(cardEl(c));

  el.append(head, list);
  if (enhanceColumn) enhanceColumn(el, col);
  return el;
}

function cardEl(card) {
  const el = document.createElement('article');
  el.className = 'card' + (card.done ? ' done' : '');
  el._card = card;

  const top = document.createElement('div');
  top.className = 'card-top';

  const chk = document.createElement('input');
  chk.type = 'checkbox';
  chk.checked = card.done;
  chk.disabled = READONLY || EMBED;
  chk.setAttribute('aria-label', '完成状态：' + card.title);

  const title = document.createElement('span');
  title.className = 'card-title';
  title.textContent = card.title;
  title.title = '点击查看任务详情';
  top.append(chk, title);

  // 卡片上不外显描述与子任务，只显示子任务进度
  const prog = BoardMD.taskProgress(card.body);
  if (prog.total > 0) {
    const span = document.createElement('span');
    span.className = 'card-progress';
    span.textContent = '子任务 ' + prog.done + '/' + prog.total;
    top.append(span);
  }

  el.append(top);
  if (enhanceCard) enhanceCard(el, card);
  return el;
}

/* ---------- 卡片详情弹窗（查看） ---------- */

function renderDetail() {
  if (!editingCard) return;
  const card = editingCard._card;
  $('#detail-title').textContent = card.title;
  const pv = $('#detail-preview');
  pv.innerHTML = '';
  const h = document.createElement('h3');
  h.className = 'detail-heading';
  h.textContent = card.title;
  pv.append(h);
  const bodyText = card.body.join('\n');
  if (bodyText.trim()) {
    pv.insertAdjacentHTML('beforeend', renderMd(bodyText));
  } else {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = '暂无正文';
    pv.append(p);
  }
  if (enhanceDetail) enhanceDetail();
}

function showDetail(el) {
  editingCard = el;
  renderDetail();
  $('#card-modal').hidden = false;
}

function closeDetail() {
  $('#card-modal').hidden = true;
  editingCard = null;
}

// 纯查看的卡片行为：点开详情预览（空卡片无动作），导出页与嵌入模式共用
function viewEnhanceCard(el, card) {
  el.addEventListener('click', (e) => {
    if (e.target.closest('input, button, a, img')) return;
    if (!card.body.join('\n').trim()) return;
    showDetail(el);
  });
}

/* ---------- 搜索：按标题与正文过滤卡片 ---------- */

function applySearch() {
  const input = $('#search-input');
  if (!input) return;
  const q = input.value.trim().toLowerCase();
  for (const card of $('#board').querySelectorAll('.card')) {
    const c = card._card;
    const hay = (c.title + '\n' + c.body.join('\n')).toLowerCase();
    card.hidden = !!q && !hay.includes(q);
  }
}

/* ---------- 图片灯箱：滚轮/双指缩放、拖动平移 ---------- */

let lbZ = 1;
let lbX = 0;
let lbY = 0;
const lbPointers = new Map();
let lbPinch = null;

function lbApply() {
  $('#lightbox-img').style.transform = 'translate(' + lbX + 'px,' + lbY + 'px) scale(' + lbZ + ')';
  $('#lightbox').classList.toggle('zoomed', lbZ > 1);
}

function lbReset() {
  lbZ = 1;
  lbX = 0;
  lbY = 0;
  lbPointers.clear();
  lbPinch = null;
  lbApply();
}

function openLightbox(src) {
  $('#lightbox-img').src = src;
  lbReset();
  $('#lightbox').hidden = false;
}

function closeLightbox() {
  $('#lightbox').hidden = true;
  lbReset();
}

function bindLightboxZoom() {
  const lb = $('#lightbox');
  const img = $('#lightbox-img');

  // 滚轮缩放，范围 1（适配屏幕）~ 10 倍；缩回原尺寸时复位平移
  lb.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      lbZ = Math.min(10, Math.max(1, lbZ * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      if (lbZ === 1) {
        lbX = 0;
        lbY = 0;
      }
      lbApply();
    },
    { passive: false }
  );

  img.addEventListener('pointerdown', (e) => {
    lbPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (lbPointers.size === 2) {
      const [a, b] = [...lbPointers.values()];
      lbPinch = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        z: lbZ,
        tx: lbX,
        ty: lbY,
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2
      };
    }
    // 合成事件或指针已释放时 capture 会抛错，忽略即可
    try {
      img.setPointerCapture(e.pointerId);
    } catch {}
  });

  img.addEventListener('pointermove', (e) => {
    const p = lbPointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;

    if (lbPinch && lbPointers.size >= 2) {
      // 双指捏合缩放，图像跟随双指中点平移
      const [a, b] = [...lbPointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      if (lbPinch.dist > 0) lbZ = Math.min(10, Math.max(1, lbPinch.z * (dist / lbPinch.dist)));
      lbX = lbPinch.tx + (mx - lbPinch.mx);
      lbY = lbPinch.ty + (my - lbPinch.my);
      lbApply();
      return;
    }
    // 放大后拖动平移（鼠标或单指）
    if (lbPointers.size === 1 && lbZ > 1) {
      lbX += dx;
      lbY += dy;
      lbApply();
    }
  });

  const lbUp = (e) => {
    lbPointers.delete(e.pointerId);
    if (lbPointers.size < 2) lbPinch = null;
  };
  img.addEventListener('pointerup', lbUp);
  img.addEventListener('pointercancel', (e) => {
    lbPointers.delete(e.pointerId);
    lbPinch = null;
  });
}

/* ---------- 嵌入分享：生成 iframe 代码 ---------- */

async function getSiteSettings() {
  if (READONLY) return window.__DATA__.settings;
  return settingsImpl();
}

function embedSnippet(settings, w, h, hideTopbar, theme) {
  const site = String((settings && settings.siteUrl) || '').trim().replace(/\/+$/, '');
  if (!site) return '';
  // embed=1 保证任何情况下都是仅预览；showtopbar=1 表示显示顶栏；theme 指定主题（省略=跟随系统）
  const page =
    'boards/' + encodeURIComponent(boardName) + '.html?embed=1' +
    (hideTopbar ? '' : '&showtopbar=1') +
    (theme && theme !== 'system' ? '&theme=' + theme : '');
  const title = String((settings && settings.title) || '看板').replace(/"/g, '&quot;');
  return (
    '<iframe src="' + site + '/' + page + '" width="' + w + '" height="' + h +
    '" title="' + title + '" loading="lazy" style="border:1px solid #ddd"></iframe>'
  );
}

// 预览始终带 embed=1（仅预览），顶栏与主题按选择配置（与生成的代码行为一致）
function embedPreviewSrc(hideTopbar, theme) {
  const u = new URL(location.href);
  u.searchParams.delete('embed');
  u.searchParams.delete('showtopbar');
  u.searchParams.delete('theme');
  u.searchParams.set('embed', '1');
  if (!hideTopbar) u.searchParams.set('showtopbar', '1');
  if (theme && theme !== 'system') u.searchParams.set('theme', theme);
  return u.href;
}

// 预览占满宽度（不留空白）；高度放不下时在预览区内滚动
function updateEmbedPreview() {
  if ($('#embed-modal').hidden) return;
  const ifr = $('#embed-preview');
  const wrap = $('#embed-preview-wrap');
  const w = Math.min(4000, Math.max(200, Number($('#embed-w').value) || 900));
  const h = Math.min(4000, Math.max(200, Number($('#embed-h').value) || 300));
  const wantSrc = embedPreviewSrc($('#embed-hide-topbar').checked, $('#embed-theme').value);
  if (ifr.getAttribute('src') !== wantSrc) ifr.setAttribute('src', wantSrc);

  const wrapW = wrap.clientWidth;
  if (!wrapW) return;
  // 占满内容区宽度；出现纵向滚动条时 ResizeObserver 会带新宽度再算一次，自然收敛
  let scale = wrapW / w;
  if (h * scale > 4000) scale = 4000 / h; // 极端比例的安全上限
  ifr.style.width = w + 'px';
  ifr.style.height = h + 'px';
  ifr.style.transform = 'scale(' + scale + ')';
}

async function refreshEmbed() {
  let settings = null;
  try {
    settings = await getSiteSettings();
  } catch {
    /* 读不到设置时给出提示 */
  }
  const w = Math.min(4000, Math.max(200, Number($('#embed-w').value) || 900));
  const h = Math.min(4000, Math.max(200, Number($('#embed-h').value) || 300));
  const hideTopbar = $('#embed-hide-topbar').checked;
  const theme = $('#embed-theme').value;
  const code = embedSnippet(settings, w, h, hideTopbar, theme);
  $('#embed-code').value = code;
  const hint = $('#embed-hint');
  hint.hidden = !!code;
  if (!code) {
    hint.textContent = READONLY
      ? '未配置网站URL：请在 data/settings.json 中填写 siteUrl 后重新导出'
      : '请先在列表页“设置”中填写网站URL';
  }
  updateEmbedPreview();
}

// 弹窗或窗口尺寸变化时重新计算预览缩放（尺寸变化不重新加载 iframe）
new ResizeObserver(() => updateEmbedPreview()).observe($('#embed-preview-wrap'));

async function openEmbed() {
  $('#embed-modal').hidden = false;
  await refreshEmbed();
}

async function copyEmbed() {
  const code = $('#embed-code').value;
  if (!code) return;
  const btn = $('#embed-copy');
  const done = (ok) => {
    btn.textContent = ok ? '已复制' : '复制失败，请手动选中复制';
    setTimeout(() => {
      btn.textContent = '复制代码';
    }, 1500);
  };
  try {
    await navigator.clipboard.writeText(code);
    done(true);
  } catch {
    const ta = $('#embed-code');
    ta.select();
    try {
      done(document.execCommand('copy'));
    } catch {
      done(false);
    }
  }
}

/* ---------- 启动 ---------- */

async function startBoard() {
  if (!boardName) {
    location.href = 'index.html';
    return;
  }
  let md;
  try {
    if (READONLY) {
      const b = window.__DATA__.boards.find((x) => x.name === boardName);
      if (!b) throw new Error('静态数据中没有该看板');
      md = b.md;
    } else {
      md = await loadMdImpl();
    }
  } catch (e) {
    $('#board').innerHTML = '';
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = '加载失败：' + e.message;
    $('#board').append(p);
    return;
  }
  state = BoardMD.parse(md);
  if (!state.title) state.title = boardName;
  render();
  showVisual();
}

/* ---------- 查看侧的全局绑定 ---------- */

$('#search-input').oninput = applySearch;
$('#detail-close').onclick = closeDetail;

$('#card-modal').onclick = (e) => {
  if (e.target === e.currentTarget && !detailModalLocked) closeDetail();
};

$('#embed-btn').onclick = openEmbed;
$('#embed-close').onclick = () => {
  $('#embed-modal').hidden = true;
};
$('#embed-modal').onclick = (e) => {
  if (e.target === e.currentTarget) $('#embed-modal').hidden = true;
};
$('#embed-w').oninput = refreshEmbed;
$('#embed-h').oninput = refreshEmbed;
$('#embed-hide-topbar').onchange = refreshEmbed;
$('#embed-theme').onchange = refreshEmbed;
$('#embed-copy').onclick = copyEmbed;

$('#lightbox-close').onclick = closeLightbox;

// 点击 md 里的图片 → 灯箱预览
document.addEventListener('click', (e) => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.closest('.md') && !$('#lightbox').contains(img)) {
    openLightbox(img.currentSrc || img.src);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#lightbox').hidden) closeLightbox();
  else if (!$('#card-modal').hidden) closeDetail();
  else if (!$('#embed-modal').hidden) $('#embed-modal').hidden = true;
});

bindLightboxZoom();
