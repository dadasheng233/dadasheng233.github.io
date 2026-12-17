/* 晚风小筑 · CET-4 单词本
   数据来自 /words.json；学习进度只存在当前浏览器。 */
(() => {
  'use strict';

  const app = document.getElementById('words-app');
  if (!app) return;

  const $ = (selector) => app.querySelector(selector);
  const $$ = (selector) => Array.from(app.querySelectorAll(selector));
  const escapeHtml = (value = '') => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const PROGRESS_KEY = 'wanfeng:words:progress';
  const WRONG_KEY = 'wanfeng:words:wrong';
  const PAGE_SIZE = 15;

  let allWords = [];
  const storedProgress = readJson(PROGRESS_KEY, {});
  let progress = storedProgress && !Array.isArray(storedProgress) ? storedProgress : {};
  const storedWrong = readJson(WRONG_KEY, []);
  let wrongWords = Array.isArray(storedWrong) ? storedWrong : [];
  let index = 0;
  let flipped = false;
  let currentTab = 'cards';
  let listPage = 1;
  let listQuery = '';
  let listLetter = 'all';
  let listStatus = 'all';
  let quiz = null;
  let chainGame = null;
  let chainMode = 'solo';
  let onlineChain = { playerId: null, code: null, room: null, timer: null };
  let onlinePreviewTimer = null;
  const CHAIN_BEST_KEY = 'wanfeng:words:chain-best';

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      const value = raw ? JSON.parse(raw) : fallback;
      return value && typeof value === 'object' ? value : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function saveProgress() {
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch (error) { /* noop */ }
    syncPush();
  }

  function saveWrong() {
    try { localStorage.setItem(WRONG_KEY, JSON.stringify(wrongWords)); } catch (error) { /* noop */ }
    syncPush();
  }

  function syncPush() {
    if (!window.BlogSync) return;
    window.BlogSync.push('words', { progress, wrong: wrongWords, updatedAt: Date.now() });
  }

  async function syncPull() {
    if (!window.BlogSync || !window.BlogAuth || !window.BlogAuth.user) return;
    const remote = await window.BlogSync.pull('words');
    if (!remote || !remote.data) return;
    const remoteProgress = remote.data.progress && typeof remote.data.progress === 'object' ? remote.data.progress : {};
    const remoteWrong = Array.isArray(remote.data.wrong) ? remote.data.wrong : [];
    let changed = false;
    Object.keys(remoteProgress).forEach((key) => {
      if (!(key in progress)) {
        progress[key] = remoteProgress[key];
        changed = true;
      }
    });
    remoteWrong.forEach((word) => {
      if (!wrongWords.includes(word)) {
        wrongWords.push(word);
        changed = true;
      }
    });
    if (!changed) return;
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
      localStorage.setItem(WRONG_KEY, JSON.stringify(wrongWords));
    } catch (error) { /* noop */ }
    if (allWords.length) {
      updateStats();
      renderCard();
      renderList();
    }
    window.BlogAuth.toast('已从云端恢复单词进度');
    syncPush();
  }

  function statusOf(word) {
    return progress[word.word] || 'new';
  }

  function statusLabel(status) {
    return { new: '未学', unknown: '不认识', fuzzy: '模糊', known: '已掌握' }[status] || '未学';
  }

  function setStatus(word, status) {
    progress[word.word] = status;
    saveProgress();
    updateStats();
  }

  function updateStats() {
    const total = allWords.length;
    const known = allWords.filter((word) => statusOf(word) === 'known').length;
    const review = allWords.filter((word) => ['unknown', 'fuzzy'].includes(statusOf(word))).length;
    const rate = total ? Math.round((known / total) * 100) : 0;
    const set = (selector, value) => {
      const element = $(selector);
      if (element) element.textContent = value;
    };
    set('#word-stat-total', total);
    set('#word-stat-known', known);
    set('#word-stat-review', review);
    set('#word-stat-rate', rate + '%');
    const bar = $('#word-progress');
    if (bar) bar.style.width = rate + '%';
  }

  function renderCard() {
    if (!allWords.length) {
      const front = $('#word-front');
      if (front) front.textContent = '暂无单词';
      return;
    }
    const word = allWords[index];
    const day = (word.tags || []).find((tag) => /^DAY/i.test(tag)) || 'DAY 1';
    flipped = false;
    const card = $('#word-card');
    if (card) card.classList.remove('is-flipped');

    const set = (selector, value) => {
      const element = $(selector);
      if (element) element.textContent = value;
    };
    set('#word-position', `${day} · ${String(index + 1).padStart(2, '0')} / ${allWords.length}`);
    set('#word-front', word.word);
    set('#word-phonetic', [word.pos, word.phonetic].filter(Boolean).join(' · '));
    set('#word-meaning', word.meaning || '暂无释义');

    const example = $('#word-example');
    if (example) {
      example.textContent = word.example
        ? `${word.example}${word.translation ? '\n' + word.translation : ''}`
        : '暂无例句，先记住释义。';
    }
  }

  function flipCard() {
    const card = $('#word-card');
    if (!card || !allWords.length) return;
    flipped = !flipped;
    card.classList.toggle('is-flipped', flipped);
  }

  function go(offset) {
    if (!allWords.length) return;
    index = (index + offset + allWords.length) % allWords.length;
    renderCard();
  }

  function mark(status) {
    if (!allWords.length) return;
    setStatus(allWords[index], status);
    window.setTimeout(() => go(1), 180);
  }

  function speak() {
    if (!allWords.length || !('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return;
    const word = allWords[index];
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word.word);
    utterance.lang = 'en-US';
    utterance.rate = 0.88;
    window.speechSynthesis.speak(utterance);
  }

  function setTab(tab) {
    currentTab = tab;
    $$('[data-word-tab]').forEach((button) => {
      const active = button.dataset.wordTab === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    $$('[data-word-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.wordPanel !== tab;
    });
    if (tab === 'list') renderList();
    if (tab === 'quiz' && !quiz) renderQuizStart();
    if (tab === 'chain') {
      if (chainMode === 'online') {
        renderOnline();
        if (onlineChain.code) startChainPolling();
      } else {
        if (!chainGame) startChainGame();
        else renderChain();
        $('#chain-input')?.focus();
      }
    }
  }

  function filteredWords() {
    const query = listQuery.trim().toLowerCase();
    return allWords.filter((word) => {
      if (listLetter !== 'all' && word.word.charAt(0).toUpperCase() !== listLetter) return false;
      if (listStatus !== 'all' && statusOf(word) !== listStatus) return false;
      if (query && !(word.word.toLowerCase().includes(query) || word.meaning.toLowerCase().includes(query))) return false;
      return true;
    });
  }

  function renderList() {
    const list = $('#word-list');
    const pager = $('#word-pager');
    if (!list || !pager) return;
    const filtered = filteredWords();
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    listPage = Math.min(listPage, pages);
    const start = (listPage - 1) * PAGE_SIZE;
    const visible = filtered.slice(start, start + PAGE_SIZE);

    const count = $('#word-list-count');
    if (count) count.textContent = `显示 ${visible.length} / ${filtered.length} 个词`;

    list.innerHTML = visible.length
      ? visible.map((word) => {
        const realIndex = allWords.indexOf(word);
        const status = statusOf(word);
        return `<button class="word-row" type="button" data-word-index="${realIndex}">
          <span class="word-row-word">${escapeHtml(word.word)}</span>
          <span class="word-row-meaning">${escapeHtml(word.meaning || '')}</span>
          <span class="word-status is-${status}">${statusLabel(status)}</span>
        </button>`;
      }).join('')
      : '<div class="word-empty">没有符合条件的单词。</div>';

    const pageButtons = [];
    if (pages > 1) {
      pageButtons.push(`<button type="button" data-word-page="${listPage - 1}" ${listPage === 1 ? 'disabled' : ''}>上一页</button>`);
      pageButtons.push(`<span class="word-page-info">${listPage} / ${pages}</span>`);
      pageButtons.push(`<button type="button" data-word-page="${listPage + 1}" ${listPage === pages ? 'disabled' : ''}>下一页</button>`);
    }
    pager.innerHTML = pageButtons.join('');
  }

  function quizStart() {
    const pool = [...allWords].sort(() => Math.random() - 0.5);
    const picked = pool.slice(0, Math.min(10, pool.length));
    const questions = picked.map((word) => {
      const distractors = pool
        .filter((item) => item.word !== word.word && item.meaning && item.meaning !== word.meaning)
        .sort(() => Math.random() - 0.5)
        .slice(0, 3)
        .map((item) => item.meaning);
      return {
        word,
        options: [...distractors, word.meaning].sort(() => Math.random() - 0.5),
        answer: word.meaning
      };
    });
    quiz = { questions, index: 0, score: 0, wrong: [], answered: false };
    renderQuiz();
  }

  function chainBest() {
    try {
      const value = Number(localStorage.getItem(CHAIN_BEST_KEY));
      return Number.isFinite(value) ? value : 0;
    } catch (error) {
      return 0;
    }
  }

  function saveChainBest(value) {
    try { localStorage.setItem(CHAIN_BEST_KEY, String(value)); } catch (error) { /* noop */ }
  }

  function chainWordKey(value) {
    return String(value || '').trim().toLowerCase();
  }

  function startChainGame() {
    const pool = allWords.filter((word) => /^[a-z]+$/.test(chainWordKey(word.word)));
    if (!pool.length) return;
    const current = pool[Math.floor(Math.random() * pool.length)];
    const key = chainWordKey(current.word);
    chainGame = {
      chain: [{ word: key, meaning: current.meaning || '' }],
      current: { word: key, meaning: current.meaning || '' },
      suffix: key.slice(-1),
      score: 0,
      best: chainBest()
    };
    renderChain('');
    const input = $('#chain-input');
    if (input) {
      input.value = '';
      input.focus();
    }
  }

  function renderChain(message = '') {
    const intro = $('#chain-intro');
    const game = $('#chain-game');
    if (!intro || !game) return;
    if (!chainGame) {
      intro.hidden = false;
      game.hidden = true;
      return;
    }
    intro.hidden = true;
    game.hidden = false;
    $('#chain-score').textContent = String(chainGame.score);
    $('#chain-best').textContent = String(chainGame.best);
    $('#chain-word').textContent = chainGame.current.word || '';
    $('#chain-meaning').textContent = chainGame.current.meaning || '';
    $('#chain-suffix').textContent = chainGame.suffix || '—';
    const input = $('#chain-input');
    if (input) input.placeholder = `输入以 ${chainGame.suffix} 开头的单词`;
    const feedback = $('#chain-feedback');
    if (feedback) {
      feedback.textContent = message;
      feedback.classList.toggle('is-error', /要|只能/.test(message));
    }
    const trail = $('#chain-trail');
    if (trail) {
      trail.innerHTML = chainGame.chain.slice(-10)
        .map((word) => `<span>${escapeHtml(word.word)}</span>`)
        .join('<i>→</i>');
    }
  }

  function submitChain(event) {
    event.preventDefault();
    if (!chainGame) return;
    const input = $('#chain-input');
    const feedback = $('#chain-feedback');
    const key = chainWordKey(input?.value);
    if (!key) return;
    if (!/^[a-z]+$/.test(key)) {
      if (feedback) feedback.textContent = '只能输入英文字母。';
      return;
    }
    if (!key.startsWith(chainGame.suffix)) {
      if (feedback) feedback.textContent = `要以 ${chainGame.suffix} 开头。`;
      return;
    }
    const found = allWords.find((word) => chainWordKey(word.word) === key);
    if (!found) {
      if (feedback) feedback.textContent = '词库里没有这个词，先查一下意思';
      return;
    }
    chainGame.chain.push({ word: key, meaning: found.meaning || '' });
    chainGame.current = { word: key, meaning: found.meaning || '' };
    chainGame.score += 1;
    chainGame.suffix = key.slice(-1);
    if (chainGame.score > chainGame.best) {
      chainGame.best = chainGame.score;
      saveChainBest(chainGame.best);
    }
    renderChain('接上了！');
    if (input) {
      input.value = '';
      input.focus();
    }
  }

  /* ---------------- 联机接龙 ---------------- */

  function chainApi(path, options = {}) {
    const headers = options.body ? { 'Content-Type': 'application/json' } : {};
    return fetch('/api/chain' + path, { ...options, headers }).then(async (response) => {
      const text = await response.text();
      let data = null;
      if (text) {
        try { data = JSON.parse(text); } catch (error) { data = null; }
      }
      if (!response.ok) throw new Error((data && data.error) || '请求失败');
      return data;
    });
  }

  function setOnlineStatus(message, error = false) {
    const node = $('#online-status');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('is-error', error);
  }

  function setOnlineFeedback(message) {
    const node = $('#online-feedback');
    if (!node) return;
    node.textContent = message || '';
    node.classList.toggle('is-error', /要|只能|还没|不/.test(message || ''));
  }

  function clearOnlinePreview() {
    const node = $('#online-preview');
    if (node) {
      node.textContent = '';
      node.classList.remove('is-missing');
    }
  }

  async function previewOnlineWord(word) {
    const node = $('#online-preview');
    if (!node) return;
    const key = chainWordKey(word);
    if (!key) {
      clearOnlinePreview();
      return;
    }
    try {
      const result = await chainApi(`/lookup?word=${encodeURIComponent(key)}`);
      node.textContent = result.exists
        ? `${result.word}：${result.meaning}`
        : '词库里没有这个词';
      node.classList.toggle('is-missing', !result.exists);
    } catch (error) {
      node.textContent = '';
    }
  }

  function onlineName() {
    const input = $('#chain-name');
    let name = input ? input.value.trim() : '';
    if (!name) {
      try { name = localStorage.getItem('wanfeng:chain-name') || ''; } catch (error) { name = ''; }
    }
    name = (name || '玩家').slice(0, 16);
    if (input) input.value = name;
    try { localStorage.setItem('wanfeng:chain-name', name); } catch (error) { /* noop */ }
    return name;
  }

  function renderOnline() {
    const lobby = $('#online-lobby');
    const roomBox = $('#online-room');
    if (!lobby || !roomBox) return;
    if (!onlineChain.code) {
      lobby.hidden = false;
      roomBox.hidden = true;
      return;
    }
    lobby.hidden = true;
    roomBox.hidden = false;
    const room = onlineChain.room;
    if (!room) return;

    $('#online-code').textContent = room.code;
    const me = (room.players || []).find((player) => player.id === onlineChain.playerId);
    $('#online-me').textContent = me ? me.name : '—';
    $('#online-players').innerHTML = (room.players || []).map((player) => `
      <span class="online-player${player.id === room.turnPlayerId ? ' is-turn' : ''}">
        <b>${escapeHtml(player.name)}</b><i>${player.score}</i>
      </span>`).join('');

    const trail = $('#online-trail');
    if (trail) {
      trail.innerHTML = (room.chain || []).slice(-10)
        .map((move) => `<span title="${escapeHtml(move.player)}">${escapeHtml(move.word)}</span>`)
        .join('<i>→</i>');
    }
    const last = room.chain && room.chain.length ? room.chain[room.chain.length - 1].word : '';
    $('#online-word').textContent = last || '—';
    $('#online-meaning').textContent = room.chain && room.chain.length
      ? (room.chain[room.chain.length - 1].meaning || '')
      : '';
    $('#online-letter').textContent = room.lastLetter || '—';
    const myTurn = room.turnPlayerId === onlineChain.playerId;
    $('#online-turn').textContent = myTurn ? '轮到你了' : `等待 ${room.turnName || '其他玩家'}`;
    const input = $('#online-input');
    const submit = $('#online-submit');
    if (input) {
      input.disabled = !myTurn;
      input.placeholder = `输入以 ${room.lastLetter} 开头的单词`;
    }
    if (submit) submit.disabled = !myTurn;
    const restart = $('#online-restart');
    if (restart) restart.hidden = room.hostId !== onlineChain.playerId;
  }

  function startChainPolling() {
    if (onlineChain.timer) return;
    onlineChain.timer = window.setInterval(pollOnlineRoom, 1200);
    pollOnlineRoom();
  }

  function stopChainPolling() {
    if (onlineChain.timer) {
      window.clearInterval(onlineChain.timer);
      onlineChain.timer = null;
    }
  }

  async function pollOnlineRoom() {
    if (!onlineChain.code) return;
    try {
      const room = await chainApi(`/rooms/${encodeURIComponent(onlineChain.code)}`);
      onlineChain.room = room;
      renderOnline();
    } catch (error) {
      stopChainPolling();
      onlineChain.code = null;
      onlineChain.room = null;
      setOnlineStatus(error.message, true);
      renderOnline();
    }
  }

  async function createChainRoom() {
    const name = onlineName();
    setOnlineStatus('创建中…');
    try {
      const result = await chainApi('/rooms', { method: 'POST', body: JSON.stringify({ name }) });
      onlineChain.playerId = result.playerId;
      onlineChain.code = result.room.code;
      onlineChain.room = result.room;
      setOnlineStatus('');
      renderOnline();
      startChainPolling();
    } catch (error) {
      setOnlineStatus(error.message, true);
    }
  }

  async function joinChainRoom() {
    const name = onlineName();
    const code = String($('#chain-code')?.value || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      setOnlineStatus('邀请码是 6 位字母或数字', true);
      return;
    }
    setOnlineStatus('加入中…');
    try {
      const result = await chainApi(`/rooms/${encodeURIComponent(code)}/join`, {
        method: 'POST',
        body: JSON.stringify({ name })
      });
      onlineChain.playerId = result.playerId;
      onlineChain.code = result.room.code;
      onlineChain.room = result.room;
      setOnlineStatus('');
      renderOnline();
      startChainPolling();
    } catch (error) {
      setOnlineStatus(error.message, true);
    }
  }

  function leaveChainRoom() {
    stopChainPolling();
    onlineChain.playerId = null;
    onlineChain.code = null;
    onlineChain.room = null;
    setOnlineStatus('');
    renderOnline();
  }

  async function submitOnlineMove(event) {
    event.preventDefault();
    if (!onlineChain.code || !onlineChain.playerId) return;
    const input = $('#online-input');
    const word = String(input?.value || '').trim().toLowerCase();
    if (!word) return;
    try {
      const room = await chainApi(`/rooms/${encodeURIComponent(onlineChain.code)}/move`, {
        method: 'POST',
        body: JSON.stringify({ playerId: onlineChain.playerId, word })
      });
      onlineChain.room = room;
      if (input) input.value = '';
      clearOnlinePreview();
      setOnlineFeedback('接上了！');
      renderOnline();
    } catch (error) {
      setOnlineFeedback(error.message);
    }
  }

  async function restartOnlineRoom() {
    if (!onlineChain.code) return;
    try {
      const room = await chainApi(`/rooms/${encodeURIComponent(onlineChain.code)}/restart`, {
        method: 'POST',
        body: JSON.stringify({ playerId: onlineChain.playerId })
      });
      onlineChain.room = room;
      setOnlineFeedback('新一局开始');
      renderOnline();
    } catch (error) {
      setOnlineFeedback(error.message);
    }
  }

  function setChainMode(mode) {
    chainMode = mode;
    $$('[data-chain-mode]').forEach((button) => {
      const active = button.dataset.chainMode === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    const solo = $('#chain-solo');
    const online = $('#chain-online');
    if (solo) solo.hidden = mode !== 'solo';
    if (online) online.hidden = mode !== 'online';
    if (mode === 'online') {
      renderOnline();
      if (onlineChain.code) startChainPolling();
    } else {
      stopChainPolling();
    }
  }

  function renderQuizStart() {    const box = $('#word-quiz');
    if (!box) return;
    box.innerHTML = `
      <div class="quiz-start">
        <p class="quiz-kicker">QUICK QUIZ</p>
        <h2>四选一 · 10 题</h2>
        <p>看英文，选中文。答错的词会进入错词本。</p>
        <button class="btn-read" type="button" id="quiz-start">开始测验 →</button>
      </div>`;
  }

  function renderQuiz() {
    const box = $('#word-quiz');
    if (!box || !quiz) return;
    if (quiz.index >= quiz.questions.length) {
      const uniqueWrong = [...new Set(quiz.wrong)];
      box.innerHTML = `
        <div class="quiz-result">
          <p class="quiz-kicker">DONE</p>
          <h2>${quiz.score} / ${quiz.questions.length}</h2>
          <p>${quiz.score === quiz.questions.length ? '全对，今天的单词状态不错。' : '答错的词已经记下来了，回去再翻一遍卡片。'}</p>
          ${uniqueWrong.length ? `<div class="quiz-wrong"><strong>错词</strong>${uniqueWrong.map((item) => `<span>${escapeHtml(item)}</span>`).join('')}</div>` : ''}
          <button class="btn-read" type="button" id="quiz-restart">再来一轮 →</button>
        </div>`;
      return;
    }

    const question = quiz.questions[quiz.index];
    box.innerHTML = `
      <div class="quiz-question">
        <div class="quiz-topline">
          <span>第 ${quiz.index + 1} / ${quiz.questions.length} 题</span>
          <span>得分 ${quiz.score}</span>
        </div>
        <div class="quiz-word">${escapeHtml(question.word.word)}</div>
        <div class="quiz-options">
          ${question.options.map((option, optionIndex) => `
            <button type="button" class="quiz-option" data-quiz-option="${escapeHtml(option)}">
              <span>${String.fromCharCode(65 + optionIndex)}</span>
              ${escapeHtml(option)}
            </button>`).join('')}
        </div>
        <div class="quiz-feedback" id="quiz-feedback"></div>
      </div>`;
  }

  function answerQuiz(button) {
    if (!quiz || quiz.answered) return;
    const question = quiz.questions[quiz.index];
    const choice = button.dataset.quizOption;
    const correct = choice === question.answer;
    quiz.answered = true;
    if (correct) quiz.score++;
    else {
      quiz.wrong.push(question.word.word);
      if (!wrongWords.includes(question.word.word)) wrongWords.push(question.word.word);
      saveWrong();
    }

    $$('.quiz-option', app).forEach((optionButton) => {
      const isCorrect = optionButton.dataset.quizOption === question.answer;
      optionButton.classList.toggle('is-correct', isCorrect);
      optionButton.classList.toggle('is-wrong', optionButton === button && !correct);
      optionButton.disabled = true;
    });
    const feedback = $('#quiz-feedback');
    if (feedback) {
      feedback.textContent = correct ? '答对了。' : `正确答案：${question.answer}`;
      feedback.className = 'quiz-feedback is-visible ' + (correct ? 'is-correct' : 'is-wrong');
    }

    window.setTimeout(() => {
      quiz.index++;
      quiz.answered = false;
      renderQuiz();
    }, correct ? 800 : 1400);
  }

  function bindEvents() {
    $('#word-card')?.addEventListener('click', flipCard);
    $('#word-audio')?.addEventListener('click', speak);
    $('#word-shuffle')?.addEventListener('click', () => {
      if (!allWords.length) return;
      let next = index;
      while (allWords.length > 1 && next === index) next = Math.floor(Math.random() * allWords.length);
      index = next;
      renderCard();
    });
    $('#word-prev')?.addEventListener('click', () => go(-1));
    $('#word-next')?.addEventListener('click', () => go(1));
    $('#word-exam')?.addEventListener('click', () => {
      if (!allWords.length) return;
      const word = allWords[index] && allWords[index].word;
      if (word && window.ExamSearch) window.ExamSearch.open(word);
    });
    $$('[data-word-mark]').forEach((button) => button.addEventListener('click', () => mark(button.dataset.wordMark)));

    $$('[data-word-tab]').forEach((button) => button.addEventListener('click', () => setTab(button.dataset.wordTab)));

    $('#word-search')?.addEventListener('input', (event) => {
      listQuery = event.target.value;
      listPage = 1;
      renderList();
    });
    $('#word-letter')?.addEventListener('change', (event) => {
      listLetter = event.target.value;
      listPage = 1;
      renderList();
    });
    $('#word-status')?.addEventListener('change', (event) => {
      listStatus = event.target.value;
      listPage = 1;
      renderList();
    });

    $('#word-list')?.addEventListener('click', (event) => {
      const row = event.target.closest('[data-word-index]');
      if (!row) return;
      index = Number(row.dataset.wordIndex);
      setTab('cards');
      renderCard();
      $('#word-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('#word-pager')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-word-page]');
      if (!button || button.disabled) return;
      listPage = Number(button.dataset.wordPage);
      renderList();
    });

    $('#word-quiz')?.addEventListener('click', (event) => {
      if (event.target.closest('#quiz-start') || event.target.closest('#quiz-restart')) {
        quizStart();
        return;
      }
      const option = event.target.closest('[data-quiz-option]');
      if (option) answerQuiz(option);
    });

    $('#chain-start')?.addEventListener('click', startChainGame);
    $('#chain-restart')?.addEventListener('click', startChainGame);
    $('#chain-form')?.addEventListener('submit', submitChain);

    $$('[data-chain-mode]').forEach((button) => {
      button.addEventListener('click', () => setChainMode(button.dataset.chainMode));
    });
    $('#chain-create')?.addEventListener('click', createChainRoom);
    $('#chain-join')?.addEventListener('click', joinChainRoom);
    $('#online-leave')?.addEventListener('click', leaveChainRoom);
    $('#online-form')?.addEventListener('submit', submitOnlineMove);
    $('#online-restart')?.addEventListener('click', restartOnlineRoom);
    $('#online-input')?.addEventListener('input', (event) => {
      window.clearTimeout(onlinePreviewTimer);
      const value = event.target.value;
      onlinePreviewTimer = window.setTimeout(() => previewOnlineWord(value), 260);
    });

    document.addEventListener('keydown', (event) => {
      if (currentTab !== 'cards' || !allWords.length) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
      if (tag === 'BUTTON' && document.activeElement !== $('#word-card')) return;
      if (event.code === 'Space' && document.activeElement === $('#word-card')) return;
      if (document.body.classList.contains('edit-map-active')) return;
      if (event.code === 'Space') {
        event.preventDefault();
        flipCard();
      } else if (event.key === '1') mark('unknown');
      else if (event.key === '2') mark('fuzzy');
      else if (event.key === '3') mark('known');
      else if (event.key === 'ArrowLeft') go(-1);
      else if (event.key === 'ArrowRight') go(1);
    });
  }

  fetch('/words.json', { cache: 'no-cache' })
    .then((response) => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    })
    .then((data) => {
      allWords = Array.isArray(data) ? data : [];
      if (!allWords.length) {
        const front = $('#word-front');
        if (front) front.textContent = '暂无单词';
        return;
      }
      bindEvents();
      updateStats();
      renderCard();
      renderList();
      renderQuizStart();
      setChainMode('solo');
      renderChain();

      const params = new URLSearchParams(location.search);
      const tab = params.get('tab');
      if (['cards', 'list', 'quiz', 'chain', 'exam'].includes(tab)) setTab(tab);
      if (tab === 'exam' && params.get('q') && window.ExamSearch) {
        window.ExamSearch.open(params.get('q'));
      }
      if (params.get('flip') === '1') flipCard();
      if (tab === 'quiz' && params.get('start') === '1') quizStart();

      if (window.BlogAuth) {
        window.BlogAuth.onChange((user) => {
          if (user) syncPull();
        });
      }
    })
    .catch((error) => {
      const front = $('#word-front');
      if (front) front.textContent = '单词加载失败';
      const list = $('#word-list');
      if (list) list.innerHTML = '<div class="word-empty">/words.json 没有加载出来，请确认本地服务器还在运行。</div>';
      console.warn('[words] load failed', error);
    });
})();
