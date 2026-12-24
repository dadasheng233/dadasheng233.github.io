(() => {
  'use strict';

  const root = document.getElementById('agent-app');
  if (!root) return;
  const form = document.getElementById('agent-form');
  const input = document.getElementById('agent-input');
  const messages = document.getElementById('ai-messages');
  const status = document.getElementById('ai-status');
  const send = document.getElementById('agent-send');
  const imageInput = document.getElementById('agent-image');
  const attachment = document.getElementById('ai-attachment');
  const imagePreview = document.getElementById('ai-image-preview');
  const imageRemove = document.getElementById('ai-image-remove');
  const newChat = document.getElementById('ai-new');

  let imageData = '';
  let busy = false;
  let history = [];

  function historyPayload(currentImage) {
    const recent = history.slice(-8);
    let lastImageIndex = -1;
    if (!currentImage) {
      for (let i = recent.length - 1; i >= 0; i--) {
        if (recent[i].role === 'user' && recent[i].image) {
          lastImageIndex = i;
          break;
        }
      }
    }
    return recent.map((item, index) => {
      const entry = { role: item.role, content: item.content || '' };
      if (index === lastImageIndex) entry.image = item.image;
      return entry;
    });
  }

  function scrollBottom() {
    messages.scrollTop = messages.scrollHeight;
  }

  function clearEmpty() {
    const empty = messages.querySelector('.ai-empty');
    if (empty) empty.remove();
  }

  function showAttachment() {
    if (!attachment) return;
    attachment.hidden = !imageData;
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

  function renderRich(text) {
    const source = String(text || '');
    if (!window.marked) return source;
    let html = window.marked.parse(source, { breaks: true, gfm: true });
    if (window.DOMPurify) {
      html = window.DOMPurify.sanitize(html);
    }
    return html.replace(/<a /g, '<a target="_blank" rel="noopener noreferrer" ');
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        area.remove();
      }
    });
  }

  function enhanceRich(element) {
    if (!element) return;
    element.querySelectorAll('pre').forEach((pre) => {
      if (pre.querySelector('.ai-copy-code')) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ai-copy-code';
      button.textContent = '复制';
      button.addEventListener('click', async () => {
        const code = pre.querySelector('code');
        try {
          await copyText((code || pre).innerText);
          button.textContent = '已复制';
          window.setTimeout(() => { button.textContent = '复制'; }, 1200);
        } catch (error) {
          button.textContent = '复制失败';
        }
      });
      pre.appendChild(button);
    });
  }

  function typesetMath(element) {
    const mathJax = window.MathJax;
    if (!mathJax || !mathJax.typesetPromise || !element) return;
    const run = () => mathJax.typesetPromise([element]).catch(() => {});
    if (mathJax.startup && mathJax.startup.promise) {
      mathJax.startup.promise.then(run).catch(() => {});
    } else {
      run();
    }
  }

  function addMessage(role, text, image, loading) {
    clearEmpty();
    const item = document.createElement('div');
    item.className = 'ai-message is-' + role;
    const avatar = document.createElement('div');
    avatar.className = 'ai-avatar';
    avatar.textContent = role === 'user' ? '我' : 'AI';
    const content = document.createElement('div');
    content.className = 'ai-content';
    if (image) {
      const img = document.createElement('img');
      img.className = 'ai-message-image';
      img.src = image;
      img.alt = '上传的图片';
      content.appendChild(img);
    }
    const bubble = document.createElement('div');
    bubble.className = 'ai-bubble' + (loading ? ' ai-loading' : '');
    if (role === 'assistant' && !loading) {
      bubble.classList.add('is-rich');
      bubble.innerHTML = renderRich(text);
      enhanceRich(bubble);
      typesetMath(bubble);
    } else {
      bubble.textContent = text || '';
    }
    content.appendChild(bubble);
    item.append(avatar, content);
    messages.appendChild(item);
    scrollBottom();
    return bubble;
  }

  function clearChat() {
    messages.innerHTML = '<div class="ai-empty"><div><h1>有什么题目要解答？</h1><p>直接输入题目，或上传一张题目图片。</p></div></div>';
    imageData = '';
    history = [];
    if (imageInput) imageInput.value = '';
    showAttachment();
  }

  async function sendMessage() {
    const question = String(input ? input.value : '').trim();
    if (busy || (!question && !imageData)) return;
    const outgoingImage = imageData;
    const displayText = question || '请解答这张图片中的题目';
    const priorHistory = historyPayload(outgoingImage);
    addMessage('user', displayText, outgoingImage);
    if (input) input.value = '';
    if (imageInput) imageInput.value = '';
    imageData = '';
    showAttachment();
    busy = true;
    if (send) send.disabled = true;
    const loading = addMessage('assistant', outgoingImage ? '正在识别图片…' : '正在思考…', null, true);
    try {
      const response = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: question,
          image: outgoingImage,
          direct: true,
          history: priorHistory
        })
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      history.push({ role: 'user', content: displayText, image: outgoingImage });
      history.push({ role: 'assistant', content: data.answer || '' });
      if (history.length > 12) history = history.slice(-12);
      loading.classList.add('is-rich');
      loading.innerHTML = renderRich(data.answer || '暂时没有答案。');
      enhanceRich(loading);
      typesetMath(loading);
      loading.classList.remove('ai-loading');
    } catch (error) {
      loading.textContent = '请求失败：' + error.message;
      loading.classList.remove('ai-loading');
    } finally {
      busy = false;
      if (send) send.disabled = false;
      if (input) input.focus();
      scrollBottom();
    }
  }

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage();
  });

  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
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
  newChat?.addEventListener('click', clearChat);

  fetch('/api/agent/status')
    .then((response) => response.json())
    .then((data) => {
      if (!status) return;
      status.textContent = data.llmConfigured
        ? (data.visionModel || '模型已连接')
        : '模型未配置';
    })
    .catch(() => {
      if (status) status.textContent = '连接失败';
    });
})();
