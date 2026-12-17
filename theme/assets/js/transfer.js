/* 临时网盘：上传 / 下载 / 平铺列表 */
(() => {
  'use strict';

  const app = document.getElementById('transfer-app');
  if (!app) return;

  const upload = document.getElementById('drive-upload');
  const imageUpload = document.getElementById('drive-image-upload');
  const download = document.getElementById('drive-download');
  const input = document.getElementById('drive-file');
  const imageInput = document.getElementById('drive-image-file');
  const list = document.getElementById('drive-list');
  const status = document.getElementById('drive-status');
  const textArea = document.getElementById('drive-text');
  const textSave = document.getElementById('drive-text-save');
  const textStatus = document.getElementById('drive-text-status');
  const codeButton = document.getElementById('drive-code');
  const codeStatus = document.getElementById('drive-code-status');
  const gate = document.getElementById('drive-gate');
  const gateForm = document.getElementById('drive-gate-form');
  const gateInput = document.getElementById('drive-password');
  const gateStatus = document.getElementById('drive-gate-status');

  let items = [];
  let selectedId = null;
  let unlocked = false;
  let gateResolve = null;

  const esc = (value = '') => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const setStatus = (text) => { if (status) status.textContent = text || ''; };

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function closeGate(result) {
    if (gate) gate.hidden = true;
    if (gateStatus) gateStatus.textContent = '';
    if (gateInput) gateInput.value = '';
    const resolve = gateResolve;
    gateResolve = null;
    if (resolve) resolve(result);
  }

  function ensureUnlocked() {
    if (unlocked) return Promise.resolve(true);
    if (gate) gate.hidden = false;
    if (gateStatus) gateStatus.textContent = '';
    window.setTimeout(() => gateInput?.focus(), 50);
    return new Promise((resolve) => {
      gateResolve = resolve;
    });
  }

  async function unlockWithPassword(event) {
    event.preventDefault();
    const password = String(gateInput?.value || '');
    if (!password) {
      if (gateStatus) gateStatus.textContent = '先输入密码';
      return;
    }
    if (gateStatus) gateStatus.textContent = '验证中…';
    try {
      const response = await fetch('/api/transfer/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      if (!response.ok) {
        let message = '密码错误';
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch (ignored) { /* ignore */ }
        throw new Error(message);
      }
      unlocked = true;
      closeGate(true);
      await load();
    } catch (error) {
      if (gateStatus) gateStatus.textContent = error.message;
    }
  }

  function select(id) {
    selectedId = id;
    download.disabled = !id;
    const item = items.find((entry) => entry.id === id);
    setStatus(id ? `已选中：${item ? item.name : ''}` : '未选择文件');
    list.querySelectorAll('[data-file-id]').forEach((node) => {
      const active = node.dataset.fileId === id;
      node.classList.toggle('is-selected', active);
      node.setAttribute('aria-pressed', String(active));
    });
  }

  function render() {
    if (!items.length) {
      list.innerHTML = '<p class="drive-empty">还没有文件。</p>';
      select(null);
      return;
    }
    list.innerHTML = items.map((item) => {
      const image = /\.(png|jpe?g|gif|webp)$/i.test(item.name);
      return `
      <button type="button" class="drive-file${item.id === selectedId ? ' is-selected' : ''}" data-file-id="${esc(item.id)}" aria-pressed="${item.id === selectedId}">
        ${image && unlocked ? `<img class="drive-file-thumb" src="/api/transfer/preview/${esc(item.id)}" alt="" loading="lazy">` : ''}
        <span class="drive-file-delete" data-delete-id="${esc(item.id)}" role="button" tabindex="0">删除</span>
        <span class="drive-file-name">${esc(item.name)}</span>
        <span class="drive-file-meta">${formatSize(item.size)}</span>
      </button>`;
    }).join('');
    download.disabled = !selectedId;
    if (selectedId) {
      const item = items.find((entry) => entry.id === selectedId);
      setStatus(`已选中：${item ? item.name : ''}`);
    }
  }

  async function load() {
    try {
      const response = await fetch('/api/transfer/files', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      items = Array.isArray(data.items) ? data.items : [];
      if (selectedId && !items.some((item) => item.id === selectedId)) selectedId = null;
      render();
    } catch (error) {
      list.innerHTML = `<p class="drive-empty">读取失败：${esc(error.message)}</p>`;
    }
  }

  async function uploadFiles(files) {
    const queue = Array.from(files || []);
    if (!queue.length) return;
    if (!(await ensureUnlocked())) {
      if (input) input.value = '';
      if (imageInput) imageInput.value = '';
      return;
    }
    upload.disabled = true;
    for (let index = 0; index < queue.length; index++) {
      const file = queue[index];
      setStatus(`上传 ${index + 1}/${queue.length}：${file.name}`);
      try {
        const body = new FormData();
        body.append('file', file);
        const response = await fetch('/api/transfer/upload', { method: 'POST', body });
        if (!response.ok) {
          let message = '上传失败';
          try {
            const data = await response.json();
            if (data && data.error) message = data.error;
          } catch (ignored) { /* ignore */ }
          throw new Error(message);
        }
      } catch (error) {
        setStatus(`上传失败：${file.name}，${error.message}`);
        upload.disabled = false;
        return;
      }
    }
    input.value = '';
    upload.disabled = false;
    selectedId = null;
    setStatus(`已上传 ${queue.length} 个文件`);
    await load();
  }

  upload?.addEventListener('click', () => input.click());
  input?.addEventListener('change', () => uploadFiles(input.files));
  imageUpload?.addEventListener('click', () => imageInput.click());
  imageInput?.addEventListener('change', async () => {
    await uploadFiles(imageInput.files);
    imageInput.value = '';
  });

  document.addEventListener('paste', (event) => {
    if (!app.contains(event.target)) return;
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
    uploadFiles(files);
  });

  codeButton?.addEventListener('click', async () => {
    const password = window.prompt('输入下载密码');
    if (!password) return;
    codeButton.disabled = true;
    if (codeStatus) codeStatus.textContent = '正在打包…';
    try {
      const response = await fetch('/api/transfer/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });
      if (!response.ok) {
        let message = '下载失败';
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch (ignored) { /* ignore */ }
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'wanfeng-blog-code.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (codeStatus) codeStatus.textContent = '已开始下载';
    } catch (error) {
      if (codeStatus) codeStatus.textContent = error.message;
    } finally {
      codeButton.disabled = false;
    }
  });

  textSave?.addEventListener('click', async () => {
    const text = String(textArea?.value || '');
    if (!text.trim()) {
      if (textStatus) textStatus.textContent = '文本为空';
      return;
    }
    if (!(await ensureUnlocked())) return;
    textSave.disabled = true;
    if (textStatus) textStatus.textContent = '保存中…';
    try {
      const now = new Date();
      const pad = (value) => String(value).padStart(2, '0');
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const file = new File([text], `文本-${stamp}.txt`, { type: 'text/plain;charset=utf-8' });
      const body = new FormData();
      body.append('file', file);
      const response = await fetch('/api/transfer/upload', { method: 'POST', body });
      if (!response.ok) {
        let message = '保存失败';
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch (ignored) { /* ignore */ }
        throw new Error(message);
      }
      if (textArea) textArea.value = '';
      if (textStatus) textStatus.textContent = '已保存';
      await load();
    } catch (error) {
      if (textStatus) textStatus.textContent = error.message;
    } finally {
      textSave.disabled = false;
    }
  });

  async function deleteFile(id) {
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    if (!window.confirm(`删除「${item.name}」？`)) return;
    if (!(await ensureUnlocked())) return;
    try {
      const response = await fetch('/api/transfer/files/' + encodeURIComponent(id), { method: 'DELETE' });
      if (!response.ok) {
        let message = '删除失败';
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch (ignored) { /* ignore */ }
        throw new Error(message);
      }
      if (selectedId === id) select(null);
      setStatus('已删除：' + item.name);
      await load();
    } catch (error) {
      setStatus('删除失败：' + error.message);
    }
  }

  download?.addEventListener('click', async () => {
    const item = items.find((entry) => entry.id === selectedId);
    if (!item) return;
    if (!(await ensureUnlocked())) return;
    window.location.href = item.downloadUrl;
  });

  list?.addEventListener('click', (event) => {
    const del = event.target.closest('[data-delete-id]');
    if (del) {
      deleteFile(del.dataset.deleteId);
      return;
    }
    const tile = event.target.closest('[data-file-id]');
    if (!tile) return;
    if (selectedId === tile.dataset.fileId) {
      select(null);
      return;
    }
    select(tile.dataset.fileId);
  });

  list?.addEventListener('dblclick', async (event) => {
    if (event.target.closest('[data-delete-id]')) return;
    const tile = event.target.closest('[data-file-id]');
    if (!tile) return;
    const item = items.find((entry) => entry.id === tile.dataset.fileId);
    if (!item) return;
    if (!(await ensureUnlocked())) return;
    window.location.href = item.downloadUrl;
  });

  gateForm?.addEventListener('submit', unlockWithPassword);
  document.querySelector('[data-gate-close]')?.addEventListener('click', () => closeGate(false));

  load();
})();
