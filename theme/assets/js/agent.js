(() => {
  'use strict';

  const root = document.getElementById('agent-app');
  if (!root) return;
  const form = document.getElementById('agent-form');
  const input = document.getElementById('agent-input');
  const messages = document.getElementById('agent-messages');
  const status = document.getElementById('agent-status');
  const send = document.getElementById('agent-send');
  const imageInput = document.getElementById('agent-image');
  const imageWrap = document.getElementById('agent-attachment');
  const imagePreview = document.getElementById('agent-image-preview');
  const imageRemove = document.getElementById('agent-image-remove');
  let imageData = '';

  function showAttachment() {
    if (!imageWrap) return;
    imageWrap.hidden = !imageData;
    if (imagePreview && imageData) imagePreview.src = imageData;
    if (imagePreview && !imageData) imagePreview.removeAttribute('src');
  }

  function chooseImage(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
      window.alert('只支持 PNG、JPEG、WebP、GIF 图片');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      window.alert('图片不能超过 5MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      imageData = String(reader.result || '');
      showAttachment();
    };
    reader.readAsDataURL(file);
  }

  function scrollBottom() {
    messages.scrollTop = messages.scrollHeight;
  }

  function addMessage(role, text, citations, image) {
    const item = document.createElement('div');
    item.className = 'agent-message is-' + role;
    const roleLabel = document.createElement('span');
    roleLabel.className = 'agent-role';
    roleLabel.textContent = role === 'user' ? '你' : '晚风小筑助手';
    const bubble = document.createElement('div');
    bubble.className = 'agent-bubble';
    bubble.textContent = text || '';
    item.append(roleLabel, bubble);
    if (image) {
      const preview = document.createElement('img');
      preview.className = 'agent-message-image';
      preview.src = image;
      preview.alt = '上传的题目图片';
      item.appendChild(preview);
    }

    if (Array.isArray(citations) && citations.length) {
      const list = document.createElement('div');
      list.className = 'agent-citations';
      citations.forEach((citation, index) => {
        const link = document.createElement('a');
        link.className = 'agent-citation';
        link.href = citation.url || '#';
        link.target = '_self';
        link.textContent = (index + 1) + '. ' + (citation.title || '来源');
        link.title = citation.snippet || '';
        list.appendChild(link);
      });
      item.appendChild(list);
    }
    messages.appendChild(item);
    scrollBottom();
    return bubble;
  }

  async function ask(text, image) {
    const question = String(text || '').trim();
    if (!question && !image) return;
    addMessage('user', question || '请识别这张图片中的题目', [], image);
    if (input) input.value = '';
    if (imageInput) imageInput.value = '';
    imageData = '';
    showAttachment();
    if (send) send.disabled = true;
    if (status) status.textContent = image ? '识别图片中…' : '思考中…';
    const loading = addMessage('assistant', image ? '正在识别图片并检索知识库…' : '正在检索博客知识库…');
    try {
      const response = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: question, image: image || '' })
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      loading.textContent = data.answer || '暂时没有答案。';
      const item = loading.closest('.agent-message');
      if (item && Array.isArray(data.citations) && data.citations.length) {
        const list = document.createElement('div');
        list.className = 'agent-citations';
        data.citations.forEach((citation, index) => {
          const link = document.createElement('a');
          link.className = 'agent-citation';
          link.href = citation.url || '#';
          link.target = '_self';
          link.textContent = (index + 1) + '. ' + (citation.title || '来源');
          link.title = citation.snippet || '';
          list.appendChild(link);
        });
        item.appendChild(list);
      }
      if (status) status.textContent = data.mode === 'llm' ? '大模型回答' : '本地检索摘录';
      scrollBottom();
    } catch (error) {
      loading.textContent = '请求失败：' + error.message;
      loading.classList.add('agent-error');
      if (status) status.textContent = '连接失败';
    } finally {
      if (send) send.disabled = false;
      if (input) input.focus();
    }
  }

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    ask(input ? input.value : '', imageData);
  });

  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask(input.value, imageData);
    }
  });

  imageInput?.addEventListener('change', () => {
    chooseImage(imageInput.files && imageInput.files[0]);
  });
  imageRemove?.addEventListener('click', () => {
    imageData = '';
    if (imageInput) imageInput.value = '';
    showAttachment();
  });
  document.addEventListener('paste', (event) => {
    const items = (event.clipboardData && event.clipboardData.items) || [];
    const item = Array.from(items).find((entry) =>
      entry.kind === 'file' && entry.type && entry.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (!file) return;
    event.preventDefault();
    chooseImage(file);
  });

  root.querySelectorAll('[data-agent-suggest]').forEach((button) => {
    button.addEventListener('click', () => ask(button.dataset.agentSuggest, ''));
  });

  fetch('/api/agent/status')
    .then((response) => response.json())
    .then((data) => {
      if (!status) return;
      status.textContent = data.llmConfigured
        ? '已接入 LLM · ' + data.chunks + ' 个知识块 · 支持图片'
        : '本地检索模式 · ' + data.chunks + ' 个知识块 · 图片需配置 LLM';
    })
    .catch(() => {
      if (status) status.textContent = '服务不可用';
    });
})();
