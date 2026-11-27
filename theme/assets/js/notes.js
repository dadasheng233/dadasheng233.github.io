/* 晚风小筑 · 随笔
   纯前端随手记：文字 + 粘贴截图，存在浏览器 IndexedDB，可导出 JSON 备份。 */
(() => {
  'use strict';

  const app = document.getElementById('notes-app');
  if (!app) return;

  const $ = (selector) => app.querySelector(selector);
  const $$ = (selector) => Array.from(app.querySelectorAll(selector));
  const DB_NAME = 'wanfeng-notes';
  const DB_VERSION = 1;
  const STORE = 'notes';

  const state = {
    notes: [],
    current: null,
    dirty: false,
    search: '',
    urls: new Map()
  };

  /* ---------------- IndexedDB ---------------- */

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('当前浏览器不支持 IndexedDB'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('打开本地数据库失败'));
    });
    return dbPromise;
  }

  async function withStore(mode, action) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      let result;
      try {
        result = action(store);
      } catch (error) {
        reject(error);
        return;
      }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('本地数据库操作失败'));
      tx.onabort = () => reject(tx.error || new Error('本地数据库操作取消'));
    });
  }

  const db = {
    all: () => withStore('readonly', (store) => {
      const request = store.getAll();
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
      });
    }),
    put: (note) => withStore('readwrite', (store) => store.put(note)),
    remove: (id) => withStore('readwrite', (store) => store.delete(id))
  };

  /* ---------------- 小工具 ---------------- */

  const escapeHtml = (value = '') => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const newId = () => 'n_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

  const formatTime = (value) => {
    if (!value) return '';
    const date = new Date(value);
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  const titleOf = (note) => {
    const title = (note.title || '').trim();
    if (title) return title;
    const first = (note.body || '')
      .replace(/!\[[^\]]*\]\(img:[^)]+\)/g, '')
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean);
    return first ? first.slice(0, 40) : '无标题';
  };

  const excerptOf = (note) => {
    const text = (note.body || '')
      .replace(/!\[[^\]]*\]\(img:[^)]+\)/g, '')
      .replace(/[*`#>\[\]]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text.slice(0, 70) || (note.images && note.images.length ? '图片笔记' : '还没有内容');
  };

  function status(message) {
    const node = $('#note-status');
    if (node) node.textContent = message;
  }

  function markDirty() {
    state.dirty = true;
    status('未保存');
  }

  /* ---------------- 图片 URL 管理 ---------------- */

  function urlFor(note, image) {
    const key = (note.id || 'draft') + ':' + image.id;
    if (!state.urls.has(key)) {
      state.urls.set(key, URL.createObjectURL(image.blob));
    }
    return state.urls.get(key);
  }

  function revokeUrls() {
    state.urls.forEach((url) => URL.revokeObjectURL(url));
    state.urls.clear();
  }

  /* ---------------- 渲染 ---------------- */

  function renderList() {
    const list = $('#notes-list');
    if (!list) return;
    const query = state.search.trim().toLowerCase();
    const notes = state.notes.filter((note) => {
      if (!query) return true;
      return (note.title || '').toLowerCase().includes(query)
        || (note.body || '').toLowerCase().includes(query);
    });

    if (!notes.length) {
      list.innerHTML = `<div class="notes-list-empty">${state.notes.length ? '没有匹配的随笔' : '还没有随笔，点「新建」写一条。'}</div>`;
      return;
    }

    list.innerHTML = notes.map((note) => `
      <button class="note-item${state.current && state.current.id === note.id ? ' is-active' : ''}" type="button" data-note-id="${escapeHtml(note.id)}">
        <span class="note-item-title">${escapeHtml(titleOf(note))}</span>
        <span class="note-item-excerpt">${escapeHtml(excerptOf(note))}</span>
        <span class="note-item-meta">${escapeHtml(formatTime(note.updatedAt || note.createdAt))}
          ${note.images && note.images.length ? ` · ${note.images.length} 张图` : ''}</span>
      </button>`).join('');
  }

  function renderPreview() {
    const preview = $('#note-preview');
    if (!preview || !state.current) return;
    const note = state.current;
    const raw = String(note.body || '');
    const pattern = /!\[([^\]]*)\]\(img:([A-Za-z0-9_-]+)\)/g;
    let html = '';
    let last = 0;
    let match;

    const renderText = (text) => {
      const trimmed = text.replace(/^\n+|\n+$/g, '');
      if (!trimmed) return '';
      return trimmed.split(/\n{2,}/).map((block) => {
        const body = block.split('\n').map((line) => inline(line)).join('<br>');
        return `<p>${body}</p>`;
      }).join('');
    };

    while ((match = pattern.exec(raw))) {
      html += renderText(raw.slice(last, match.index));
      const alt = escapeHtml(match[1] || '截图');
      html += `<figure class="note-figure"><img data-note-img="${escapeHtml(match[2])}" alt="${alt}" loading="lazy"></figure>`;
      last = match.index + match[0].length;
    }
    html += renderText(raw.slice(last));

    preview.innerHTML = html || '<p class="notes-preview-empty">预览会出现在这里…</p>';
    preview.querySelectorAll('img[data-note-img]').forEach((img) => {
      const image = (note.images || []).find((item) => item.id === img.dataset.noteImg);
      if (image) img.src = urlFor(note, image);
    });
  }

  function inline(text) {
    let value = escapeHtml(text);
    value = value.replace(/`([^`]+)`/g, '<code>$1</code>');
    value = value.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    value = value.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
    value = value.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return value;
  }

  function renderImages() {
    const box = $('#note-images');
    if (!box || !state.current) return;
    const images = state.current.images || [];
    if (!images.length) {
      box.innerHTML = '';
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.innerHTML = images.map((image) => `
      <figure class="note-thumb">
        <img src="${urlFor(state.current, image)}" alt="截图" loading="lazy">
        <button type="button" data-remove-image="${escapeHtml(image.id)}" aria-label="删除这张图">×</button>
      </figure>`).join('');
  }

  function showEditor() {
    $('#notes-empty').hidden = true;
    $('#notes-form').hidden = false;
  }

  function showEmpty() {
    $('#notes-empty').hidden = false;
    $('#notes-form').hidden = true;
  }

  function renderEditor() {
    if (!state.current) {
      showEmpty();
      return;
    }
    showEditor();
    $('#note-title').value = state.current.title || '';
    $('#note-body').value = state.current.body || '';
    $('#note-time').textContent = state.current.id
      ? '更新于 ' + formatTime(state.current.updatedAt || state.current.createdAt)
      : '新笔记';
    status(state.dirty ? '未保存' : '');
    renderImages();
    renderPreview();
    renderList();
  }

  /* ---------------- 操作 ---------------- */

  async function loadNotes() {
    try {
      state.notes = (await db.all()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      renderList();
    } catch (error) {
      console.error('[notes] load failed', error);
      $('#notes-list').innerHTML = `<div class="notes-list-empty">本地数据库打不开：${escapeHtml(error.message)}</div>`;
    }
  }

  function newNote() {
    if (state.dirty && !window.confirm('当前随笔还没保存，直接新建吗？')) return;
    revokeUrls();
    state.current = {
      id: null,
      title: '',
      body: '',
      images: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    state.dirty = false;
    renderEditor();
    $('#note-title').focus();
  }

  function openNote(id) {
    if (state.current && state.current.id === id) return;
    if (state.dirty && !window.confirm('当前随笔还没保存，切换会丢掉改动，继续吗？')) return;
    const note = state.notes.find((item) => item.id === id);
    if (!note) return;
    revokeUrls();
    state.current = note;
    state.dirty = false;
    renderEditor();
    $('#note-body').focus();
  }

  async function saveNote() {
    if (!state.current) return;
    const title = $('#note-title').value.trim();
    const body = $('#note-body').value;
    const images = state.current.images || [];
    if (!title && !body.trim() && !images.length) {
      status('写点什么再保存');
      return;
    }
    const now = Date.now();
    if (!state.current.id) state.current.id = newId();
    state.current.title = title;
    state.current.body = body;
    state.current.updatedAt = now;
    if (!state.current.createdAt) state.current.createdAt = now;
    try {
      await db.put(state.current);
      state.dirty = false;
      await loadNotes();
      status('已保存 ' + formatTime(now).slice(11));
      $('#note-time').textContent = '更新于 ' + formatTime(now);
      renderList();
    } catch (error) {
      console.error('[notes] save failed', error);
      status('保存失败：' + error.message);
    }
  }

  async function deleteCurrent() {
    if (!state.current) return;
    if (!state.current.id) {
      state.current = null;
      state.dirty = false;
      showEmpty();
      return;
    }
    if (!window.confirm('删除这条随笔？删除后不能恢复。')) return;
    try {
      await db.remove(state.current.id);
      state.current = null;
      state.dirty = false;
      revokeUrls();
      showEmpty();
      await loadNotes();
    } catch (error) {
      status('删除失败：' + error.message);
    }
  }

  function insertAtCursor(text) {
    const body = $('#note-body');
    const start = body.selectionStart || 0;
    const end = body.selectionEnd || 0;
    body.value = body.value.slice(0, start) + text + body.value.slice(end);
    const position = start + text.length;
    body.setSelectionRange(position, position);
    body.focus();
  }

  function addImages(files) {
    if (!state.current) newNote();
    const images = Array.from(files || []).filter((file) => file && file.type.startsWith('image/'));
    if (!images.length) return;
    images.forEach((file) => {
      const image = { id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6), type: file.type, blob: file };
      state.current.images.push(image);
      insertAtCursor(`\n![截图](img:${image.id})\n`);
    });
    const body = $('#note-body');
    if (body) state.current.body = body.value;
    markDirty();
    renderImages();
    renderPreview();
  }

  function removeImage(id) {
    if (!state.current) return;
    state.current.images = (state.current.images || []).filter((image) => image.id !== id);
    state.current.body = (state.current.body || '').replace(new RegExp(`!\\[[^\\]]*\\]\\(img:${id}\\)`, 'g'), '');
    const body = $('#note-body');
    if (body) body.value = state.current.body;
    markDirty();
    renderImages();
    renderPreview();
  }

  async function exportAll() {
    const notes = state.notes;
    if (!notes.length) {
      status('还没有可导出的随笔');
      return;
    }
    try {
      const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        notes: []
      };
      for (const note of notes) {
        const images = [];
        for (const image of note.images || []) {
          images.push({ id: image.id, type: image.type, dataUrl: await blobToDataUrl(image.blob) });
        }
        payload.notes.push({
          id: note.id,
          title: note.title,
          body: note.body,
          createdAt: note.createdAt,
          updatedAt: note.updatedAt,
          images
        });
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const date = new Date();
      const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
      link.href = url;
      link.download = `wanfeng-notes-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status('已导出 ' + notes.length + ' 条随笔');
    } catch (error) {
      status('导出失败：' + error.message);
    }
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error('读取图片失败'));
      reader.readAsDataURL(blob);
    });
  }

  function openLightbox(url, alt) {
    const lightbox = document.getElementById('lightbox');
    const image = document.getElementById('lightbox-image');
    if (!lightbox || !image) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    image.classList.remove('is-zoomed');
    lightbox.classList.remove('is-zoomed');
    image.src = url;
    image.alt = alt || '';
    const caption = document.getElementById('lightbox-caption');
    if (caption) caption.textContent = alt || '';
    lightbox.classList.add('is-open');
    lightbox.setAttribute('aria-hidden', 'false');
    const close = document.getElementById('lightbox-close');
    if (close) close.focus();
  }

  function toggleLightboxZoom() {
    const lightbox = document.getElementById('lightbox');
    const image = document.getElementById('lightbox-image');
    if (!lightbox || !image) return;
    const zoomed = image.classList.toggle('is-zoomed');
    lightbox.classList.toggle('is-zoomed', zoomed);
  }

  /* ---------------- 事件 ---------------- */

  $('#note-new')?.addEventListener('click', newNote);
  $('#note-empty-new')?.addEventListener('click', newNote);
  $('#note-search')?.addEventListener('input', (event) => {
    state.search = event.target.value;
    renderList();
  });

  $('#notes-list')?.addEventListener('click', (event) => {
    const item = event.target.closest('[data-note-id]');
    if (item) openNote(item.dataset.noteId);
  });

  $('#notes-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    saveNote();
  });

  $('#note-title')?.addEventListener('input', markDirty);
  $('#note-body')?.addEventListener('input', () => {
    if (state.current) state.current.body = $('#note-body').value;
    markDirty();
    renderPreview();
  });

  $('#note-body')?.addEventListener('paste', (event) => {
    const items = (event.clipboardData && event.clipboardData.items) || [];
    const files = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (!files.length) return;
    event.preventDefault();
    addImages(files);
  });

  $('#note-image-input')?.addEventListener('change', (event) => {
    addImages(event.target.files);
    event.target.value = '';
  });

  $('#note-images')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-image]');
    if (button) {
      removeImage(button.dataset.removeImage);
      return;
    }
    const image = event.target.closest('img');
    if (image) openLightbox(image.src, image.alt || '截图');
  });

  $('#note-preview')?.addEventListener('click', (event) => {
    const image = event.target.closest('img[data-note-img]');
    if (image) openLightbox(image.src, image.alt || '截图');
  });

  document.getElementById('lightbox-image')?.addEventListener('click', toggleLightboxZoom);

  const editor = $('#notes-editor');
  const focusButton = $('#note-focus');
  focusButton?.addEventListener('click', () => {
    if (!editor) return;
    const focused = editor.classList.toggle('is-focus');
    focusButton.textContent = focused ? '退出放大' : '放大预览';
    if (focused) renderPreview();
  });

  $('#note-delete')?.addEventListener('click', deleteCurrent);
  $('#note-export')?.addEventListener('click', exportAll);

  ['dragenter', 'dragover'].forEach((type) => {
    $('#notes-form')?.addEventListener(type, (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });
  });
  $('#notes-form')?.addEventListener('drop', (event) => {
    event.preventDefault();
    const files = event.dataTransfer && event.dataTransfer.files;
    if (files && files.length) addImages(files);
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      if (!state.current) return;
      event.preventDefault();
      saveNote();
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  loadNotes();
})();
