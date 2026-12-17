(() => {
  'use strict';

  const page = document.querySelector('.demo-page');
  if (!page) return;

  const text = document.getElementById('demo-text');
  const send = document.getElementById('demo-send');
  const status = document.getElementById('demo-status');
  const list = document.getElementById('demo-list');
  const API = '/api/demo/messages';

  const formatTime = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN');
  };

  async function load() {
    try {
      const response = await fetch(API, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const items = await response.json();
      list.innerHTML = '';
      if (!Array.isArray(items) || !items.length) {
        list.innerHTML = '<li class="demo-empty">还没有记录。</li>';
        return;
      }
      items.forEach((item) => {
        const li = document.createElement('li');
        const content = document.createElement('div');
        content.textContent = item.text;
        const time = document.createElement('span');
        time.className = 'demo-time';
        time.textContent = formatTime(item.createdAt);
        li.appendChild(content);
        li.appendChild(time);
        list.appendChild(li);
      });
    } catch (error) {
      list.innerHTML = '<li class="demo-empty">读取失败，后端可能没启动。</li>';
    }
  }

  send?.addEventListener('click', async () => {
    const value = String(text?.value || '').trim();
    if (!value) {
      if (status) status.textContent = '这是滚木吗';
      text?.focus();
      return;
    }

    send.disabled = true;
    if (status) status.textContent = '提交中…';
    try {
      const response = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: value })
      });
      if (!response.ok) {
        let message = '提交失败';
        try {
          const data = await response.json();
          if (data && data.error) message = data.error;
        } catch (ignored) { /* ignore */ }
        throw new Error(message);
      }
      if (text) text.value = '';
      if (status) status.textContent = '提交成功';
      await load();
    } catch (error) {
      if (status) status.textContent = error.message;
    } finally {
      send.disabled = false;
    }
  });

  load();
})();
