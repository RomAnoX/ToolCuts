const $ = (id) => document.getElementById(id);
let tools = [];
let settings = { confirmDelete: true, view: 'grid', theme: 'system' };
const open = {}; // window id -> tool url
let editing = null; // tool being configured
let results = [], sel = 0; // palette state

const applyTheme = () => {
  if (settings.theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
};
const save = () => tiny.store.set('tools', tools);
const saveSettings = () => tiny.store.set('settings', settings);
const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const favicon = (url) => `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&size=64&url=${encodeURIComponent(new URL(url).origin)}`;
const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const monogram = (name) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
// "example.com" -> "https://example.com"; null if not a valid URL
function normalizeUrl(input) {
  let url = input.trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try { new URL(url); return url; } catch { return null; }
}
// page title + meta description, fetched via backend (no CORS)
async function fetchMeta(url) {
  try {
    const html = (await (await tiny.fetch(url)).text()).slice(0, 100000);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const clean = (v) => (v || '').replace(/\s+/g, ' ').trim();
    const desc = doc.querySelector('meta[name="description" i], meta[property="og:description" i]')?.content;
    return { title: clean(doc.title).slice(0, 40), description: clean(desc).slice(0, 300), ok: true };
  } catch { return { title: '', description: '', ok: false }; }
}
const sameUrl = (a, b) => a.replace(/\/$/, '').toLowerCase() === b.replace(/\/$/, '').toLowerCase();
let toastTimer;
function toast(msg) {
  $('toast').textContent = msg; $('toast').classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 4000);
}
// scroll to a tile and pulse it so a new or moved tool is easy to spot
function flash(i) {
  const el = document.querySelector(`.item[data-i="${i}"]`);
  el?.scrollIntoView({ block: 'nearest' }); el?.classList.add('flash');
}
const isOpen = (t) => Object.values(open).includes(t.url);

function iconHtml(t) {
  const i = t.icon;
  const inner = !i ? `<img src="${esc(favicon(t.url))}" alt="">`
    : /^https?:\/\//i.test(i) ? `<img src="${esc(i)}" alt="">` : esc(i);
  const mono = !i ? ` data-m="${esc(monogram(t.name))}" style="--h:${hue(new URL(t.url).hostname)}"` : '';
  return `<div class="plate"${mono}>${inner}</div>`;
}

const HERO = `<div class="hero"><img src="logo.png" alt="">
  <h2>Welcome to ToolCuts</h2>
  <p>Keep all your favorite web tools in one board. Save any website as a shortcut, then click its box to open it in its own window.</p>
  <button id="heroAdd">${icon('plus')}Add your first tool</button>
  <p class="hint tips"><kbd>⌘N</kbd> add a tool · <kbd>⌘K</kbd> search · drag tiles or use Alt+arrows to reorder · right-click for more</p></div>`;

// groups in board order: order of first appearance, ungrouped last
const groupNames = () => [...new Set(tools.map((t) => t.group || ''))].sort((a, b) => !a - !b);
const boardOrder = () => groupNames().flatMap((n) => tools.filter((t) => (t.group || '') === n));

// ⌘1-⌘9 launch the first nine tools as laid out on the board; they live in the native menu (see Shortcuts in CLAUDE.md)
let menuKey = '';
function syncMenu() {
  const first = boardOrder().slice(0, 9);
  const key = JSON.stringify(first.map((t) => t.name));
  if (key === menuKey) return;
  menuKey = key;
  tiny.menu.set([{ role: 'app', items: [{ id: 'settings', label: 'Settings…', key: ',' }] }, { title: 'Tools', items: [
    { id: 'new', label: 'New tool…', key: 'n' },
    { id: 'search', label: 'Search tools…', key: 'k' },
    ...(first.length ? [{ separator: true }] : []),
    ...first.map((t, i) => ({ id: 'go' + (i + 1), label: t.name.slice(0, 40), key: String(i + 1) })),
  ] }]);
}

function render() {
  syncMenu();
  const list = settings.view === 'list';
  $('grid').className = list ? 'list' : '';
  $('vGrid').setAttribute('aria-pressed', !list);
  $('vList').setAttribute('aria-pressed', list);
  if (!tools.length) { $('grid').innerHTML = HERO; return; }
  const tile = (t, i) =>
    `<div class="item${isOpen(t) ? ' open' : ''}" data-i="${i}" draggable="true">` +
    `<button class="tile" data-open="${i}" title="${esc(t.name + ' · ' + new URL(t.url).host + (t.description ? '\n' + t.description : ''))}">` +
    `${iconHtml(t)}<span class="text"><span class="name">${esc(t.name)}</span>` +
    `<span class="tdesc">${esc(t.description || '')}</span></span>`+ `<span class="host">${esc(new URL(t.url).host)}</span>` +
    `${isOpen(t) ? '<span class="sr">(open)</span>' : ''}<span class="badge" aria-hidden="true">Open</span></button>` +
    (isOpen(t) ? `<button class="closewin" data-close="${i}" title="Close tool" aria-label="Close ${esc(t.name)}">${icon('x')}</button>` : '') +
    `<div class="ctl"><button class="copy" data-copy="${i}" title="Copy URL" aria-label="Copy URL of ${esc(t.name)}">${icon('copy')}</button>` +
    `<button class="cfg" data-cfg="${i}" title="Configure" aria-label="Configure ${esc(t.name)}">${icon('settings')}</button>` +
    `<button class="del" data-del="${i}" title="Remove" aria-label="Remove ${esc(t.name)}">${icon('trash')}</button></div></div>`;
  // sections by group, in order of first appearance; ungrouped last (headed "Other" only when groups exist)
  const names = groupNames();
  const headed = names.some(Boolean);
  $('grid').innerHTML = names.map((n) => `<section class="grp">${headed ? `<h2 class="gh">${esc(n || 'Other')}</h2>` : ''}` +
    `<div class="tiles">${tools.map((t, i) => ((t.group || '') === n ? tile(t, i) : '')).join('')}</div></section>`).join('');
  $('groups').innerHTML = names.filter(Boolean).map((n) => `<option value="${esc(n)}">`).join('');
}

async function openTool(t) {
  const existing = Object.keys(open).find((id) => open[id] === t.url);
  if (existing) return tiny.api.call('focusWindow', { id: existing });
  const id = 'tool-' + Date.now();
  await tiny.store.set('open:' + id, t.url);
  tiny.win.open(id, { page: 'tool.html', title: t.name, size: '1200x800' });
  open[id] = t.url;
  render();
}

async function removeTool(i) {
  const t = tools[i];
  if (settings.confirmDelete && !(await tiny.dialog.confirm(`Delete "${t.name}"?`))) return;
  tools.splice(i, 1); save(); render();
}

const copyUrl = (i) => tiny.clipboard.write({ text: tools[i].url });
function configure(i) {
  editing = tools[i];
  $('cfgName').value = editing.name;
  $('cfgIcon').value = editing.icon || '';
  $('cfgUrl').value = editing.url;
  $('cfgGroup').value = editing.group || '';
  $('cfgDesc').value = editing.description || '';
  $('cfgErr').textContent = '';
  updatePreview();
  $('cfgDlg').showModal();
  fitDesc(); // needs layout, so after showModal
  $('cfgName').setSelectionRange(0, 0); $('cfgName').scrollLeft = 0; // long names open at their start
}
// live preview of the icon the tool will get (emoji, image URL, or the site's favicon / monogram)
function updatePreview() {
  const url = normalizeUrl($('cfgUrl').value) || 'https://example.com';
  $('cfgPreview').innerHTML = iconHtml({ name: $('cfgName').value.trim() || '?', url, icon: $('cfgIcon').value.trim() });
}
const fitDesc = () => { const d = $('cfgDesc'); d.style.height = 'auto'; d.style.height = d.scrollHeight + 2 + 'px'; };
['cfgIcon', 'cfgName', 'cfgUrl'].forEach((id) => $(id).addEventListener('input', updatePreview));
$('cfgDesc').addEventListener('input', fitDesc);

// move a tool one step earlier (-1) or later (+1) among the tools of its own group
function move(i, dir) {
  const g = tools[i].group || '';
  let j = i + dir;
  while (tools[j] && (tools[j].group || '') !== g) j += dir;
  if (!tools[j]) return false;
  [tools[i], tools[j]] = [tools[j], tools[i]];
  save(); render();
  document.querySelector(`.tile[data-open="${j}"]`)?.focus();
  const peers = tools.filter((t) => (t.group || '') === g);
  toast(`${tools[j].name}: ${peers.indexOf(tools[j]) + 1} of ${peers.length}`);
  return true;
}
// Alt+arrows on a focused tile reorder it (keyboard alternative to dragging)
$('grid').onkeydown = (e) => {
  const tile = e.altKey && e.target.closest('.tile');
  const dir = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  if (!tile || !dir) return;
  e.preventDefault();
  move(+tile.dataset.open, dir);
};

// right-click (or the context-menu key) on a tile: the same actions without hunting for hover controls
let ctxTool = null;
const closeCtx = () => { $('ctx').hidden = true; };
$('grid').oncontextmenu = (e) => {
  const item = e.target.closest('.item');
  if (!item) return;
  e.preventDefault();
  const i = ctxTool = +item.dataset.i, t = tools[i], g = t.group || '';
  const peers = tools.map((x, k) => k).filter((k) => (tools[k].group || '') === g);
  const act = [['open', 'Open', 'external-link'], ['copy', 'Copy URL', 'copy'], ['cfg', 'Configure…', 'settings'],
    ['earlier', 'Move earlier', 'arrow-up', i === peers[0]], ['later', 'Move later', 'arrow-down', i === peers.at(-1)],
    ['del', 'Remove', 'trash']];
  $('ctx').innerHTML = act.map(([id, label, ic, off]) =>
    `<button role="menuitem" data-act="${id}"${off ? ' disabled' : ''}${id === 'del' ? ' class="danger"' : ''}>${icon(ic)}${label}</button>`).join('');
  $('ctx').hidden = false;
  // keyboard-opened menus report 0,0: anchor to the tile instead
  const r = item.getBoundingClientRect(), kb = !e.clientX && !e.clientY;
  const x = kb ? r.left + r.width / 2 : e.clientX, y = kb ? r.top + r.height / 2 : e.clientY;
  $('ctx').style.left = Math.max(4, Math.min(x, innerWidth - $('ctx').offsetWidth - 4)) + 'px';
  $('ctx').style.top = Math.max(4, Math.min(y, innerHeight - $('ctx').offsetHeight - 4)) + 'px';
  $('ctx').querySelector('button:not(:disabled)').focus();
};
$('ctx').onclick = (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  const i = ctxTool;
  closeCtx();
  if (act === 'open') openTool(tools[i]);
  else if (act === 'copy') { copyUrl(i); toast('URL copied.'); }
  else if (act === 'cfg') configure(i);
  else if (act === 'earlier') move(i, -1);
  else if (act === 'later') move(i, 1);
  else if (act === 'del') removeTool(i);
};
$('ctx').onkeydown = (e) => {
  const items = [...$('ctx').querySelectorAll('button:not(:disabled)')], k = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); closeCtx(); document.querySelector(`.tile[data-open="${ctxTool}"]`)?.focus(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(k + 1) % items.length].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(k - 1 + items.length) % items.length].focus(); }
  else if (e.key === 'Tab') closeCtx();
};
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#ctx')) closeCtx(); });
addEventListener('blur', closeCtx);
addEventListener('scroll', closeCtx, true);

$('grid').onclick = (e) => {
  if (e.target.closest('#heroAdd')) return openAdd();
  const { del, cfg, copy, close } = e.target.closest('[data-del],[data-cfg],[data-copy],[data-close]')?.dataset ?? {}; // click may land on the svg inside
  if (close != null) { // close every window opened for this tool; 'tool-closed' updates the board
    const url = tools[+close].url;
    return Object.keys(open).filter((id) => open[id] === url).forEach((id) => tiny.api.call('closeWindow', { id }));
  }
  if (copy != null) {
    copyUrl(+copy);
    const b = e.target.closest('.copy');
    b.innerHTML = icon('check'); b.title = 'Copied';
    return setTimeout(() => { b.innerHTML = icon('copy'); b.title = 'Copy URL'; }, 1200);
  }
  if (del != null) return removeTool(+del);
  if (cfg != null) return configure(+cfg);
  const tile = e.target.closest('.tile');
  if (tile) openTool(tools[+tile.dataset.open]);
};

// drag to reorder
let dragFrom = null;
$('grid').ondragstart = (e) => { const it = e.target.closest('.item'); if (it) { dragFrom = +it.dataset.i; e.dataTransfer.effectAllowed = 'move'; } };
const clearDrop = () => document.querySelector('.dragover')?.classList.remove('dragover');
$('grid').ondragover = (e) => {
  if (dragFrom == null) return;
  e.preventDefault();
  const it = e.target.closest('.item');
  if (!it?.classList.contains('dragover')) { clearDrop(); it?.classList.add('dragover'); }
};
$('grid').ondrop = (e) => {
  clearDrop();
  const it = e.target.closest('.item');
  if (dragFrom == null || !it) return;
  e.preventDefault();
  const to = +it.dataset.i, target = tools[to], [moved] = tools.splice(dragFrom, 1);
  if (target.group) moved.group = target.group; else delete moved.group; // dropping onto another group moves it there
  tools.splice(to, 0, moved);
  dragFrom = null; save(); render(); flash(tools.indexOf(moved));
};
$('grid').ondragend = () => { dragFrom = null; clearDrop(); };

// no usable icon -> monogram plate (or the link icon for custom image URLs). error doesn't bubble, so capture.
// Google answers unknown sites with a 16px globe (even on 404), so a tiny favicon counts as "none".
const toMono = (plate) => { plate.classList.add('mono'); plate.textContent = plate.dataset.m; };
document.addEventListener('error', (e) => {
  const plate = e.target.tagName === 'IMG' && e.target.closest('.plate');
  if (!plate) return;
  if (plate.dataset.m) toMono(plate); else e.target.outerHTML = icon('link');
}, true);
document.addEventListener('load', (e) => {
  const plate = e.target.tagName === 'IMG' && e.target.closest('.plate[data-m]');
  if (plate && e.target.naturalWidth <= 16) toMono(plate);
}, true);

// dialogs: Cancel closes without submitting
document.querySelectorAll('dialog .ghost').forEach((b) => b.onclick = () => b.closest('dialog').close());

// view toggle
$('vGrid').onclick = () => { settings.view = 'grid'; saveSettings(); render(); };
$('vList').onclick = () => { settings.view = 'list'; saveSettings(); render(); };

// settings
const openSettings = () => { $('setConfirm').checked = settings.confirmDelete; document.querySelector(`input[name=theme][value=${settings.theme}]`).checked = true; $('setDlg').showModal(); };
$('setBtn').onclick = openSettings;
// preferences apply as soon as they change; Done only closes the dialog
$('setForm').onchange = () => { settings.confirmDelete = $('setConfirm').checked; settings.theme = document.querySelector('input[name=theme]:checked').value; applyTheme(); saveSettings(); };

// add
const openAdd = () => { $('url').value = ''; $('addGroup').value = ''; $('addErr').textContent = ''; $('addDlg').showModal(); };
$('addBtn').onclick = openAdd;

$('addForm').onsubmit = async (e) => {
  e.preventDefault();
  const url = normalizeUrl($('url').value);
  if (!url) { $('addErr').textContent = 'Enter a web address like example.com.'; return; }
  const dup = tools.find((t) => sameUrl(t.url, url));
  if (dup) { $('addErr').textContent = `Already on your board as "${dup.name}".`; return; }
  $('addOk').disabled = true; $('addOk').textContent = 'Adding…';
  const meta = await fetchMeta(url);
  $('addOk').disabled = false; $('addOk').textContent = 'Add';
  const added = { name: meta.title || new URL(url).hostname.replace(/^www\./, ''), url, description: meta.description };
  const group = $('addGroup').value.trim();
  if (group) added.group = group;
  tools.push(added);
  save(); render();
  $('addDlg').close();
  flash(tools.length - 1);
  toast(meta.ok ? `Added ${added.name}.` : `Added ${added.name}. Couldn't read the page, so use Configure to set its name and description.`);
};

// configure
$('cfgFetch').onclick = async () => {
  const url = normalizeUrl($('cfgUrl').value);
  if (!url) { $('cfgErr').textContent = 'Enter a web address like example.com.'; return; }
  $('cfgFetch').disabled = true;
  const { description } = await fetchMeta(url);
  $('cfgFetch').disabled = false;
  $('cfgErr').textContent = description ? '' : 'No description found on that page.';
  if (description) { $('cfgDesc').value = description; fitDesc(); }
};
$('cfgForm').onsubmit = (e) => {
  e.preventDefault();
  const url = normalizeUrl($('cfgUrl').value);
  if (!url) { $('cfgErr').textContent = 'Enter a web address like example.com.'; return; }
  editing.name = $('cfgName').value.trim() || new URL(url).hostname.replace(/^www\./, '');
  editing.url = url;
  editing.description = $('cfgDesc').value.trim();
  editing.icon = $('cfgIcon').value.trim();
  const g = $('cfgGroup').value.trim();
  if (g) editing.group = g; else delete editing.group;
  save(); render();
  $('cfgDlg').close();
};

// search palette (⌘K / Ctrl+K)
function renderResults() {
  const q = $('q').value.trim().toLowerCase();
  results = tools.filter((t) => (t.name + ' ' + t.url + ' ' + (t.description || '')).toLowerCase().includes(q));
  sel = Math.min(sel, Math.max(results.length - 1, 0));
  $('results').innerHTML = results.length
    ? results.map((t, i) => `<li data-r="${i}" class="${i === sel ? 'sel' : ''}">${iconHtml(t)}<span>${esc(t.name)}</span><small>${esc(new URL(t.url).host)}</small></li>`).join('')
    : `<li class="empty">No tools match "${esc($('q').value)}"</li>`;
  $('results').children[sel]?.scrollIntoView({ block: 'nearest' });
}
function openPalette() { $('q').value = ''; sel = 0; renderResults(); $('palette').showModal(); }
function launchSelected() {
  const t = results[sel];
  if (!t) return;
  $('palette').close();
  openTool(t);
}
$('searchBtn').onclick = openPalette;
$('q').oninput = () => { sel = 0; renderResults(); };
$('q').onkeydown = (e) => {
  if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, results.length - 1); renderResults(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); renderResults(); e.preventDefault(); }
  else if (e.key === 'Enter') { e.preventDefault(); launchSelected(); }
};
$('results').onclick = (e) => {
  const li = e.target.closest('li[data-r]');
  if (li) { sel = +li.dataset.r; launchSelected(); }
};

// shortcuts live in the native menu bar (⌘N / ⌘K): the webview never sees them as key events
tiny.menu.on((id) => {
  if (document.querySelector('dialog[open]')) return; // don't stack dialogs
  if (id === 'new') openAdd();
  else if (id === 'search') openPalette();
  else if (id === 'settings') openSettings();
  else if (/^go[1-9]$/.test(id)) { const t = boardOrder()[+id[2] - 1]; if (t) openTool(t); }
});

tiny.api.on('tool-closed', (id) => { delete open[id]; tiny.store.delete('open:' + id); render(); });

(async () => {
  settings = { ...settings, ...(await tiny.store.get('settings')) };
  applyTheme();
  tools = (await tiny.store.get('tools')) || [];
  // drop URL handoffs left by tool windows that were still open when the app quit
  for (const k of Object.keys(await tiny.store.all())) if (k.startsWith('open:')) tiny.store.delete(k);
  render();
})();

tiny.win.setTitle('ToolCuts'); // dev mode ignores tinyjs.json title; builds use it
