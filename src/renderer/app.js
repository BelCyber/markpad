import Editor from '@toast-ui/editor';
import '@toast-ui/editor/dist/i18n/ru-ru';
import { icon } from './icons.js';
import { highlightMarkdown, escapeHtml } from './highlight.js';

const api = window.api;

// ───────────────────────── utilities ─────────────────────────
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
}
const basename = (p) => p.split(/[\\/]/).pop();
const dirname = (p) => p.replace(/[\\/][^\\/]*$/, '');
const extOf = (p) => (p && /\.([^.\\/]+)$/.test(p) ? RegExp.$1.toLowerCase() : '');
const MD_EXT = new Set(['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx']);
const kindFromPath = (p) => (!p ? 'md' : MD_EXT.has(extOf(p)) ? 'md' : 'txt');
const fileUrl = (p) =>
  'file:///' + encodeURI(p.replace(/\\/g, '/').replace(/^\/+/, '')).replace(/#/g, '%23').replace(/\?/g, '%3F');
const plural = (n, one, few, many) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
};
const fmtNum = (n) => n.toLocaleString('ru-RU');
const UNTITLED = 'Без названия';
const HIGHLIGHT_LIMIT = 400_000;
const WYSIWYG_LIMIT = 1_500_000;
const EOL_LABEL = { crlf: 'Windows (CRLF)', lf: 'Unix (LF)', cr: 'Macintosh (CR)' };
let ENCODINGS = { utf8: 'UTF-8', utf8bom: 'UTF-8 с BOM', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE', cp1251: 'Windows-1251' };

// ───────────────────────── settings ─────────────────────────
const SETTINGS_KEY = 'markpad.settings';
const DEFAULTS = {
  theme: 'system', // system | light | dark
  font: 'serif', // serif | sans | mono
  wrap: true,
  statusBar: true,
  toolbar: true,
  spell: true,
  zoom: 100,
  mdMode: 'wysiwyg', // default view for Markdown files
  matchCase: false,
  wrapAround: true,
};
function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}
let settings = loadSettings();
function setSetting(k, v) {
  settings[k] = v;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
  applySettings();
}
window.addEventListener('storage', (e) => {
  if (e.key === SETTINGS_KEY) {
    settings = loadSettings();
    applySettings();
  }
});

const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => settings.theme === 'dark' || (settings.theme === 'system' && darkMQ.matches);
darkMQ.addEventListener('change', () => applyTheme());

function applyTheme() {
  const dark = isDark();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelectorAll('.toastui-editor-defaultUI').forEach((el) => el.classList.toggle('toastui-editor-dark', dark));
  api.invoke('win:theme', { dark }).catch(() => {});
}

function applySettings() {
  applyTheme();
  const root = document.documentElement;
  root.dataset.font = settings.font;
  root.style.setProperty('--zoom', String(settings.zoom / 100));
  $('#statusbar').hidden = !settings.statusBar;
  for (const t of tabs) applyTabPrefs(t);
  updateChrome();
}

function applyTabPrefs(t) {
  t.src.classList.toggle('nowrap', !settings.wrap);
  t.ta.setAttribute('wrap', settings.wrap ? 'soft' : 'off');
  t.ta.spellcheck = settings.spell && t.kind === 'txt';
  if (t.wwRoot) t.wwRoot.spellcheck = settings.spell;
}

// ───────────────────────── state ─────────────────────────
const tabs = [];
let activeId = null;
let recent = [];
let tabSeq = 0;
const tabsEl = $('#tabs');
const panesEl = $('#panes');
const layer = $('#layer');
const active = () => tabs.find((t) => t.id === activeId) || null;
const isDirty = (t) => t.content !== t.saved || t.encoding !== t.savedEncoding || t.eol !== t.savedEol;

const baseEl = document.createElement('base');
const appBase = location.href;
baseEl.href = appBase;
document.head.prepend(baseEl);
function updateBase(t) {
  baseEl.href = t && t.path ? fileUrl(dirname(t.path)) + '/' : appBase;
}

// ───────────────────────── tabs ─────────────────────────
function createTab({ path = null, text = '', encoding = 'utf8', eol = 'crlf' } = {}) {
  const kind = kindFromPath(path);
  const t = {
    id: ++tabSeq,
    path,
    name: path ? basename(path) : UNTITLED,
    content: text,
    saved: text,
    encoding,
    savedEncoding: encoding,
    eol,
    savedEol: eol,
    kind,
    mode: kind === 'md' && text.length <= WYSIWYG_LIMIT ? settings.mdMode : 'source',
    editor: null,
    editorContent: null,
    wwOriginal: null,
    wwBaseline: null,
    suppress: false,
    flushTimer: null,
    hlTimer: null,
  };
  t.pane = h('section', { class: 'pane', 'data-id': t.id });
  t.ww = h('div', { class: 'ww-wrap' });
  t.marks = h('div', { class: 'src-layer src-marks', 'aria-hidden': 'true' });
  t.hl = h('div', { class: 'src-layer src-hl', 'aria-hidden': 'true' });
  t.ta = h('textarea', { class: 'src-ta', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off' });
  t.src = h('div', { class: 'src-wrap' }, t.marks, t.hl, t.ta);
  t.pane.append(t.ww, t.src);
  panesEl.append(t.pane);
  setSourceText(t, text);

  t.ta.addEventListener('input', () => {
    t.content = t.ta.value;
    contentChanged(t);
    scheduleHighlight(t);
    if (find.open) scheduleFindRefresh();
  });
  t.ta.addEventListener('scroll', () => syncLayers(t));
  for (const ev of ['keyup', 'mouseup', 'focus', 'select']) t.ta.addEventListener(ev, () => scheduleStatus());
  t.ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      document.execCommand('insertText', false, '\t');
    }
  });

  tabs.push(t);
  applyTabPrefs(t);
  scheduleHighlight(t, true);
  return t;
}

// Setting textarea.value moves the caret to the end; reset it to the top of the file.
function setSourceText(t, text) {
  t.ta.value = text;
  t.ta.setSelectionRange(0, 0);
  t.ta.scrollTop = 0;
  t.ta.scrollLeft = 0;
  syncLayers(t);
}

function contentChanged(t) {
  const wasDirty = t._dirtyShown;
  const dirty = isDirty(t);
  if (dirty !== wasDirty) {
    t._dirtyShown = dirty;
    renderTabs();
  }
  if (t.id === activeId) {
    updateTitle();
    scheduleStatus();
  }
}

function renderTabs() {
  const items = tabs.map((t) => {
    const dirty = isDirty(t);
    t._dirtyShown = dirty;
    const close = h('button', {
      class: 'tab-close',
      title: 'Закрыть (Ctrl+W)',
      html: icon('x', 14) + icon('dot', 14),
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => {
        e.stopPropagation();
        closeTab(t);
      },
    });
    const el = h(
      'div',
      {
        class: 'tab' + (t.id === activeId ? ' active' : '') + (dirty ? ' dirty' : ''),
        role: 'tab',
        title: t.path || t.name,
        draggable: 'true',
        'data-id': t.id,
        onmousedown: (e) => {
          if (e.button === 0) activate(t);
        },
        onauxclick: (e) => {
          if (e.button === 1) {
            e.preventDefault();
            closeTab(t);
          }
        },
        ondragstart: (e) => {
          e.dataTransfer.setData('application/x-markpad-tab', String(t.id));
          e.dataTransfer.effectAllowed = 'move';
          el.classList.add('dragging');
        },
        ondragend: () => el.classList.remove('dragging'),
        ondragover: (e) => {
          if (!e.dataTransfer.types.includes('application/x-markpad-tab')) return;
          e.preventDefault();
          const r = el.getBoundingClientRect();
          el.classList.toggle('drop-before', e.clientX < r.left + r.width / 2);
          el.classList.toggle('drop-after', e.clientX >= r.left + r.width / 2);
        },
        ondragleave: () => el.classList.remove('drop-before', 'drop-after'),
        ondrop: (e) => {
          const id = Number(e.dataTransfer.getData('application/x-markpad-tab'));
          el.classList.remove('drop-before', 'drop-after');
          if (!id || id === t.id) return;
          e.preventDefault();
          const moving = tabs.find((x) => x.id === id);
          if (!moving) return;
          const r = el.getBoundingClientRect();
          const after = e.clientX >= r.left + r.width / 2;
          tabs.splice(tabs.indexOf(moving), 1);
          tabs.splice(tabs.indexOf(t) + (after ? 1 : 0), 0, moving);
          renderTabs();
        },
      },
      h('span', { class: 'tab-title' }, t.name),
      close
    );
    return el;
  });
  tabsEl.replaceChildren(...items);
  const a = tabsEl.querySelector('.tab.active');
  if (a) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function activate(t, { focus = true } = {}) {
  if (!t) return;
  const prev = active();
  if (prev && prev !== t) flushEditor(prev);
  activeId = t.id;
  for (const x of tabs) x.pane.classList.toggle('active', x === t);
  updateBase(t);
  applyMode(t);
  renderTabs();
  updateChrome();
  if (find.open) refreshFind();
  if (focus) focusEditor(t);
}

function destroyTab(t) {
  const i = tabs.indexOf(t);
  if (i < 0) return;
  clearTimeout(t.flushTimer);
  clearTimeout(t.hlTimer);
  try {
    t.editor && t.editor.destroy();
  } catch {
    /* ignore */
  }
  t.pane.remove();
  tabs.splice(i, 1);
  if (activeId === t.id) {
    activeId = null;
    const next = tabs[i] || tabs[i - 1];
    if (next) activate(next);
  }
  renderTabs();
  updateChrome();
}

async function closeTab(t) {
  if (!t) return false;
  flushEditor(t);
  if (isDirty(t)) {
    activate(t);
    const r = await api.invoke('dialog:unsaved', { name: t.name, count: 1 });
    if (r === 'cancel') return false;
    if (r === 'save' && !(await saveTab(t))) return false;
  }
  destroyTab(t);
  if (!tabs.length) api.confirmClose();
  return true;
}

function newTab() {
  const t = createTab();
  activate(t);
  return t;
}

// ───────────────────────── editors ─────────────────────────
function ensureEditor(t) {
  if (t.editor) return t.editor;
  updateBase(t);
  const host = h('div', { class: 'ww-host' });
  t.ww.append(host);
  const editor = new Editor({
    el: host,
    height: '100%',
    initialEditType: 'wysiwyg',
    previewStyle: 'tab',
    hideModeSwitch: true,
    usageStatistics: false,
    initialValue: '',
    language: 'ru-RU',
    toolbarItems: [],
    autofocus: false,
    theme: isDark() ? 'dark' : 'light',
    hooks: {
      addImageBlobHook: (blob, cb) => {
        handleImageBlob(t, blob, cb);
      },
    },
  });
  t.editor = editor;
  t.wwRoot = host.querySelector('.ProseMirror') || host;
  t.wwRoot.spellcheck = settings.spell;
  editor.on('change', () => {
    if (t.suppress || t.mode !== 'wysiwyg') return;
    clearTimeout(t.flushTimer);
    t.flushTimer = setTimeout(() => flushEditor(t), 250);
  });
  editor.on('changeToolbarState', (payload) => {
    if (t.id === activeId) updateFmtState(payload && payload.toolbarState);
  });
  host.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      api.invoke('shell:open', a.getAttribute('href'));
    }
  });
  host.addEventListener('keyup', () => scheduleStatus());
  return editor;
}

// Push tab.content into the WYSIWYG editor if it is out of date.
function syncEditorFromContent(t) {
  const ed = ensureEditor(t);
  if (t.editorContent === t.content) return;
  t.suppress = true;
  try {
    ed.setMarkdown(t.content, false);
    // Replacing the whole document leaves the caret at its end; put it at the start
    // so the file opens from the top.
    try {
      ed.moveCursorToStart(false);
      ed.setScrollTop(0);
    } catch {
      /* ignore */
    }
    t.wwOriginal = t.content;
    t.wwBaseline = ed.getMarkdown();
    t.editorContent = t.content;
  } finally {
    t.suppress = false;
  }
}

// Pull markdown out of the WYSIWYG editor into tab.content.
function flushEditor(t) {
  if (!t || !t.flushTimer) return;
  clearTimeout(t.flushTimer);
  t.flushTimer = null;
  if (!t.editor) return;
  const md = t.editor.getMarkdown();
  // If the document is back to its loaded state, keep the original text byte-for-byte.
  const next = md === t.wwBaseline ? t.wwOriginal : md;
  if (next !== t.content) {
    t.content = next;
    t.editorContent = next;
    contentChanged(t);
  }
}

function applyMode(t) {
  if (t.kind !== 'md') t.mode = 'source';
  if (t.mode === 'wysiwyg') {
    syncEditorFromContent(t);
  } else {
    flushEditor(t);
    if (t.ta.value !== t.content) {
      setSourceText(t, t.content);
      scheduleHighlight(t, true);
    }
  }
  t.pane.classList.toggle('mode-wysiwyg', t.mode === 'wysiwyg');
  t.pane.classList.toggle('mode-source', t.mode !== 'wysiwyg');
  t.src.classList.toggle('plain', t.kind !== 'md' || t.content.length > HIGHLIGHT_LIMIT);
}

function setMode(t, mode) {
  if (!t) return;
  if (t.kind !== 'md') mode = 'source';
  if (mode === 'wysiwyg' && t.content.length > WYSIWYG_LIMIT) {
    toast('Файл слишком большой для визуального режима');
    mode = 'source';
  }
  flushEditor(t);
  t.mode = mode;
  applyMode(t);
  updateChrome();
  if (find.open) refreshFind();
  focusEditor(t);
}

function toggleMode() {
  const t = active();
  if (!t) return;
  if (t.kind !== 'md') {
    toast('Визуальный режим доступен для Markdown. Вид → Тип документа → Markdown');
    return;
  }
  setMode(t, t.mode === 'wysiwyg' ? 'source' : 'wysiwyg');
}

function setKind(t, kind) {
  if (!t || t.kind === kind) return;
  flushEditor(t);
  t.kind = kind;
  t.mode = kind === 'md' ? settings.mdMode : 'source';
  applyTabPrefs(t);
  applyMode(t);
  scheduleHighlight(t, true);
  updateChrome();
}

function focusEditor(t) {
  if (!t) return;
  requestAnimationFrame(() => {
    if (t.mode === 'wysiwyg' && t.editor) t.editor.focus();
    else t.ta.focus();
  });
}

function getText(t) {
  flushEditor(t);
  return t.content;
}

async function handleImageBlob(t, blob, cb) {
  try {
    const p = api.pathForFile(blob);
    const alt = (blob.name || 'image').replace(/\.[^.]+$/, '');
    if (p) {
      const rel = t.path ? await api.invoke('path:relative', { from: t.path, to: p }) : null;
      cb(rel ? encodeURI(rel) : fileUrl(p), alt);
      return;
    }
    if (t.path) {
      const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      const data = new Uint8Array(await blob.arrayBuffer());
      const rel = await api.invoke('image:save', { docPath: t.path, data, ext });
      if (rel) {
        cb(rel, 'image');
        return;
      }
    }
    const reader = new FileReader();
    reader.onload = () => cb(reader.result, 'image');
    reader.readAsDataURL(blob);
  } catch (err) {
    console.error(err);
  }
}

// ───────────────────────── source view layers ─────────────────────────
function scheduleHighlight(t, now = false) {
  clearTimeout(t.hlTimer);
  const run = () => {
    t.hlTimer = null;
    const text = t.ta.value;
    const plain = t.kind !== 'md' || text.length > HIGHLIGHT_LIMIT;
    t.src.classList.toggle('plain', plain);
    t.hl.innerHTML = plain ? '' : highlightMarkdown(text) + trailer(text);
    syncLayers(t);
  };
  if (now) run();
  else t.hlTimer = setTimeout(run, t.ta.value.length > 100_000 ? 120 : 16);
}
const trailer = (text) => (text === '' || text.endsWith('\n') ? ' ' : '');

function syncLayers(t) {
  const { scrollTop, scrollLeft } = t.ta;
  for (const l of [t.hl, t.marks]) {
    l.scrollTop = scrollTop;
    l.scrollLeft = scrollLeft;
  }
}

// Render find highlights (and optional caret marker) into the marks layer.
function renderMarks(t, { marker = null } = {}) {
  const text = t.ta.value;
  const q = find.open ? find.query : '';
  let html = '';
  let last = 0;
  const pieces = [];
  if (q) {
    const hay = settings.matchCase ? text : text.toLowerCase();
    const needle = settings.matchCase ? q : q.toLowerCase();
    let i = hay.indexOf(needle);
    let n = 0;
    while (i >= 0 && n < 10000) {
      pieces.push([i, i + q.length]);
      i = hay.indexOf(needle, i + Math.max(needle.length, 1));
      n++;
    }
  }
  const cur = t.ta.selectionStart;
  const curEnd = t.ta.selectionEnd;
  let markerDone = marker == null;
  for (const [s, e] of pieces) {
    if (!markerDone && marker <= s) {
      html += escapeHtml(text.slice(last, marker)) + '<span class="caret-marker"></span>';
      last = marker;
      markerDone = true;
    }
    html += escapeHtml(text.slice(last, s));
    const isCur = s === cur && e === curEnd;
    html += `<mark class="${isCur ? 'cur' : 'hit'}">${escapeHtml(text.slice(s, e))}</mark>`;
    last = e;
  }
  if (!markerDone) {
    html += escapeHtml(text.slice(last, marker)) + '<span class="caret-marker"></span>';
    last = marker;
  }
  html += escapeHtml(text.slice(last)) + trailer(text);
  t.marks.innerHTML = html;
  syncLayers(t);
  return pieces;
}

function scrollSourceTo(t, el) {
  if (!el) return;
  const ta = t.ta;
  const top = el.offsetTop;
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  if (top < ta.scrollTop + lh || top > ta.scrollTop + ta.clientHeight - lh * 3) {
    ta.scrollTop = Math.max(0, top - ta.clientHeight / 3);
  }
  if (!settings.wrap) {
    const left = el.offsetLeft;
    if (left < ta.scrollLeft || left > ta.scrollLeft + ta.clientWidth - 80) ta.scrollLeft = Math.max(0, left - ta.clientWidth / 2);
  }
  syncLayers(t);
}

function scrollSourceToIndex(t, index) {
  renderMarks(t, { marker: index });
  scrollSourceTo(t, t.marks.querySelector('.caret-marker'));
  if (!find.open) t.marks.innerHTML = '';
}

// ───────────────────────── chrome (menubar, toolbar, status) ─────────────────────────
function updateTitle() {
  const t = active();
  document.title = t ? `${isDirty(t) ? '• ' : ''}${t.name} — Markpad` : 'Markpad';
  const dn = $('#docname');
  if (t) {
    dn.innerHTML = `<span class="dn-name">${escapeHtml(t.name)}</span><span class="dn-sep">·</span><span class="dn-kind">${t.kind === 'md' ? 'MD' : extOf(t.path).toUpperCase() || 'TXT'}</span>`;
    dn.title = t.path || 'Файл ещё не сохранён';
  } else dn.textContent = '';
}

function updateChrome() {
  const t = active();
  updateTitle();
  const vt = $('#viewToggle');
  vt.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', !!t && b.dataset.mode === (t.kind === 'md' ? t.mode : 'source'));
    b.disabled = !t || (t.kind !== 'md' && b.dataset.mode === 'wysiwyg');
  });
  const showFmt = !!t && t.kind === 'md' && t.mode === 'wysiwyg' && settings.toolbar;
  $('#fmtbar').hidden = !showFmt;
  updateStatus();
}

let statusTimer = null;
function scheduleStatus() {
  if (statusTimer) return;
  statusTimer = setTimeout(() => {
    statusTimer = null;
    updateStatus();
  }, 120);
}

function updateStatus() {
  const t = active();
  const pos = $('#stPos');
  const cnt = $('#stCount');
  if (!t) {
    pos.textContent = cnt.textContent = '';
    return;
  }
  if (t.mode === 'wysiwyg') {
    pos.textContent = '';
    pos.hidden = true;
  } else {
    const ta = t.ta;
    const p = ta.selectionStart;
    const v = ta.value;
    let line = 1;
    for (let i = v.indexOf('\n'); i !== -1 && i < p; i = v.indexOf('\n', i + 1)) line++;
    const col = p - (v.lastIndexOf('\n', p - 1) + 1) + 1;
    pos.hidden = false;
    pos.textContent = `Стр ${fmtNum(line)}, стлб ${fmtNum(col)}`;
    const sel = Math.abs(ta.selectionEnd - ta.selectionStart);
    if (sel) pos.textContent += ` · выделено ${fmtNum(sel)}`;
  }
  const text = t.mode === 'wysiwyg' ? t.content : t.ta.value;
  const chars = text.length;
  const words = text.length < 2_000_000 ? (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length : null;
  cnt.textContent =
    (words != null ? `${fmtNum(words)} ${plural(words, 'слово', 'слова', 'слов')} · ` : '') +
    `${fmtNum(chars)} ${plural(chars, 'символ', 'символа', 'символов')}`;
  $('#stMode').textContent = t.kind === 'md' ? (t.mode === 'wysiwyg' ? 'Markdown · визуальный' : 'Markdown · код') : 'Обычный текст';
  $('#stZoom').textContent = `${settings.zoom}%`;
  $('#stEol').textContent = EOL_LABEL[t.eol] || t.eol;
  $('#stEnc').textContent = ENCODINGS[t.encoding] || t.encoding;
}

// ───────────────────────── menus & popovers ─────────────────────────
let menuState = null; // { root, subs: [], key }

function closeMenus() {
  if (!menuState) return;
  menuState.root.remove();
  menuState.subs.forEach((s) => s && s.remove());
  document.querySelectorAll('.menu-btn.open, .split.open').forEach((b) => b.classList.remove('open'));
  menuState = null;
}

function buildMenu(items, level) {
  const m = h('div', { class: 'mp-menu', role: 'menu', onmousedown: (e) => e.preventDefault() });
  for (const it of items) {
    if (!it) continue;
    if (it === '-') {
      m.append(h('div', { class: 'mp-sep' }));
      continue;
    }
    const disabled = typeof it.disabled === 'function' ? it.disabled() : !!it.disabled;
    const checked = typeof it.checked === 'function' ? it.checked() : it.checked;
    const row = h(
      'div',
      { class: 'mp-item' + (disabled ? ' disabled' : ''), role: 'menuitem' },
      h('span', { class: 'mi-check', html: checked ? icon(it.radio ? 'dot' : 'check', 14) : '' }),
      h('span', { class: 'mi-label' }, it.label),
      h('span', { class: 'mi-accel' }, it.accel || ''),
      h('span', { class: 'mi-sub', html: it.submenu ? icon('chevronRight', 14) : '' })
    );
    if (it.title) row.title = it.title;
    if (it.submenu) {
      row.classList.add('has-sub');
      const open = () => openSubmenu(row, typeof it.submenu === 'function' ? it.submenu() : it.submenu, level + 1);
      row.addEventListener('mouseenter', open);
      row.addEventListener('click', open);
    } else {
      row.addEventListener('mouseenter', () => closeSubs(level + 1));
      if (!disabled)
        row.addEventListener('click', () => {
          closeMenus();
          try {
            it.action && it.action();
          } catch (err) {
            console.error(err);
          }
        });
    }
    m.append(row);
  }
  return m;
}

function closeSubs(level) {
  if (!menuState) return;
  for (let i = level; i < menuState.subs.length; i++) {
    if (menuState.subs[i]) menuState.subs[i].remove();
    menuState.subs[i] = null;
  }
  menuState.root.querySelectorAll('.mp-item.sub-open').forEach((r) => level <= 1 && r.classList.remove('sub-open'));
}

function openSubmenu(row, items, level) {
  if (!menuState) return;
  if (menuState.subs[level] && menuState.subs[level]._row === row) return;
  closeSubs(level);
  row.parentElement.querySelectorAll('.mp-item.sub-open').forEach((r) => r.classList.remove('sub-open'));
  row.classList.add('sub-open');
  const m = buildMenu(items, level);
  m._row = row;
  layer.append(m);
  const r = row.getBoundingClientRect();
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  let x = r.right - 2;
  if (x + mw > innerWidth - 4) x = r.left - mw + 2;
  let y = r.top - 5;
  if (y + mh > innerHeight - 4) y = Math.max(4, innerHeight - mh - 4);
  m.style.left = x + 'px';
  m.style.top = y + 'px';
  menuState.subs[level] = m;
}

function showMenu(items, anchorOrPoint, { key = null, align = 'left' } = {}) {
  closeMenus();
  const m = buildMenu(items, 0);
  layer.append(m);
  let x;
  let y;
  if (anchorOrPoint instanceof Element) {
    const r = anchorOrPoint.getBoundingClientRect();
    x = align === 'right' ? r.right - m.offsetWidth : r.left;
    y = r.bottom + 4;
    if (y + m.offsetHeight > innerHeight - 4) y = r.top - m.offsetHeight - 4;
  } else {
    ({ x, y } = anchorOrPoint);
  }
  x = Math.min(Math.max(4, x), innerWidth - m.offsetWidth - 4);
  y = Math.min(Math.max(4, y), innerHeight - m.offsetHeight - 4);
  m.style.left = x + 'px';
  m.style.top = y + 'px';
  menuState = { root: m, subs: [], key };
  return m;
}

document.addEventListener(
  'mousedown',
  (e) => {
    if (!menuState) return;
    if (e.target.closest('.mp-menu') || e.target.closest('.menu-btn') || e.target.closest('.popover')) return;
    closeMenus();
  },
  true
);
window.addEventListener('blur', () => closeMenus());
window.addEventListener('resize', () => closeMenus());

function showPopover(content, anchor, { align = 'left' } = {}) {
  closeMenus();
  const p = h('div', { class: 'popover mp-menu' }, content);
  layer.append(p);
  const r = anchor.getBoundingClientRect();
  let x = align === 'right' ? r.right - p.offsetWidth : r.left;
  x = Math.min(Math.max(4, x), innerWidth - p.offsetWidth - 4);
  p.style.left = x + 'px';
  p.style.top = r.bottom + 4 + 'px';
  menuState = { root: p, subs: [], key: null };
  return p;
}

// Modal dialog with form fields. Resolves to values object or null.
function modal({ title, fields = [], ok = 'OK', extra = [], width = 420 }) {
  return new Promise((resolve) => {
    closeMenus();
    const prevFocus = document.activeElement;
    const inputs = {};
    const form = h('form', { class: 'modal', style: `width:${width}px` });
    form.append(h('div', { class: 'modal-title' }, title));
    for (const f of fields) {
      const inp = h('input', {
        type: f.type || 'text',
        value: f.value ?? '',
        placeholder: f.placeholder || '',
        spellcheck: 'false',
        min: f.min,
        max: f.max,
        disabled: f.disabled,
      });
      inputs[f.name] = inp;
      const row = h('label', { class: 'modal-field' }, h('span', {}, f.label), inp);
      if (f.button) {
        row.append(
          h('button', {
            type: 'button',
            class: 'txt-btn',
            onclick: async () => {
              const v = await f.button.onClick();
              if (v != null) inp.value = v;
            },
          }, f.button.label)
        );
      }
      form.append(row);
    }
    const err = h('div', { class: 'modal-error' });
    form.append(err);
    const done = (v) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(v);
    };
    const btns = h(
      'div',
      { class: 'modal-buttons' },
      ...extra.map((x) => h('button', { type: 'button', class: 'txt-btn', onclick: () => x.onClick(inputs) }, x.label)),
      h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'txt-btn', onclick: () => done(null) }, 'Отмена'),
      h('button', { type: 'submit', class: 'txt-btn primary' }, ok)
    );
    form.append(btns);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const vals = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.value]));
      for (const f of fields) {
        if (f.validate) {
          const msg = f.validate(vals[f.name], vals);
          if (msg) {
            err.textContent = msg;
            inputs[f.name].focus();
            inputs[f.name].select();
            return;
          }
        }
      }
      done(vals);
    });
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      }
    };
    document.addEventListener('keydown', onKey, true);
    const overlay = h('div', { class: 'modal-overlay', onmousedown: (e) => e.target === overlay && done(null) }, form);
    layer.append(overlay);
    const first = fields.find((f) => !f.disabled);
    if (first) {
      inputs[first.name].focus();
      inputs[first.name].select();
    }
  });
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

// ───────────────────────── file operations ─────────────────────────
async function openDialog() {
  const paths = await api.invoke('dialog:open');
  if (paths && paths.length) await openPaths(paths);
}

async function openPaths(paths) {
  let last = null;
  for (const p of paths) {
    const existing = tabs.find((t) => t.path && t.path.toLowerCase() === p.toLowerCase());
    if (existing) {
      last = existing;
      continue;
    }
    const r = await api.invoke('file:read', p);
    if (!r || r.error) {
      await api.invoke('dialog:message', { type: 'error', message: `Не удалось открыть «${basename(p)}»`, detail: r && r.error });
      continue;
    }
    if (r.recent) recent = r.recent;
    const cur = active();
    const reuse = cur && !cur.path && !isDirty(cur) && cur.content === '' && tabs.length === 1;
    const t = createTab({ path: r.path, text: r.text, encoding: r.encoding, eol: r.eol });
    if (reuse) destroyTab(cur);
    last = t;
  }
  if (last) activate(last);
}

function suggestName(t) {
  const ext = t.kind === 'md' ? '.md' : '.txt';
  if (t.path) return t.name;
  const first = (t.content.split('\n').find((l) => l.trim()) || '').replace(/^#+\s*/, '').trim();
  const clean = first.replace(/[\\/:*?"<>|#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return (clean || UNTITLED) + ext;
}

async function saveTab(t, { as = false } = {}) {
  if (!t) return false;
  const text = getText(t);
  let p = t.path;
  if (!p || as) {
    p = await api.invoke('dialog:save', {
      defaultName: suggestName(t),
      kind: t.kind,
      dir: t.path ? dirname(t.path) : undefined,
    });
    if (!p) return false;
  }
  const r = await api.invoke('file:write', { path: p, text, encoding: t.encoding, eol: t.eol });
  if (!r || r.error) {
    await api.invoke('dialog:message', { type: 'error', message: 'Не удалось сохранить файл', detail: r && r.error });
    return false;
  }
  if (r.recent) recent = r.recent;
  const oldKind = t.kind;
  t.path = p;
  t.name = r.name;
  t.saved = text;
  t.savedEncoding = t.encoding;
  t.savedEol = t.eol;
  const newKind = kindFromPath(p);
  if (newKind !== oldKind) setKind(t, newKind);
  if (t.id === activeId) updateBase(t);
  renderTabs();
  updateChrome();
  if (r.lossy) {
    api.invoke('dialog:message', {
      type: 'warning',
      message: `Часть символов не поддерживается кодировкой ${ENCODINGS[t.encoding]}`,
      detail: 'Они сохранены как «?». Чтобы сохранить текст без потерь, выберите UTF-8 в строке состояния и сохраните снова.',
    });
  }
  return true;
}

async function saveAll() {
  for (const t of [...tabs]) {
    flushEditor(t);
    if (isDirty(t)) {
      activate(t);
      if (!(await saveTab(t))) return;
    }
  }
}

let closing = false;
async function onRequestClose() {
  if (closing) return;
  closing = true;
  try {
    tabs.forEach(flushEditor);
    const dirty = tabs.filter(isDirty);
    if (dirty.length) {
      if (dirty.length === 1) activate(dirty[0]);
      const r = await api.invoke('dialog:unsaved', { name: dirty[0].name, count: dirty.length });
      if (r === 'cancel') return;
      if (r === 'save') {
        for (const t of dirty) {
          activate(t);
          if (!(await saveTab(t))) return;
        }
      }
    }
    api.confirmClose();
  } catch (err) {
    console.error(err);
    api.confirmClose();
  } finally {
    closing = false;
  }
}

function sanitizeForExport(html) {
  return html
    .replace(/\scontenteditable="[^"]*"/g, '')
    .replace(/<div class="toastui-editor-ww-code-block-language"[\s\S]*?<\/div>/g, '');
}

const PRINT_CSS = `
@page { margin: 18mm 18mm 20mm; }
body { font: 11.5pt/1.6 Georgia, "Times New Roman", serif; color: #141413; margin: 0; }
article { max-width: 760px; margin: 0 auto; }
h1,h2,h3,h4,h5,h6 { font-weight: 600; line-height: 1.3; margin: 1.2em 0 .4em; break-after: avoid; }
h1 { font-size: 1.8em; } h2 { font-size: 1.45em; } h3 { font-size: 1.2em; } h4 { font-size: 1.05em; }
p { margin: 0 0 .25em; } p:empty { min-height: .8em; }
a { color: #b0532f; }
blockquote { margin: .6em 0; padding: .1em 1em; border-left: 3px solid #d9d6cc; color: #4a4943; }
code { font-family: "Cascadia Code", Consolas, monospace; font-size: .88em; background: #f0eee6; border-radius: 4px; padding: .1em .3em; }
pre { background: #f5f4ee; border: 1px solid #e6e3d9; border-radius: 8px; padding: .8em 1em; white-space: pre-wrap; break-inside: avoid; }
pre code { background: none; padding: 0; }
pre.plain { background: none; border: 0; padding: 0; font: 10.5pt/1.5 "Cascadia Code", Consolas, monospace; }
table { border-collapse: collapse; margin: .6em 0; } th, td { border: 1px solid #d9d6cc; padding: .35em .7em; text-align: left; } th { background: #f0eee6; }
th p, td p { margin: 0; }
img { max-width: 100%; }
hr { border: 0; border-top: 1px solid #d9d6cc; margin: 1.2em 0; }
li.task-list-item { list-style: none; position: relative; }
li.task-list-item::before { content: "☐"; position: absolute; left: -1.3em; }
li.task-list-item.checked::before { content: "☑"; }
ul, ol { padding-left: 1.6em; }
`;

function buildExportHtml(t) {
  const text = getText(t);
  let body;
  if (t.kind === 'md') {
    syncEditorFromContent(t);
    body = sanitizeForExport(t.editor.getHTML());
  } else {
    body = `<pre class="plain">${escapeHtml(text)}</pre>`;
  }
  const base = t.path ? `<base href="${escapeHtml(fileUrl(dirname(t.path)) + '/')}">` : '';
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8">${base}<title>${escapeHtml(
    t.name
  )}</title><style>${PRINT_CSS}</style></head><body><article>${body}</article></body></html>`;
}

async function printTab() {
  const t = active();
  if (!t) return;
  const r = await api.invoke('print', { html: buildExportHtml(t) });
  if (r && !r.ok && r.reason && !/cancel/i.test(r.reason)) toast('Печать не выполнена: ' + r.reason);
}

async function exportPdf() {
  const t = active();
  if (!t) return;
  const r = await api.invoke('export:pdf', {
    html: buildExportHtml(t),
    defaultName: suggestName(t).replace(/\.[^.]+$/, '') + '.pdf',
    dir: t.path ? dirname(t.path) : undefined,
  });
  if (r && r.ok) toast('PDF сохранён');
  else if (r && r.error) api.invoke('dialog:message', { type: 'error', message: 'Не удалось создать PDF', detail: r.error });
}

async function copyMarkdown() {
  const t = active();
  if (!t) return;
  await api.invoke('clipboard:write', { text: getText(t) });
  flashCopied();
}
async function copyHtml() {
  const t = active();
  if (!t) return;
  const text = getText(t);
  const html = t.kind === 'md' ? (syncEditorFromContent(t), sanitizeForExport(t.editor.getHTML())) : `<pre>${escapeHtml(text)}</pre>`;
  await api.invoke('clipboard:write', { text, html });
  flashCopied('Скопировано с форматированием');
}
function flashCopied(msg) {
  const b = $('#copyBtn .split-main');
  b.textContent = 'Скопировано';
  b.classList.add('done');
  setTimeout(() => {
    b.textContent = 'Копировать';
    b.classList.remove('done');
  }, 1400);
  if (msg) toast(msg);
}

// ───────────────────────── edit commands ─────────────────────────
function sendKey(target, key, mods) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, code: 'Key' + key.toUpperCase(), bubbles: true, cancelable: true, ...mods })
  );
}
function undo() {
  const t = active();
  if (!t) return;
  if (t.mode === 'wysiwyg' && t.wwRoot) {
    t.wwRoot.focus();
    sendKey(t.wwRoot, 'z', { ctrlKey: true });
  } else {
    t.ta.focus();
    document.execCommand('undo');
  }
}
function redo() {
  const t = active();
  if (!t) return;
  if (t.mode === 'wysiwyg' && t.wwRoot) {
    t.wwRoot.focus();
    sendKey(t.wwRoot, 'z', { ctrlKey: true, shiftKey: true });
  } else {
    t.ta.focus();
    document.execCommand('redo');
  }
}
const nativeEdit = (cmd) => api.invoke('edit:native', cmd);

function insertText(s) {
  const t = active();
  if (!t) return;
  if (t.mode === 'wysiwyg' && t.editor) {
    t.editor.focus();
    t.editor.insertText(s);
  } else {
    t.ta.focus();
    document.execCommand('insertText', false, s);
  }
}

function insertDateTime() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  insertText(`${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`);
}

function wrapSourceSelection(before, after = before) {
  const t = active();
  if (!t || t.mode === 'wysiwyg' || t.kind !== 'md') return false;
  const ta = t.ta;
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const sel = ta.value.slice(s, e);
  ta.focus();
  if (sel.startsWith(before) && sel.endsWith(after) && sel.length >= before.length + after.length) {
    document.execCommand('insertText', false, sel.slice(before.length, sel.length - after.length));
    ta.setSelectionRange(s, e - before.length - after.length);
  } else {
    document.execCommand('insertText', false, before + sel + after);
    ta.setSelectionRange(s + before.length, s + before.length + sel.length);
  }
  return true;
}

async function goToLine() {
  const t = active();
  if (!t) return;
  if (t.mode === 'wysiwyg') setMode(t, 'source');
  const v = t.ta.value;
  const total = v.split('\n').length;
  const curLine = v.slice(0, t.ta.selectionStart).split('\n').length;
  const r = await modal({
    title: 'Перейти к строке',
    fields: [
      {
        name: 'line',
        label: 'Номер строки',
        type: 'number',
        value: String(curLine),
        min: 1,
        max: total,
        validate: (x) => {
          const n = Number(x);
          return Number.isInteger(n) && n >= 1 && n <= total ? null : `Введите число от 1 до ${total}`;
        },
      },
    ],
    ok: 'Перейти',
    width: 320,
  });
  if (!r) return;
  const n = Number(r.line);
  let idx = 0;
  for (let i = 1; i < n; i++) idx = v.indexOf('\n', idx) + 1;
  t.ta.focus();
  t.ta.setSelectionRange(idx, idx);
  scrollSourceToIndex(t, idx);
  scheduleStatus();
}

function zoom(delta) {
  const z = delta === 0 ? 100 : Math.min(400, Math.max(30, settings.zoom + delta));
  setSetting('zoom', z);
  toast(`Масштаб ${z}%`);
}

// ───────────────────────── find / replace ─────────────────────────
const find = { open: false, replace: false, query: '' };
const findbar = $('#findbar');
const findInput = $('#findInput');
const replaceInput = $('#replaceInput');
let findRefreshTimer = null;

function openFind(withReplace = false) {
  const t = active();
  if (!t) return;
  if (withReplace && t.mode === 'wysiwyg') {
    setMode(t, 'source');
    toast('Замена выполняется в режиме исходного кода');
  }
  let sel = '';
  if (t.mode === 'source') sel = t.ta.value.slice(t.ta.selectionStart, t.ta.selectionEnd);
  else sel = String(window.getSelection() || '');
  if (sel && !sel.includes('\n') && sel.length < 200) findInput.value = sel;
  find.open = true;
  find.replace = withReplace;
  findbar.hidden = false;
  findbar.classList.toggle('with-replace', withReplace);
  find.query = findInput.value;
  findInput.focus();
  findInput.select();
  refreshFind();
}

function closeFind() {
  if (!find.open) return;
  find.open = false;
  findbar.hidden = true;
  for (const t of tabs) t.marks.innerHTML = '';
  focusEditor(active());
}

function scheduleFindRefresh() {
  clearTimeout(findRefreshTimer);
  findRefreshTimer = setTimeout(refreshFind, 120);
}

function countIn(text, q) {
  if (!q) return 0;
  const hay = settings.matchCase ? text : text.toLowerCase();
  const needle = settings.matchCase ? q : q.toLowerCase();
  let n = 0;
  for (let i = hay.indexOf(needle); i !== -1 && n < 100000; i = hay.indexOf(needle, i + needle.length)) n++;
  return n;
}

function refreshFind() {
  const t = active();
  const fc = $('#findCount');
  findbar.classList.remove('notfound');
  if (!t || !find.open) return;
  if (t.mode === 'source') {
    const pieces = renderMarks(t);
    if (!find.query) fc.textContent = '';
    else if (!pieces.length) {
      fc.textContent = 'Нет совпадений';
      findbar.classList.add('notfound');
    } else {
      const i = pieces.findIndex(([s, e]) => s === t.ta.selectionStart && e === t.ta.selectionEnd);
      fc.textContent = i >= 0 ? `${i + 1} из ${fmtNum(pieces.length)}` : `${fmtNum(pieces.length)} ${plural(pieces.length, 'совпадение', 'совпадения', 'совпадений')}`;
    }
  } else {
    const n = find.query && t.wwRoot ? countIn(t.wwRoot.textContent, find.query) : 0;
    fc.textContent = !find.query ? '' : n ? `${fmtNum(n)} ${plural(n, 'совпадение', 'совпадения', 'совпадений')}` : 'Нет совпадений';
    findbar.classList.toggle('notfound', !!find.query && !n);
  }
}

function findStep(dir, { fromStart = false } = {}) {
  const t = active();
  if (!t) return false;
  const q = find.query;
  if (!q) {
    openFind(false);
    return false;
  }
  let ok;
  if (t.mode === 'source') {
    const ta = t.ta;
    const text = ta.value;
    const hay = settings.matchCase ? text : text.toLowerCase();
    const needle = settings.matchCase ? q : q.toLowerCase();
    let idx;
    if (dir > 0) {
      idx = hay.indexOf(needle, fromStart ? ta.selectionStart : ta.selectionEnd);
      if (idx < 0 && settings.wrapAround) idx = hay.indexOf(needle);
    } else {
      idx = ta.selectionStart > 0 ? hay.lastIndexOf(needle, ta.selectionStart - 1) : -1;
      if (idx < 0 && settings.wrapAround) idx = hay.lastIndexOf(needle);
    }
    ok = idx >= 0;
    if (ok) {
      ta.setSelectionRange(idx, idx + q.length);
      renderMarks(t);
      scrollSourceTo(t, t.marks.querySelector('mark.cur'));
      scheduleStatus();
    }
  } else {
    ok = findInWysiwyg(t, q, dir, fromStart);
  }
  refreshFind();
  if (!ok && q) {
    findbar.classList.add('notfound');
    if (!find.open) toast(`Не удаётся найти «${q}»`);
  }
  return ok;
}

function findInWysiwyg(t, q, dir, fromStart) {
  const root = t.wwRoot;
  if (!root) return false;
  const sel = window.getSelection();
  const inside = sel.rangeCount && root.contains(sel.anchorNode);
  if (!inside) {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.collapse(dir > 0);
    sel.removeAllRanges();
    sel.addRange(r);
  } else if (fromStart && dir > 0) {
    sel.collapseToStart();
  }
  for (let i = 0; i < 30; i++) {
    const found = window.find(q, settings.matchCase, dir < 0, settings.wrapAround, false, false, false);
    if (!found) return false;
    if (root.contains(window.getSelection().anchorNode)) return true;
  }
  return false;
}

function replaceOne() {
  const t = active();
  if (!t || !find.query) return;
  if (t.mode !== 'source') setMode(t, 'source');
  const ta = t.ta;
  const selText = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  const same = settings.matchCase ? selText === find.query : selText.toLowerCase() === find.query.toLowerCase();
  if (same) {
    ta.focus();
    const rep = replaceInput.value;
    if (rep) document.execCommand('insertText', false, rep);
    else document.execCommand('delete');
  }
  findStep(1);
  replaceInput.focus();
}

function replaceAll() {
  const t = active();
  const q = find.query;
  if (!t || !q) return;
  if (t.mode !== 'source') setMode(t, 'source');
  const ta = t.ta;
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), settings.matchCase ? 'g' : 'gi');
  const n = countIn(ta.value, q);
  if (!n) {
    toast('Совпадений нет');
    return;
  }
  const rep = replaceInput.value;
  const next = ta.value.replace(re, () => rep);
  const top = ta.scrollTop;
  ta.focus();
  ta.setSelectionRange(0, ta.value.length);
  if (next) document.execCommand('insertText', false, next);
  else document.execCommand('delete');
  ta.setSelectionRange(0, 0);
  ta.scrollTop = top;
  syncLayers(t);
  refreshFind();
  toast(`Заменено: ${fmtNum(n)}`);
  replaceInput.focus();
}

function findOptionsMenu(anchor) {
  showMenu(
    [
      { label: 'Учитывать регистр', checked: () => settings.matchCase, action: () => (setSetting('matchCase', !settings.matchCase), refreshFind(), findInput.focus()) },
      { label: 'Искать по кругу', checked: () => settings.wrapAround, action: () => (setSetting('wrapAround', !settings.wrapAround), findInput.focus()) },
    ],
    anchor,
    { align: 'right' }
  );
}

// ───────────────────────── formatting toolbar ─────────────────────────
const FMT = [
  { id: 'heading', icon: 'heading', title: 'Стиль текста', state: 'heading', drop: true },
  '|',
  { id: 'bold', icon: 'bold', title: 'Полужирный (Ctrl+B)', cmd: 'bold', state: 'strong' },
  { id: 'italic', icon: 'italic', title: 'Курсив (Ctrl+I)', cmd: 'italic', state: 'emph' },
  { id: 'strike', icon: 'strike', title: 'Зачёркнутый', cmd: 'strike', state: 'strike' },
  { id: 'code', icon: 'inlineCode', title: 'Код в строке (Ctrl+Shift+C)', cmd: 'code', state: 'code' },
  '|',
  { id: 'ul', icon: 'ul', title: 'Маркированный список', cmd: 'bulletList', state: 'bulletList' },
  { id: 'ol', icon: 'ol', title: 'Нумерованный список', cmd: 'orderedList', state: 'orderedList' },
  { id: 'task', icon: 'task', title: 'Список задач', cmd: 'taskList', state: 'taskList' },
  { id: 'indent', icon: 'indent', title: 'Увеличить отступ (Tab)', cmd: 'indent', disabledState: 'indent' },
  { id: 'outdent', icon: 'outdent', title: 'Уменьшить отступ (Shift+Tab)', cmd: 'outdent', disabledState: 'outdent' },
  '|',
  { id: 'quote', icon: 'quote', title: 'Цитата', cmd: 'blockQuote', state: 'blockQuote' },
  { id: 'codeblock', icon: 'codeBlock', title: 'Блок кода', cmd: 'codeBlock', state: 'codeBlock' },
  { id: 'hr', icon: 'hr', title: 'Разделитель', cmd: 'hr' },
  '|',
  { id: 'link', icon: 'link', title: 'Ссылка (Ctrl+K)' },
  { id: 'image', icon: 'image', title: 'Изображение' },
  { id: 'table', icon: 'table', title: 'Таблица', state: 'table' },
];

function buildFmtbar() {
  const bar = $('#fmtbar');
  for (const it of FMT) {
    if (it === '|') {
      bar.append(h('span', { class: 'fmt-sep' }));
      continue;
    }
    const b = h('button', {
      class: 'fmt-btn' + (it.drop ? ' drop' : ''),
      title: it.title,
      'data-id': it.id,
      html: icon(it.icon, 17) + (it.drop ? `<span class="fmt-label">Текст</span>` + icon('chevronDown', 12) : ''),
      onmousedown: (e) => e.preventDefault(),
      onclick: () => fmtAction(it, b),
    });
    it.el = b;
    bar.append(b);
  }
}

function fmtAction(it, btn) {
  const t = active();
  if (!t || !t.editor) return;
  const ed = t.editor;
  if (it.cmd) {
    ed.exec(it.cmd);
    return;
  }
  if (it.id === 'heading') {
    const items = [
      { label: 'Обычный текст', action: () => ed.exec('heading', { level: 0 }) },
      ...[1, 2, 3, 4, 5, 6].map((n) => ({
        label: `Заголовок ${n}`,
        accel: '#'.repeat(n),
        action: () => ed.exec('heading', { level: n }),
      })),
    ];
    const m = showMenu(items, btn);
    m.classList.add('heading-menu');
    return;
  }
  if (it.id === 'link') return insertLink();
  if (it.id === 'image') return insertImage();
  if (it.id === 'table') return tablePicker(btn);
}

function updateFmtState(state) {
  state = state || {};
  for (const it of FMT) {
    if (!it.el) continue;
    if (it.state) it.el.classList.toggle('active', !!(state[it.state] && state[it.state].active));
    if (it.disabledState) it.el.disabled = !!(state[it.disabledState] && state[it.disabledState].disabled);
  }
}

async function insertLink() {
  const t = active();
  if (!t) return;
  if (t.mode !== 'wysiwyg') {
    wrapSourceSelection('[', '](https://)');
    return;
  }
  const ed = t.editor;
  const selected = ed.getSelectedText ? ed.getSelectedText() : '';
  const r = await modal({
    title: 'Ссылка',
    fields: [
      { name: 'url', label: 'Адрес', placeholder: 'https://', validate: (v) => (v.trim() ? null : 'Укажите адрес ссылки') },
      { name: 'text', label: 'Текст', value: selected, disabled: !!selected, placeholder: 'Текст ссылки' },
    ],
    ok: 'Вставить',
  });
  if (!r) return;
  ed.focus();
  ed.exec('addLink', { linkUrl: r.url.trim(), linkText: r.text || r.url.trim() });
}

async function pickImagePath(t) {
  const p = await api.invoke('dialog:open-image');
  if (!p) return null;
  if (t.path) {
    const rel = await api.invoke('path:relative', { from: t.path, to: p });
    if (rel) return encodeURI(rel);
  }
  return fileUrl(p);
}

async function insertImage() {
  const t = active();
  if (!t) return;
  const r = await modal({
    title: 'Изображение',
    fields: [
      {
        name: 'url',
        label: 'Адрес или файл',
        placeholder: 'https://… или images/pic.png',
        button: { label: 'Обзор…', onClick: () => pickImagePath(t) },
        validate: (v) => (v.trim() ? null : 'Укажите адрес изображения'),
      },
      { name: 'alt', label: 'Описание', placeholder: 'Альтернативный текст' },
    ],
    ok: 'Вставить',
    width: 480,
  });
  if (!r) return;
  if (t.mode === 'wysiwyg') {
    t.editor.focus();
    t.editor.exec('addImage', { imageUrl: r.url.trim(), altText: r.alt });
  } else insertText(`![${r.alt}](${r.url.trim()})`);
}

function tablePicker(anchor) {
  const t = active();
  if (!t || !t.editor) return;
  const R = 8;
  const C = 8;
  const label = h('div', { class: 'grid-label' }, 'Таблица');
  const grid = h('div', { class: 'grid' });
  const cells = [];
  for (let r = 0; r < R; r++)
    for (let c = 0; c < C; c++) {
      const cell = h('div', { class: 'grid-cell', 'data-r': r, 'data-c': c });
      cells.push(cell);
      grid.append(cell);
    }
  grid.addEventListener('mouseover', (e) => {
    const cell = e.target.closest('.grid-cell');
    if (!cell) return;
    const rr = +cell.dataset.r;
    const cc = +cell.dataset.c;
    for (const x of cells) x.classList.toggle('on', +x.dataset.r <= rr && +x.dataset.c <= cc);
    label.textContent = `${cc + 1} × ${rr + 1}`;
  });
  grid.addEventListener('click', (e) => {
    const cell = e.target.closest('.grid-cell');
    if (!cell) return;
    closeMenus();
    t.editor.focus();
    t.editor.exec('addTable', { rowCount: +cell.dataset.r + 1, columnCount: +cell.dataset.c + 1, data: [] });
  });
  showPopover(h('div', { class: 'table-picker', onmousedown: (e) => e.preventDefault() }, grid, label), anchor);
}

// ───────────────────────── application menus ─────────────────────────
const cur = () => active();
const MENUS = {
  file: () => [
    { label: 'Новая вкладка', accel: 'Ctrl+N', action: newTab },
    { label: 'Новое окно', accel: 'Ctrl+Shift+N', action: () => api.invoke('win:new') },
    { label: 'Открыть…', accel: 'Ctrl+O', action: openDialog },
    {
      label: 'Последние файлы',
      submenu: () =>
        recent.length
          ? [
              ...recent.map((p) => ({ label: basename(p), accel: shortDir(p), title: p, action: () => openPaths([p]) })),
              '-',
              { label: 'Очистить список', action: async () => (recent = await api.invoke('recent:clear')) },
            ]
          : [{ label: 'Список пуст', disabled: true }],
    },
    '-',
    { label: 'Сохранить', accel: 'Ctrl+S', action: () => saveTab(cur()) },
    { label: 'Сохранить как…', accel: 'Ctrl+Shift+S', action: () => saveTab(cur(), { as: true }) },
    { label: 'Сохранить все', accel: 'Ctrl+Alt+S', action: saveAll },
    '-',
    { label: 'Печать…', accel: 'Ctrl+P', action: printTab },
    { label: 'Экспорт в PDF…', action: exportPdf },
    { label: 'Показать в папке', disabled: () => !cur() || !cur().path, action: () => api.invoke('shell:reveal', cur().path) },
    '-',
    { label: 'Закрыть вкладку', accel: 'Ctrl+W', action: () => closeTab(cur()) },
    { label: 'Закрыть окно', accel: 'Ctrl+Shift+W', action: () => api.invoke('win:close') },
    { label: 'Выход', action: () => api.invoke('app:quit') },
  ],
  edit: () => [
    { label: 'Отменить', accel: 'Ctrl+Z', action: undo },
    { label: 'Повторить', accel: 'Ctrl+Y', action: redo },
    '-',
    { label: 'Вырезать', accel: 'Ctrl+X', action: () => nativeEdit('cut') },
    { label: 'Копировать', accel: 'Ctrl+C', action: () => nativeEdit('copy') },
    { label: 'Вставить', accel: 'Ctrl+V', action: () => nativeEdit('paste') },
    { label: 'Удалить', accel: 'Del', action: () => nativeEdit('delete') },
    '-',
    { label: 'Найти…', accel: 'Ctrl+F', action: () => openFind(false) },
    { label: 'Найти далее', accel: 'F3', action: () => findStep(1) },
    { label: 'Найти ранее', accel: 'Shift+F3', action: () => findStep(-1) },
    { label: 'Заменить…', accel: 'Ctrl+H', action: () => openFind(true) },
    { label: 'Перейти…', accel: 'Ctrl+G', action: goToLine },
    '-',
    { label: 'Выделить всё', accel: 'Ctrl+A', action: () => nativeEdit('selectAll') },
    { label: 'Время и дата', accel: 'F5', action: insertDateTime },
  ],
  view: () => [
    {
      label: 'Визуальный редактор',
      radio: true,
      checked: () => cur() && cur().kind === 'md' && cur().mode === 'wysiwyg',
      disabled: () => !cur() || cur().kind !== 'md',
      accel: 'Ctrl+/',
      action: () => setMode(cur(), 'wysiwyg'),
    },
    {
      label: 'Исходный код',
      radio: true,
      checked: () => cur() && (cur().kind !== 'md' || cur().mode === 'source'),
      accel: 'Ctrl+/',
      action: () => setMode(cur(), 'source'),
    },
    '-',
    {
      label: 'Масштаб',
      submenu: [
        { label: 'Увеличить', accel: 'Ctrl+Плюс', action: () => zoom(10) },
        { label: 'Уменьшить', accel: 'Ctrl+Минус', action: () => zoom(-10) },
        { label: 'Восстановить масштаб по умолчанию', accel: 'Ctrl+0', action: () => zoom(0) },
      ],
    },
    {
      label: 'Тема',
      submenu: () =>
        [
          ['system', 'Как в системе'],
          ['light', 'Светлая'],
          ['dark', 'Тёмная'],
        ].map(([k, l]) => ({ label: l, radio: true, checked: settings.theme === k, action: () => setSetting('theme', k) })),
    },
    {
      label: 'Шрифт документа',
      submenu: () =>
        [
          ['serif', 'С засечками (как в Claude)'],
          ['sans', 'Без засечек'],
          ['mono', 'Моноширинный'],
        ].map(([k, l]) => ({ label: l, radio: true, checked: settings.font === k, action: () => setSetting('font', k) })),
    },
    '-',
    { label: 'Панель форматирования', checked: () => settings.toolbar, action: () => setSetting('toolbar', !settings.toolbar) },
    { label: 'Строка состояния', checked: () => settings.statusBar, action: () => setSetting('statusBar', !settings.statusBar) },
    { label: 'Перенос по словам', checked: () => settings.wrap, action: () => setSetting('wrap', !settings.wrap) },
    { label: 'Проверка орфографии', checked: () => settings.spell, action: () => setSetting('spell', !settings.spell) },
    '-',
    {
      label: 'Тип документа',
      disabled: () => !cur(),
      submenu: () => [
        { label: 'Markdown', radio: true, checked: cur().kind === 'md', action: () => setKind(cur(), 'md') },
        { label: 'Обычный текст', radio: true, checked: cur().kind === 'txt', action: () => setKind(cur(), 'txt') },
      ],
    },
    {
      label: 'Открывать Markdown в режиме',
      submenu: () => [
        { label: 'Визуальный редактор', radio: true, checked: settings.mdMode === 'wysiwyg', action: () => setSetting('mdMode', 'wysiwyg') },
        { label: 'Исходный код', radio: true, checked: settings.mdMode === 'source', action: () => setSetting('mdMode', 'source') },
      ],
    },
  ],
  help: () => [
    { label: 'Сайт разработчика', action: () => api.invoke('shell:open', ABOUT.site) },
    { label: 'Написать разработчику', action: () => api.invoke('shell:open', 'mailto:' + ABOUT.email) },
    '-',
    { label: 'О программе Markpad', accel: 'F1', action: showAbout },
  ],
};

// ───────────────────────── about ─────────────────────────
let appVersion = '';
const ABOUT = {
  company: 'ООО «Инфопульс»',
  site: 'https://1simple.by',
  siteLabel: '1simple.by',
  email: 'sales@1simple.by',
  year: 2026,
};
const MIT_TEXT = `MIT License

Copyright (c) ${ABOUT.year} ООО «Инфопульс»

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

function showAbout() {
  closeMenus();
  if (layer.querySelector('.about')) return;
  const prevFocus = document.activeElement;
  const link = (href, text) =>
    h('a', {
      href: '#',
      class: 'about-link',
      title: href.replace(/^mailto:/, ''),
      onclick: (e) => {
        e.preventDefault();
        api.invoke('shell:open', href);
      },
    }, text);
  const licText = h('pre', { class: 'about-license', hidden: true }, MIT_TEXT);
  const licToggle = h('button', {
    type: 'button',
    class: 'about-textbtn',
    onclick: () => {
      licText.hidden = !licText.hidden;
      licToggle.textContent = licText.hidden ? 'Текст лицензии' : 'Скрыть текст лицензии';
    },
  }, 'Текст лицензии');

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const box = h(
    'div',
    { class: 'modal about', role: 'dialog', 'aria-label': 'О программе' },
    h('button', { type: 'button', class: 'icon-btn about-close', title: 'Закрыть (Esc)', html: icon('x', 16), onclick: close }),
    h(
      'div',
      { class: 'about-head' },
      h('div', { class: 'about-logo', html: $('.app-icon').innerHTML }),
      h(
        'div',
        {},
        h('div', { class: 'about-name' }, 'Markpad'),
        h('div', { class: 'about-ver' }, `Версия ${appVersion || '1.0'}`)
      )
    ),
    h('p', { class: 'about-desc' }, 'Редактор Markdown и текстовых файлов: визуальное редактирование, исходный код, вкладки.'),
    h(
      'div',
      { class: 'about-card' },
      h('div', { class: 'about-label' }, 'Разработчик'),
      h('div', { class: 'about-company' }, ABOUT.company),
      h('div', { class: 'about-pitch' }, 'Внедряем и развиваем Битрикс24 и 1С, создаём приложения под задачи бизнеса.'),
      h(
        'div',
        { class: 'about-contacts' },
        h('span', { html: icon('link', 14) }), link(ABOUT.site, ABOUT.siteLabel),
        h('span', { html: icon('mail', 14) }), link('mailto:' + ABOUT.email, ABOUT.email)
      )
    ),
    h(
      'div',
      { class: 'about-legal' },
      h('div', {}, `© ${ABOUT.year} ${ABOUT.company}. Распространяется по лицензии MIT.`),
      h('div', {}, 'Используются Electron, Chromium и Toast UI Editor — каждый под своей открытой лицензией.'),
      licToggle,
      licText
    ),
    h('div', { class: 'modal-buttons' }, h('span', { class: 'grow' }), h('button', { type: 'button', class: 'txt-btn primary', onclick: close }, 'OK'))
  );
  const overlay = h('div', { class: 'modal-overlay', onmousedown: (e) => e.target === overlay && close() }, box);
  document.addEventListener('keydown', onKey, true);
  layer.append(overlay);
  box.querySelector('.txt-btn.primary').focus();
}

function shortDir(p) {
  const d = dirname(p);
  return d.length > 34 ? '…' + d.slice(-33) : d;
}

function openTopMenu(key, btn) {
  closeMenus();
  showMenu(MENUS[key](), btn, { key });
  btn.classList.add('open');
}

function copyMenu(anchor) {
  const t = active();
  showMenu(
    [
      { label: 'Копировать Markdown', action: copyMarkdown },
      { label: 'Копировать с форматированием', disabled: !t || t.kind !== 'md', action: copyHtml },
      '-',
      { label: 'Экспорт в PDF…', action: exportPdf },
      { label: 'Печать…', accel: 'Ctrl+P', action: printTab },
      { label: 'Показать в папке', disabled: !t || !t.path, action: () => api.invoke('shell:reveal', t.path) },
    ],
    anchor,
    { align: 'right' }
  );
  anchor.closest('.split').classList.add('open');
}

// ───────────────────────── keyboard ─────────────────────────
function comboOf(e) {
  let k;
  const c = e.code || '';
  if (c.startsWith('Key')) k = c.slice(3);
  else if (c.startsWith('Digit')) k = c.slice(5);
  else if (c === 'Equal' || c === 'NumpadAdd') k = '=';
  else if (c === 'Minus' || c === 'NumpadSubtract') k = '-';
  else if (c === 'Numpad0') k = '0';
  else if (c === 'Slash' || c === 'NumpadDivide') k = '/';
  else k = e.key;
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + k;
}

const SHORTCUTS = {
  'Ctrl+N': newTab,
  'Ctrl+T': newTab,
  'Ctrl+Shift+N': () => api.invoke('win:new'),
  'Ctrl+O': openDialog,
  'Ctrl+S': () => saveTab(cur()),
  'Ctrl+Shift+S': () => saveTab(cur(), { as: true }),
  'Ctrl+Alt+S': saveAll,
  'Ctrl+P': printTab,
  'Ctrl+W': () => closeTab(cur()),
  'Ctrl+F4': () => closeTab(cur()),
  'Ctrl+Shift+W': () => api.invoke('win:close'),
  'Ctrl+F': () => openFind(false),
  'Ctrl+H': () => openFind(true),
  F3: () => findStep(1),
  'Shift+F3': () => findStep(-1),
  'Ctrl+G': goToLine,
  F5: insertDateTime,
  'Ctrl+=': () => zoom(10),
  'Ctrl+Shift+=': () => zoom(10),
  'Ctrl+-': () => zoom(-10),
  'Ctrl+0': () => zoom(0),
  'Ctrl+/': toggleMode,
  'Ctrl+E': toggleMode,
  'Ctrl+Tab': () => cycleTab(1),
  'Ctrl+Shift+Tab': () => cycleTab(-1),
  'Ctrl+PageDown': () => cycleTab(1),
  'Ctrl+PageUp': () => cycleTab(-1),
  'Alt+F': () => openTopMenu('file', $('.menu-btn[data-menu=file]')),
  'Alt+E': () => openTopMenu('edit', $('.menu-btn[data-menu=edit]')),
  'Alt+V': () => openTopMenu('view', $('.menu-btn[data-menu=view]')),
  'Alt+H': () => openTopMenu('help', $('.menu-btn[data-menu=help]')),
  F1: showAbout,
};
for (let i = 1; i <= 9; i++) SHORTCUTS['Ctrl+' + i] = () => activate(i === 9 ? tabs[tabs.length - 1] : tabs[i - 1]);

function cycleTab(d) {
  const t = active();
  if (!t || tabs.length < 2) return;
  activate(tabs[(tabs.indexOf(t) + d + tabs.length) % tabs.length]);
}

window.addEventListener(
  'keydown',
  (e) => {
    if (e.isComposing) return;
    if (layer.querySelector('.modal-overlay')) return;
    const combo = comboOf(e);
    if (e.key === 'Escape') {
      if (menuState) {
        closeMenus();
        e.preventDefault();
        return;
      }
      if (find.open) {
        closeFind();
        e.preventDefault();
        return;
      }
      return;
    }
    if (layer.querySelector('.modal-overlay')) return;
    const t = active();
    // Editor-context shortcuts
    if (t && t.mode === 'wysiwyg' && e.target.closest && e.target.closest('.ww-host')) {
      if (combo === 'Ctrl+Y') {
        e.preventDefault();
        e.stopPropagation();
        redo();
        return;
      }
      if (combo === 'Ctrl+K') {
        e.preventDefault();
        e.stopPropagation();
        insertLink();
        return;
      }
    }
    if (t && t.mode === 'source' && t.kind === 'md' && e.target === t.ta) {
      const wrap = { 'Ctrl+B': ['**'], 'Ctrl+I': ['*'], 'Ctrl+K': null };
      if (combo in wrap) {
        e.preventDefault();
        if (combo === 'Ctrl+K') insertLink();
        else wrapSourceSelection(...wrap[combo]);
        return;
      }
    }
    if (e.target === findInput || e.target === replaceInput) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.target === replaceInput) {
          if (e.ctrlKey && e.altKey) replaceAll();
          else replaceOne();
        } else findStep(e.shiftKey ? -1 : 1);
        return;
      }
    }
    const fn = SHORTCUTS[combo];
    if (fn) {
      e.preventDefault();
      e.stopPropagation();
      closeMenus();
      fn();
    }
  },
  true
);

panesEl.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoom(e.deltaY < 0 ? 10 : -10);
  },
  { passive: false }
);

// ───────────────────────── drag & drop files ─────────────────────────
let dropTimer = null;
const isImageItem = (it) => it.kind === 'file' && /^image\//.test(it.type);
window.addEventListener(
  'dragover',
  (e) => {
    const dt = e.dataTransfer;
    if (!dt || !dt.types.includes('Files')) return;
    const items = [...dt.items];
    const allImages = items.length && items.every(isImageItem);
    const overEditor = e.target.closest && e.target.closest('.ww-host');
    if (allImages && overEditor) return; // let the editor handle image drops
    e.preventDefault();
    dt.dropEffect = 'copy';
    if (!allImages) {
      $('#dropzone').classList.add('show');
      clearTimeout(dropTimer);
      dropTimer = setTimeout(() => $('#dropzone').classList.remove('show'), 160);
    }
  },
  true
);
window.addEventListener(
  'drop',
  async (e) => {
    const dt = e.dataTransfer;
    if (!dt || !dt.files || !dt.files.length) return;
    const files = [...dt.files];
    const allImages = files.every((f) => /^image\//.test(f.type));
    const overEditor = e.target.closest && e.target.closest('.ww-host');
    if (allImages && overEditor) return;
    e.preventDefault();
    e.stopPropagation();
    $('#dropzone').classList.remove('show');
    const t = active();
    if (allImages && t && t.kind === 'md' && t.mode === 'source') {
      const parts = [];
      for (const f of files) {
        const p = api.pathForFile(f);
        if (!p) continue;
        const rel = t.path ? await api.invoke('path:relative', { from: t.path, to: p }) : null;
        parts.push(`![${f.name.replace(/\.[^.]+$/, '')}](${rel ? encodeURI(rel) : fileUrl(p)})`);
      }
      if (parts.length) insertText(parts.join('\n'));
      return;
    }
    const paths = files.map((f) => api.pathForFile(f)).filter(Boolean);
    if (paths.length) openPaths(paths);
  },
  true
);

// ───────────────────────── wiring ─────────────────────────
function wireStatic() {
  panesEl.append(findbar);
  $('#newtab').innerHTML = icon('plus', 16);
  $('#newtab').addEventListener('click', newTab);
  $('#tabstrip').addEventListener('dblclick', (e) => {
    if (e.target.id === 'tabs' || e.target.id === 'tabstrip') newTab();
  });
  $('#tabs').addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      $('#tabs').scrollLeft += e.deltaY;
    }
  }, { passive: true });

  document.querySelectorAll('.menu-btn').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (menuState && menuState.key === btn.dataset.menu) closeMenus();
      else openTopMenu(btn.dataset.menu, btn);
    });
    btn.addEventListener('mouseenter', () => {
      if (menuState && menuState.key && menuState.key !== btn.dataset.menu) openTopMenu(btn.dataset.menu, btn);
    });
  });

  const vt = $('#viewToggle');
  vt.querySelector('[data-mode=wysiwyg]').innerHTML = icon('eye', 17);
  vt.querySelector('[data-mode=source]').innerHTML = icon('code', 17);
  vt.addEventListener('mousedown', (e) => e.preventDefault());
  vt.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && !b.disabled) setMode(active(), b.dataset.mode);
  });

  const cb = $('#copyBtn');
  cb.addEventListener('mousedown', (e) => e.preventDefault());
  cb.querySelector('.split-main').addEventListener('click', copyMarkdown);
  cb.querySelector('.split-arrow').innerHTML = icon('chevronDown', 14);
  cb.querySelector('.split-arrow').addEventListener('click', (e) => copyMenu(e.currentTarget));

  $('#findToggleReplace').innerHTML = icon('chevronRight', 14);
  $('#findPrev').innerHTML = icon('chevronUp', 16);
  $('#findNext').innerHTML = icon('chevronDown', 16);
  $('#findOptions').innerHTML = icon('sliders', 16);
  $('#findClose').innerHTML = icon('x', 16);
  $('#findToggleReplace').addEventListener('click', () => openFind(!find.replace));
  $('#findPrev').addEventListener('click', () => findStep(-1));
  $('#findNext').addEventListener('click', () => findStep(1));
  $('#findOptions').addEventListener('click', (e) => findOptionsMenu(e.currentTarget));
  $('#findClose').addEventListener('click', closeFind);
  $('#replaceOne').addEventListener('click', replaceOne);
  $('#replaceAll').addEventListener('click', replaceAll);
  findInput.addEventListener('input', () => {
    find.query = findInput.value;
    const t = active();
    if (find.query && t) findStep(1, { fromStart: true });
    else refreshFind();
    findInput.focus();
  });

  $('#stMode').addEventListener('click', toggleMode);
  $('#stEol').addEventListener('click', (e) => {
    const t = active();
    if (!t) return;
    showMenu(
      Object.entries(EOL_LABEL).map(([k, l]) => ({
        label: l,
        radio: true,
        checked: t.eol === k,
        action: () => {
          t.eol = k;
          contentChanged(t);
          updateStatus();
        },
      })),
      e.currentTarget,
      { align: 'right' }
    );
  });
  $('#stEnc').addEventListener('click', (e) => {
    const t = active();
    if (!t) return;
    showMenu(
      Object.entries(ENCODINGS).map(([k, l]) => ({
        label: l,
        radio: true,
        checked: t.encoding === k,
        action: () => {
          t.encoding = k;
          contentChanged(t);
          updateStatus();
          toast(`Файл будет сохранён в кодировке ${l}`);
        },
      })),
      e.currentTarget,
      { align: 'right' }
    );
  });

  document.addEventListener('selectionchange', () => {
    const t = active();
    if (t && t.mode === 'source') scheduleStatus();
  });

  buildFmtbar();
}

async function init() {
  api.on('app:request-close', onRequestClose);
  api.on('open-files', (files) => openPaths(files));
  wireStatic();
  applySettings();
  let info = { files: [], recent: [] };
  try {
    info = await api.invoke('app:ready');
  } catch (err) {
    console.error(err);
  }
  recent = info.recent || [];
  if (info.encodings) ENCODINGS = info.encodings;
  if (info.version) appVersion = info.version;
  if (info.files && info.files.length) await openPaths(info.files);
  if (!tabs.length) newTab();
}

window.addEventListener('error', (e) => console.error(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => console.error(e.reason));
init();
