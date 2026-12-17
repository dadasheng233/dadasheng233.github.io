(() => {
  'use strict';

  const root = document.getElementById('agent-app');
  if (!root) return;
  const form = document.getElementById('agent-form');
  const input = document.getElementById('agent-input');
  const messages = document.getElementById('agent-messages');
  const status = document.getElementById('agent-status');
  const send = document.getElementById('agent-send');

  function scrollBottom() {
    messages.scrollTop = messages.scrollHeight;
  }

  function addMessage(role, text, citations) {
    const item = document.createElement('div');
    item.className = 'agent-message is-' + role;
    const roleLabel = document.createElement('span');
    roleLabel.className = 'agent-role';
    roleLabel.textContent = role === 'user' ? '你' : '晚风小筑助手';
    const bubble = document.createElement('div');
    bubble.className = 'agent-bubble';
    bubble.textContent = text || '';
    item.append(roleLabel, bubble);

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

  async function ask(text) {
    const question = String(text || '').trim();
    if (!question) return;
    addMessage('user', question);
    if (input) input.value = '';
    if (send) send.disabled = true;
    if (status) status.textContent = '检索中…';
    const loading = addMessage('assistant', '正在检索博客知识库…');
    try {
      const response = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: question })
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
    ask(input ? input.value : '');
  });

  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      ask(input.value);
    }
  });

  root.querySelectorAll('[data-agent-suggest]').forEach((button) => {
    button.addEventListener('click', () => ask(button.dataset.agentSuggest));
  });

  fetch('/api/agent/status')
    .then((response) => response.json())
    .then((data) => {
      if (!status) return;
      status.textContent = data.llmConfigured
        ? '已接入 LLM · ' + data.chunks + ' 个知识块'
        : '本地检索模式 · ' + data.chunks + ' 个知识块';
    })
    .catch(() => {
      if (status) status.textContent = '服务不可用';
    });
})();
