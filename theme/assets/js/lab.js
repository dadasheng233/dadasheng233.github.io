(() => {
  'use strict';

  const data = window.__LAB_DATA__;
  const root = document.getElementById('lab-app');
  if (!data || !root) return;

  const questions = data.questions || [];
  const storagePrefix = 'wanfeng:lab:' + data.id;
  const endKey = storagePrefix + ':end';
  const $ = (selector) => root.querySelector(selector);
  const totalScore = questions.reduce((sum, question) => sum + question.parts.reduce((n, part) => n + part.score, 0), 0);

  let index = 0;
  let saveTimer = null;
  let timerId = null;
  let endAt = 0;

  let drawCanvas = null;
  let drawOpen = false;
  let drawQuestionNo = null;
  let drawMode = 'select';
  let drawTemp = null;
  let drawStart = null;
  let drawBusy = false;
  let drawHistory = [];
  let drawHistoryIndex = -1;
  let drawLoading = false;

  const formatClock = (seconds) => {
    const safe = Math.max(0, seconds);
    const minutes = Math.floor(safe / 60);
    const rest = safe % 60;
    return String(minutes).padStart(2, '0') + ':' + String(rest).padStart(2, '0');
  };

  const answerKey = (number) => storagePrefix + ':q' + number;

  function readAnswer(number) {
    try {
      return localStorage.getItem(answerKey(number)) || '';
    } catch (error) {
      return '';
    }
  }

  function hasDraft(number) {
    return readAnswer(number).trim().length > 0;
  }

  function saveCurrent(quiet) {
    const question = questions[index];
    if (!question) return;
    const textarea = $('#lab-text');
    if (!textarea) return;
    try {
      localStorage.setItem(answerKey(question.no), textarea.value);
    } catch (error) {
      if (!quiet) setSaveStatus('本地存储不可用');
      return;
    }
    if (!quiet) {
      const now = new Date();
      setSaveStatus('已保存 ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'));
    }
    updateNav();
  }

  function setSaveStatus(text) {
    const status = $('#lab-save');
    if (status) status.textContent = text || '';
  }

  function startTimer() {
    let stored = 0;
    try {
      stored = Number(localStorage.getItem(endKey)) || 0;
    } catch (error) {
      stored = 0;
    }
    endAt = stored > Date.now() ? stored : Date.now() + Number(data.duration || 150) * 60 * 1000;
    try {
      localStorage.setItem(endKey, String(endAt));
    } catch (error) { /* ignore */ }

    const tick = () => {
      const left = Math.max(0, Math.round((endAt - Date.now()) / 1000));
      const node = document.getElementById('lab-timer');
      if (node) {
        node.textContent = left > 0 ? formatClock(left) : '时间到';
        node.classList.toggle('is-warning', left > 0 && left <= 15 * 60);
      }
      if (left <= 0 && timerId) {
        clearInterval(timerId);
        timerId = null;
      }
    };
    tick();
    timerId = window.setInterval(tick, 1000);
  }

  function renderNav() {
    const nav = $('#lab-nav');
    if (!nav) return;
    nav.innerHTML = '';
    questions.forEach((question, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lab-nav-item';
      if (i === index) button.classList.add('is-active');
      if (hasDraft(question.no)) button.classList.add('has-draft');
      button.innerHTML = `<span>试题 ${question.no}</span><span>${hasDraft(question.no) ? '有草稿' : '未作答'}</span>`;
      button.addEventListener('click', () => goTo(i));
      nav.appendChild(button);
    });
  }

  function updateNav() {
    const buttons = root.querySelectorAll('.lab-nav-item');
    buttons.forEach((button, i) => {
      const question = questions[i];
      if (!question) return;
      const draft = hasDraft(question.no);
      button.classList.toggle('has-draft', draft);
      const label = button.querySelector('span:last-child');
      if (label) label.textContent = draft ? '有草稿' : '未作答';
    });
  }

  const drawKey = (number) => storagePrefix + ':draw:q' + number;
  const drawJson = () => JSON.stringify(drawCanvas.toJSON(['__labId', '__labLabelFor']));

  function saveDrawJSON() {
    if (!drawCanvas || !drawQuestionNo || drawLoading) return;
    try {
      localStorage.setItem(drawKey(drawQuestionNo), drawJson());
    } catch (error) { /* ignore quota */ }
  }

  function recordDraw() {
    if (!drawCanvas || drawLoading) return;
    const json = drawJson();
    if (drawHistory[drawHistoryIndex] === json) {
      saveDrawJSON();
      return;
    }
    drawHistory = drawHistory.slice(0, drawHistoryIndex + 1);
    drawHistory.push(json);
    if (drawHistory.length > 40) drawHistory.shift();
    drawHistoryIndex = drawHistory.length - 1;
    saveDrawJSON();
  }

  function restoreDraw(delta) {
    if (!drawCanvas || drawLoading) return;
    const next = drawHistoryIndex + delta;
    if (next < 0 || next >= drawHistory.length) return;
    drawHistoryIndex = next;
    drawLoading = true;
    drawCanvas.loadFromJSON(drawHistory[next], () => {
      drawCanvas.backgroundColor = '#fff';
      drawCanvas.renderAll();
      drawLoading = false;
      saveDrawJSON();
    });
  }

  function loadDraw(number) {
    if (!drawCanvas) return;
    drawQuestionNo = number;
    let raw = '';
    try {
      raw = localStorage.getItem(drawKey(number)) || '';
    } catch (error) { raw = ''; }
    if (!raw) {
      drawLoading = true;
      drawCanvas.clear();
      drawCanvas.backgroundColor = '#fff';
      drawLoading = false;
      drawHistory = [];
      drawHistoryIndex = -1;
      return;
    }
    try {
      drawLoading = true;
      drawCanvas.loadFromJSON(JSON.parse(raw), () => {
        drawCanvas.backgroundColor = '#fff';
        drawCanvas.renderAll();
        drawLoading = false;
        drawHistory = [drawJson()];
        drawHistoryIndex = 0;
      });
    } catch (error) {
      drawLoading = false;
    }
  }

  function resizeDraw() {
    if (!drawCanvas) return;
    const stage = $('.lab-draw-stage');
    if (!stage) return;
    const width = Math.max(320, stage.clientWidth);
    const height = Math.max(280, stage.clientHeight);
    drawCanvas.setDimensions({ width, height });
    drawCanvas.calcOffset();
    drawCanvas.requestRenderAll();
  }

  function addDrawImage(dataUrl) {
    if (!window.fabric) {
      setSaveStatus('画布库未加载');
      return;
    }
    if (!drawCanvas) initDraw();
    if (!drawCanvas) return;
    fabric.Image.fromURL(dataUrl, (image) => {
      const maxWidth = drawCanvas.getWidth() * 0.72;
      const maxHeight = drawCanvas.getHeight() * 0.72;
      const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
      image.set({
        left: (drawCanvas.getWidth() - image.width * scale) / 2,
        top: (drawCanvas.getHeight() - image.height * scale) / 2,
        scaleX: scale,
        scaleY: scale,
        selectable: true,
        evented: true
      });
      drawCanvas.add(image);
      drawCanvas.setActiveObject(image);
      drawCanvas.requestRenderAll();
      recordDraw();
    });
  }

  function addRemoteDrawImage(url) {
    setSaveStatus('正在读取剪贴板图片…');
    fetch(url, { credentials: 'include' })
      .then((response) => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.blob();
      })
      .then((blob) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      }))
      .then((dataUrl) => {
        addDrawImage(dataUrl);
        setSaveStatus('图片已粘贴');
      })
      .catch(() => setSaveStatus('图片读取失败，请用截图后粘贴'));
  }

  function handlePasteImage(event) {
    const items = (event.clipboardData && event.clipboardData.items) || [];
    const imageItem = Array.from(items).find((item) =>
      item.kind === 'file' && item.type && item.type.startsWith('image/'));
    if (imageItem) {
      const file = imageItem.getAsFile();
      if (!file) return;
      event.preventDefault();
      if (!drawOpen) openDraw();
      const reader = new FileReader();
      reader.onload = () => addDrawImage(reader.result);
      reader.readAsDataURL(file);
      return;
    }

    // 某些浏览器右键“复制图像”只写入 HTML，不写入 image 文件。
    const html = event.clipboardData ? event.clipboardData.getData('text/html') : '';
    if (!html) return;
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const image = parsed.querySelector('img[src]');
    if (!image || !image.getAttribute('src')) return;
    event.preventDefault();
    if (!drawOpen) openDraw();
    addRemoteDrawImage(image.src);
  }

  function makeArrow(x1, y1, x2, y2) {
    const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    const shaft = new fabric.Line([x1, y1, x2, y2], {
      stroke: '#4f4952', strokeWidth: 2, selectable: false, evented: false
    });
    const head = new fabric.Triangle({
      left: x2, top: y2, originX: 'center', originY: 'center',
      angle: angle + 90, width: 10, height: 14, fill: '#4f4952',
      selectable: false, evented: false
    });
    return new fabric.Group([shaft, head], { selectable: true, evented: true });
  }

  function setDrawMode(mode) {
    drawMode = mode;
    root.querySelectorAll('[data-draw-tool]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.drawTool === mode);
    });
    if (!drawCanvas) return;
    drawCanvas.isDrawingMode = false;
    drawCanvas.selection = mode === 'select';
    drawCanvas.skipTargetFind = mode !== 'select';
    drawCanvas.forEachObject((object) => {
      object.selectable = mode === 'select';
      object.evented = mode === 'select';
    });
    if (mode === 'select') drawCanvas.discardActiveObject();
    drawCanvas.requestRenderAll();
  }

  function findShapeLabel(shape) {
    if (!drawCanvas || !shape || !shape.__labId) return null;
    return drawCanvas.getObjects().find((object) => object.__labLabelFor === shape.__labId) || null;
  }

  function shapeId(shape) {
    if (!shape.__labId) {
      shape.__labId = 'shape-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    }
    return shape.__labId;
  }

  function syncShapeLabel(shape) {
    const label = findShapeLabel(shape);
    if (!label) return;
    const center = shape.getCenterPoint();
    label.set({ left: center.x, top: center.y });
    label.setCoords();
  }

  function editShapeLabel(shape) {
    if (!drawCanvas || !shape) return;
    shapeId(shape);
    const existing = findShapeLabel(shape);
    if (existing) {
      drawCanvas.setActiveObject(existing);
      existing.enterEditing();
      existing.selectAll();
      return;
    }
    const center = shape.getCenterPoint();
    const label = new fabric.Textbox('', {
      left: center.x,
      top: center.y,
      width: Math.max(70, shape.getScaledWidth() * 0.78),
      originX: 'center',
      originY: 'center',
      textAlign: 'center',
      fontSize: 16,
      fill: '#211f24',
      splitByGrapheme: true,
      selectable: true,
      evented: true
    });
    label.__labLabelFor = shape.__labId;
    drawCanvas.add(label);
    drawCanvas.setActiveObject(label);
    label.enterEditing();
    label.on('editing:exited', () => {
      if (!label.text.trim()) drawCanvas.remove(label);
      drawCanvas.requestRenderAll();
      recordDraw();
    });
    recordDraw();
  }

  function initDraw() {
    if (drawCanvas) {
      resizeDraw();
      return;
    }
    if (!window.fabric) {
      setSaveStatus('画布库未加载');
      return;
    }
    drawCanvas = new fabric.Canvas('lab-canvas', {
      preserveObjectStacking: true,
      selection: true,
      backgroundColor: '#fff'
    });
    resizeDraw();
    drawCanvas.on('object:moving', (event) => {
      syncShapeLabel(event.target);
    });
    drawCanvas.on('object:modified', (event) => {
      syncShapeLabel(event.target);
      recordDraw();
    });
    let lastShapeClick = { time: 0, target: null };
    drawCanvas.on('mouse:down', (event) => {
      if (drawMode !== 'select' || !event.target || !drawCanvas) return;
      const target = event.target;
      const type = target.type;
      if (type === 'i-text' || type === 'textbox' || type === 'text' || type === 'group') return;
      const now = Date.now();
      if (lastShapeClick.target === target && now - lastShapeClick.time < 450) {
        editShapeLabel(target);
        lastShapeClick = { time: 0, target: null };
        return;
      }
      lastShapeClick = { time: now, target };
    });
    drawCanvas.on('mouse:down', (event) => {
      if (!drawCanvas || drawMode === 'select' || drawMode === 'text') {
        if (drawMode === 'text' && event.e) {
          const point = drawCanvas.getPointer(event.e);
          const value = window.prompt('输入文字');
          if (value && value.trim()) {
            const object = new fabric.IText(value.trim(), {
              left: point.x, top: point.y, fontSize: 18, fill: '#211f24'
            });
            drawCanvas.add(object);
            drawCanvas.setActiveObject(object);
            object.enterEditing();
            setDrawMode('select');
            recordDraw();
          }
        }
        return;
      }
      const point = drawCanvas.getPointer(event.e);
      drawStart = { x: point.x, y: point.y };
      drawBusy = true;
      if (drawMode === 'rect') {
        drawTemp = new fabric.Rect({
          left: point.x, top: point.y, width: 1, height: 1,
          fill: 'rgba(161,102,171,.12)', stroke: '#4f4952', strokeWidth: 2,
          selectable: false, evented: false
        });
      } else if (drawMode === 'ellipse') {
        drawTemp = new fabric.Ellipse({
          left: point.x, top: point.y, rx: 1, ry: 1,
          fill: 'rgba(161,102,171,.12)', stroke: '#4f4952', strokeWidth: 2,
          selectable: false, evented: false
        });
      } else if (drawMode === 'line' || drawMode === 'arrow') {
        drawTemp = new fabric.Line([point.x, point.y, point.x, point.y], {
          stroke: '#4f4952', strokeWidth: 2, selectable: false, evented: false
        });
      }
      if (drawTemp) {
        drawCanvas.add(drawTemp);
        drawCanvas.requestRenderAll();
      }
    });
    drawCanvas.on('mouse:move', (event) => {
      if (!drawBusy || !drawTemp || !drawCanvas) return;
      const point = drawCanvas.getPointer(event.e);
      if (drawMode === 'rect') {
        drawTemp.set({
          left: Math.min(drawStart.x, point.x),
          top: Math.min(drawStart.y, point.y),
          width: Math.abs(point.x - drawStart.x),
          height: Math.abs(point.y - drawStart.y)
        });
      } else if (drawMode === 'ellipse') {
        drawTemp.set({
          left: Math.min(drawStart.x, point.x),
          top: Math.min(drawStart.y, point.y),
          rx: Math.abs(point.x - drawStart.x) / 2,
          ry: Math.abs(point.y - drawStart.y) / 2
        });
      } else if (drawMode === 'line' || drawMode === 'arrow') {
        drawTemp.set({ x2: point.x, y2: point.y });
        drawTemp.setCoords();
      }
      drawCanvas.requestRenderAll();
    });
    drawCanvas.on('mouse:up', () => {
      if (!drawBusy || !drawTemp || !drawCanvas) return;
      drawBusy = false;
      if (drawMode === 'arrow') {
        const line = drawTemp;
        const coords = { x1: line.x1, y1: line.y1, x2: line.x2, y2: line.y2 };
        drawCanvas.remove(line);
        const arrow = makeArrow(coords.x1, coords.y1, coords.x2, coords.y2);
        drawCanvas.add(arrow);
        drawCanvas.setActiveObject(arrow);
      } else if (drawMode === 'rect') {
        if (drawTemp.width < 3 || drawTemp.height < 3) drawCanvas.remove(drawTemp);
      } else if (drawMode === 'ellipse') {
        if (drawTemp.rx < 2 || drawTemp.ry < 2) drawCanvas.remove(drawTemp);
      } else if (drawMode === 'line') {
        if (Math.abs(drawTemp.x2 - drawTemp.x1) < 3 && Math.abs(drawTemp.y2 - drawTemp.y1) < 3) {
          drawCanvas.remove(drawTemp);
        }
      }
      drawTemp = null;
      drawCanvas.requestRenderAll();
      recordDraw();
    });
    setDrawMode('select');
  }

  function openDraw() {
    if (!window.fabric) {
      setSaveStatus('画布库未加载');
      return;
    }
    drawOpen = true;
    const panel = $('#lab-draw');
    if (panel) panel.hidden = false;
    const toggle = $('#lab-draw-toggle');
    if (toggle) toggle.textContent = '收起画图';
    initDraw();
    const question = questions[index];
    if (question && drawQuestionNo !== question.no) loadDraw(question.no);
  }

  function closeDraw() {
    saveDrawJSON();
    drawOpen = false;
    const panel = $('#lab-draw');
    if (panel) panel.hidden = true;
    const toggle = $('#lab-draw-toggle');
    if (toggle) toggle.textContent = '画图工具';
  }

  function deleteDrawSelection() {
    if (!drawCanvas) return;
    const active = drawCanvas.getActiveObjects();
    if (!active.length) return;
    const labels = [];
    active.forEach((object) => {
      const label = findShapeLabel(object);
      if (label) labels.push(label);
    });
    active.forEach((object) => drawCanvas.remove(object));
    labels.forEach((label) => drawCanvas.remove(label));
    drawCanvas.discardActiveObject();
    drawCanvas.requestRenderAll();
    recordDraw();
  }

  function exportDraw() {
    if (!drawCanvas) return;
    const link = document.createElement('a');
    link.href = drawCanvas.toDataURL({ format: 'png', multiplier: 2 });
    link.download = `lab-${data.id}-q${drawQuestionNo || ''}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function renderQuestion() {
    const question = questions[index];
    if (!question) return;
    if (drawOpen && drawQuestionNo && drawQuestionNo !== question.no) saveDrawJSON();
    saveCurrent(true);

    $('#lab-title').textContent = data.title;
    $('#lab-meta').textContent = `${data.year || ''} ${data.session || ''} · ${questions.length} 题 · ${data.duration || 150} 分钟`;
    $('#lab-qtitle').textContent = question.title;
    $('#lab-prompt').textContent = question.prompt || '';
    $('#lab-score').textContent = question.parts.reduce((sum, part) => sum + part.score, 0) + ' 分';

    const parts = $('#lab-parts');
    parts.innerHTML = '';
    question.parts.forEach((part) => {
      const row = document.createElement('div');
      row.className = 'lab-part';
      const label = document.createElement('b');
      label.textContent = part.label;
      const text = document.createElement('span');
      text.textContent = part.prompt;
      const score = document.createElement('em');
      score.textContent = part.score + ' 分';
      row.append(label, text, score);
      parts.appendChild(row);
    });

    const images = $('#lab-images');
    images.innerHTML = '';
    (question.images || []).forEach((src) => {
      const figure = document.createElement('div');
      figure.className = 'lab-image-wrap';
      const link = document.createElement('a');
      link.className = 'lab-image-link';
      link.href = src;
      link.target = '_blank';
      link.rel = 'noopener';
      const image = document.createElement('img');
      image.className = 'lab-image';
      image.src = src;
      image.alt = question.title + ' 原题页面';
      image.loading = 'lazy';
      link.appendChild(image);
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'lab-image-add';
      add.dataset.labImageSrc = src;
      add.textContent = '放入画布';
      add.title = '把这张原题图复制到画图工具';
      figure.append(link, add);
      images.appendChild(figure);
    });

    const textarea = $('#lab-text');
    textarea.value = readAnswer(question.no);
    textarea.placeholder = '在这里写答案。可以写文字、SQL、伪代码，也可以写“见图纸第几张”。';
    setSaveStatus(readAnswer(question.no) ? '已载入草稿' : '');
    $('#lab-review').hidden = true;
    $('#lab-prev').disabled = index === 0;
    $('#lab-next').textContent = index + 1 >= questions.length ? '已是最后一题' : '下一题 →';
    if (drawOpen && drawCanvas) {
      resizeDraw();
      if (drawQuestionNo !== question.no) loadDraw(question.no);
    }
    renderNav();
    updateNav();
  }

  function goTo(nextIndex) {
    if (nextIndex < 0 || nextIndex >= questions.length) return;
    saveCurrent(true);
    index = nextIndex;
    renderQuestion();
    root.querySelector('.lab-main')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function normalizeAnswer(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
  }

  function suggestPartScore(answer, part) {
    const text = normalizeAnswer(answer);
    if (!text || !Array.isArray(part.rubric) || !part.rubric.length) return 0;
    let score = 0;
    part.rubric.forEach((criterion) => {
      const keywords = criterion.keywords || [];
      if (keywords.some((keyword) => text.includes(normalizeAnswer(keyword)))) {
        score += Number(criterion.score || 0);
      }
    });
    return Math.min(Number(part.score || 0), score);
  }

  function showReview() {
    const question = questions[index];
    if (!question) return;
    saveCurrent(true);
    saveDrawJSON();
    const review = $('#lab-review');
    const answer = $('#lab-text')?.value || '';
    review.hidden = false;
    review.innerHTML = '';

    const title = document.createElement('h3');
    title.textContent = '参考答案与评分点 · ' + question.title;
    review.appendChild(title);

    const notice = document.createElement('p');
    notice.textContent = (data.notice || '') + ' 自动评分只做关键词建议，最终分数可以手动改。';
    review.appendChild(notice);

    let suggestedTotal = 0;
    question.parts.forEach((part) => {
      const suggested = suggestPartScore(answer, part);
      suggestedTotal += suggested;

      const block = document.createElement('div');
      block.className = 'lab-review-part';

      const head = document.createElement('div');
      head.className = 'lab-review-part-head';
      const label = document.createElement('b');
      label.textContent = part.label;
      const score = document.createElement('span');
      score.textContent = `建议 ${suggested} / ${part.score} 分`;
      head.append(label, score);
      block.appendChild(head);

      const ref = document.createElement('p');
      ref.className = 'lab-reference-answer';
      ref.textContent = part.answer || '参考答案待补充。';
      block.appendChild(ref);

      const scoreRow = document.createElement('label');
      scoreRow.className = 'lab-manual-score';
      scoreRow.textContent = '自评得分';
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(part.score);
      input.step = '1';
      input.value = String(suggested);
      input.dataset.maxScore = String(part.score);
      scoreRow.appendChild(input);
      scoreRow.append(` / ${part.score} 分`);
      block.appendChild(scoreRow);
      review.appendChild(block);
    });

    const bar = document.createElement('div');
    bar.className = 'lab-scorebar';
    const totalInputs = () => [...review.querySelectorAll('.lab-manual-score input')];
    const updateTotal = () => {
      const total = totalInputs().reduce((sum, input) => {
        const max = Number(input.dataset.maxScore || 0);
        const value = Math.max(0, Math.min(max, Number(input.value) || 0));
        return sum + value;
      }, 0);
      const max = question.parts.reduce((sum, part) => sum + part.score, 0);
      bar.textContent = `当前得分 ${total} / ${max} 分（自动建议 ${suggestedTotal} 分）`;
    };
    bar.textContent = `当前得分 ${suggestedTotal} / ${question.parts.reduce((sum, part) => sum + part.score, 0)} 分`;
    review.appendChild(bar);
    review.querySelectorAll('.lab-manual-score input').forEach((input) => {
      input.addEventListener('input', updateTotal);
    });
    updateTotal();

    review.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('#lab-prev')?.addEventListener('click', () => goTo(index - 1));
  $('#lab-next')?.addEventListener('click', () => {
    if (index + 1 < questions.length) goTo(index + 1);
  });
  $('#lab-review-button')?.addEventListener('click', showReview);
  $('#lab-draw-toggle')?.addEventListener('click', () => {
    if (drawOpen) closeDraw();
    else openDraw();
  });
  $('#lab-draw-close')?.addEventListener('click', closeDraw);
  $('#lab-draw')?.addEventListener('click', (event) => {
    const tool = event.target.closest('[data-draw-tool]');
    if (tool) {
      setDrawMode(tool.dataset.drawTool);
      return;
    }
    const action = event.target.closest('[data-draw-action]');
    if (!action) return;
    const name = action.dataset.drawAction;
    if (name === 'delete') deleteDrawSelection();
    else if (name === 'undo') restoreDraw(-1);
    else if (name === 'redo') restoreDraw(1);
    else if (name === 'export') exportDraw();
    else if (name === 'clear') {
      if (!drawCanvas || !window.confirm('清空这张画布？')) return;
      drawCanvas.clear();
      drawCanvas.backgroundColor = '#fff';
      drawCanvas.requestRenderAll();
      recordDraw();
    }
  });
  window.addEventListener('resize', () => {
    if (drawOpen) resizeDraw();
  });
  window.addEventListener('beforeunload', () => {
    saveCurrent(true);
    saveDrawJSON();
  });
  document.addEventListener('paste', handlePasteImage);

  root.addEventListener('click', (event) => {
    const add = event.target.closest('[data-lab-image-src]');
    if (!add) return;
    if (!drawOpen) openDraw();
    addRemoteDrawImage(add.dataset.labImageSrc);
  });

  document.addEventListener('keydown', (event) => {
    if (!drawOpen || !drawCanvas) return;
    if (event.target.matches('input, textarea, select')) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (drawCanvas.getActiveObjects().length) {
        event.preventDefault();
        deleteDrawSelection();
      }
    }
  });
  $('#lab-text')?.addEventListener('input', () => {
    setSaveStatus('保存中…');
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => saveCurrent(false), 350);
  });
  window.addEventListener('beforeunload', () => saveCurrent(true));

  $('#lab-total').textContent = `${questions.length} 道题 · 满分 ${totalScore}`;
  startTimer();
  renderQuestion();
})();
