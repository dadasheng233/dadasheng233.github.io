import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPage, icon } from './theme/layout.mjs';
import {
  escapeHtml,
  stripTags,
  slugify,
  dateParts,
  formatDate,
  isoDateTime,
  toAbsolute
} from './theme/utils.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const contentDir = join(root, 'content');
const themeDir = join(root, 'theme');
const outDir = join(root, 'public');

const PAGE_SIZE = 4;
const CATEGORY_COLORS = ['#f79533', '#ef4e7b', '#a166ab', '#5073b8', '#07b39b', '#6dba82'];

const ensureDir = async (path) => mkdir(path, { recursive: true });

const writePage = async (relativePath, html) => {
  const target = join(outDir, ...relativePath.split('/').filter(Boolean));
  await ensureDir(dirname(target));
  await writeFile(target, html, 'utf8');
};

const clean = async (dir) => {
  try {
    const info = await stat(dir);
    if (info.isDirectory()) await rm(dir, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
};

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

const estimateReading = (text) => {
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const words = (text.replace(/[\u3400-\u9fff]/g, ' ').match(/[A-Za-z0-9_'-]+/g) || []).length;
  return Math.max(1, Math.round(cjk / 360 + words / 220));
};

const processBody = (html, slug) => {
  const used = new Map();
  const toc = [];
  const body = String(html).replace(/<h([23])([^>]*)>([\s\S]*?)<\/h\1>/gi, (full, level, attrs, inner) => {
    const text = stripTags(inner);
    const existing = attrs.match(/\bid=(?:"([^"]+)"|'([^']+)')/i);
    const base = existing ? (existing[1] || existing[2]) : slugify(text);
    let id = base;
    let count = 2;
    while (used.has(id)) {
      id = `${base}-${count}`;
      count++;
    }
    used.set(id, true);
    const nextAttrs = existing ? attrs : `${attrs} id="${id}"`;
    toc.push({ level: Number(level), id, text });
    return `<h${level}${nextAttrs}>${inner}</h${level}>`;
  });

  return { body, toc };
};

const renderToc = (toc) => {
  if (!toc.length) return '';
  const items = toc.map((item) => `
      <li class="toc-level-${item.level}"><a href="#${escapeHtml(item.id)}">${escapeHtml(item.text)}</a></li>`).join('');
  return `
  <details class="toc" open>
    <summary>${icon('i-book')} 本文目录</summary>
    <ol>${items}</ol>
  </details>`;
};

const renderPostCard = (post) => `
  <article class="post reveal${post.featured ? ' is-featured' : ''}" id="post-${escapeHtml(post.slug)}">
    <header class="post-header">
      <h2 class="post-title">
        <a class="post-title-link" href="${post.path}">${escapeHtml(post.title)}</a>
      </h2>
      <div class="post-meta">
        <span class="meta-item">${icon('i-calendar')}<time datetime="${post.date}">${formatDate(post.date)}</time></span>
        <span class="meta-item">${icon('i-clock')}${post.reading} 分钟</span>
        <span class="meta-item">${icon('i-folder')}<a href="/categories.html#${post.categoryId}">${escapeHtml(post.category)}</a></span>
        <span class="meta-item">${icon('i-eye')}${escapeHtml(post.views)}</span>
      </div>
    </header>
    ${post.cover ? `<a class="post-cover" href="${post.path}" aria-label="阅读《${escapeHtml(post.title)}》">
      <img src="${escapeHtml(post.cover)}" alt="${escapeHtml(post.coverAlt || post.title)}" loading="lazy" width="1200" height="675">
    </a>` : ''}
    <div class="post-excerpt">
      <p>${escapeHtml(post.excerpt)}</p>
    </div>
    <div class="post-button">
      <a class="btn-read" href="${post.path}">阅读全文 ${icon('i-arrow-right')}</a>
    </div>
  </article>`;

const pageUrl = (number) => number === 1 ? '/' : `/page/${number}/`;
const pageFile = (number) => number === 1 ? 'index.html' : `page/${number}/index.html`;

const renderPagination = (current, total) => {
  if (total <= 1) return '';
  const items = [];
  if (current > 1) {
    items.push(`<a class="page-number page-arrow" href="${pageUrl(current - 1)}" aria-label="上一页">${icon('i-chevron-left')}</a>`);
  }
  for (let index = 1; index <= total; index++) {
    if (index === current) {
      items.push(`<span class="page-number current" aria-current="page">${index}</span>`);
    } else {
      items.push(`<a class="page-number" href="${pageUrl(index)}" aria-label="第 ${index} 页">${index}</a>`);
    }
  }
  if (current < total) {
    items.push(`<a class="page-number page-arrow" href="${pageUrl(current + 1)}" aria-label="下一页">${icon('i-chevron-right')}</a>`);
  }
  return `<nav class="pagination" aria-label="分页">${items.join('')}</nav>`;
};

const renderPostPage = (post, context) => {
  const { posts, site, stats } = context;
  const index = posts.findIndex((item) => item.slug === post.slug);
  const newer = index > 0 ? posts[index - 1] : null;
  const older = index >= 0 && index < posts.length - 1 ? posts[index + 1] : null;

  const prev = newer
    ? `<a class="post-nav-item prev" href="${newer.path}">
        <span class="post-nav-label">${icon('i-chevron-left')} 较新的一篇</span>
        <span class="post-nav-title">${escapeHtml(newer.title)}</span>
      </a>`
    : '<span></span>';

  const next = older
    ? `<a class="post-nav-item next" href="${older.path}">
        <span class="post-nav-label">较早的一篇 ${icon('i-chevron-right')}</span>
        <span class="post-nav-title">${escapeHtml(older.title)}</span>
      </a>`
    : '<span></span>';

  const tagLinks = post.tagInfos.map((tag) => `<a href="/tags.html#${tag.id}">${escapeHtml(tag.name)}</a>`).join('');

  const content = `
  <article class="post post-detail reveal">
    <header class="post-header">
      <h1 class="post-title">${escapeHtml(post.title)}</h1>
      ${post.subtitle ? `<p class="post-subtitle">${escapeHtml(post.subtitle)}</p>` : ''}
      <div class="post-meta">
        <span class="meta-item">${icon('i-calendar')}<time datetime="${post.date}">${formatDate(post.date)}</time></span>
        ${post.updated && post.updated !== post.date ? `<span class="meta-item">${icon('i-clock')}更新于 <time datetime="${post.updated}">${formatDate(post.updated)}</time></span>` : ''}
        <span class="meta-item">${icon('i-clock')}${post.reading} 分钟</span>
        <span class="meta-item">${icon('i-folder')}<a href="/categories.html#${post.categoryId}">${escapeHtml(post.category)}</a></span>
        <span class="meta-item">${icon('i-eye')}${escapeHtml(post.views)}</span>
      </div>
    </header>

    ${post.cover ? `<figure class="post-cover">
      <img src="${escapeHtml(post.cover)}" alt="${escapeHtml(post.coverAlt || post.title)}" width="1200" height="675">
    </figure>` : ''}

    ${renderToc(post.toc)}

    <div class="post-body">
      ${post.body}
    </div>

    <div class="post-tags">${tagLinks}</div>

    <div class="post-end">END</div>

    <div class="post-copyright">
      <strong>© ${new Date(post.date + 'T00:00:00+08:00').getFullYear()} ${escapeHtml(site.author)}</strong>
      · 本文采用 <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a> 许可协议
      · 转载请注明出处<br>
      原文链接：<a href="${toAbsolute(site.url, post.path)}">${toAbsolute(site.url, post.path)}</a>
    </div>

    <nav class="post-nav" aria-label="文章导航">
      ${prev}
      ${next}
    </nav>

    <section class="comments" aria-labelledby="comments-title">
      <div class="comments-head">
        <h2 id="comments-title">猫爪留言板</h2>
        <span>匿名评论 · 所有人可见</span>
      </div>
      <form class="comment-form" id="comment-form" data-slug="${escapeHtml(post.slug)}">
        <div class="comment-fields">
          <input id="comment-name" name="name" type="text" maxlength="24" placeholder="昵称（可不填，默认匿名）" autocomplete="nickname">
        </div>
        <textarea id="comment-text" name="text" maxlength="500" placeholder="写点什么吧，猫会看到的。" required></textarea>
        <div class="comment-actions">
          <span class="comment-note" id="comment-note">匿名评论会保存到服务器。</span>
          <button class="btn-comment" type="submit">留下猫爪印</button>
        </div>
      </form>
      <ul class="comment-list" id="comment-list">
        <li class="comment-empty" style="padding:14px 0;color:#aaa49c;font-family:var(--sans);font-size:12px;">正在读取留言…</li>
      </ul>
    </section>
  </article>`;

  return renderPage({
    site,
    stats,
    page: {
      title: post.title,
      description: post.excerpt,
      active: 'post',
      bodyClass: 'page-post-detail',
      path: post.path,
      image: post.cover ? toAbsolute(site.url, post.cover) : '',
      canonical: toAbsolute(site.url, post.path)
    },
    content
  });
};

const renderHome = (pagePosts, current, total, site, stats) => {
  const content = `
  ${current === 0 ? `<a class="home-word-card reveal" href="/words.html">
    <span class="home-word-icon">${icon('i-book')}</span>
    <span class="home-word-copy">
      <span class="home-word-kicker">CET-4 VOCABULARY</span>
      <strong>大学英语四级高频词汇</strong>
      <span>${stats.vocabulary} 个词 · ${stats.vocabularyDays} 个 DAY · 卡片 / 词表 / 测验</span>
    </span>
    <span class="home-word-action">开始背词 ${icon('i-arrow-right')}</span>
  </a>` : ''}
  <div class="posts-expand">
    ${pagePosts.map(renderPostCard).join('\n')}
  </div>
  ${renderPagination(current, total)}`;

  return renderPage({
    site,
    stats,
    page: {
      title: current > 1 ? `第 ${current} 页` : '',
      description: site.description,
      active: 'home',
      path: pageUrl(current),
      image: toAbsolute(site.url, '/assets/img/cover-cat.svg'),
      canonical: toAbsolute(site.url, pageUrl(current))
    },
    content
  });
};

const renderArchives = (posts, site, stats) => {
  const years = [...new Set(posts.map((post) => post.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a));
  const yearBlocks = years.map((year) => {
    const items = posts.filter((post) => post.date.startsWith(year));
    return `
      <h2 class="archive-year">${year} <small>${items.length} POSTS</small></h2>
      <ul class="archive-list">
        ${items.map((post) => {
          const parts = dateParts(post.date);
          return `<li class="archive-item">
            <span class="archive-date">${parts.short}</span>
            <a class="archive-title" href="${post.path}">${escapeHtml(post.title)}</a>
            <a class="archive-cat" href="/categories.html#${post.categoryId}">${escapeHtml(post.category)}</a>
          </li>`;
        }).join('')}
      </ul>`;
  }).join('');

  const content = `
  <div class="page-card reveal">
    <div class="page-header">
      <p class="page-kicker">ARCHIVE</p>
      <h1 class="page-title">归档</h1>
      <p class="page-subtitle">所有写过的字，按时间排好。共 ${posts.length} 篇，慢慢翻。</p>
    </div>
    <p class="archive-counter">最近更新于 ${formatDate(posts[0]?.date || '')} · 不要着急，文字比时间慢一点。</p>
    ${yearBlocks}
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '归档',
      description: '晚风小筑的全部文章归档。',
      active: 'archives',
      path: '/archives.html',
      image: toAbsolute(site.url, '/assets/img/cover-horizon.svg'),
      canonical: toAbsolute(site.url, '/archives.html')
    },
    content
  });
};

const renderCategories = (categories, site, stats) => {
  const cards = categories.map((category) => `
    <a class="category-card" href="#${category.id}" style="--accent:${category.color}">
      <span class="category-name">${escapeHtml(category.name)} ${icon('i-folder')}</span>
      <span class="category-count">${category.posts.length} 篇文章</span>
      <ul class="category-posts">
        ${category.posts.slice(0, 2).map((post) => `<li>${escapeHtml(post.title)}</li>`).join('')}
      </ul>
    </a>`).join('');

  const sections = categories.map((category) => `
    <section class="category-section" id="${category.id}">
      <h2>${icon('i-folder')}${escapeHtml(category.name)} <span>${category.posts.length} 篇</span></h2>
      <ul class="category-article-list">
        ${category.posts.map((post) => `<li><a href="${post.path}">${escapeHtml(post.title)}</a><time datetime="${post.date}">${formatDate(post.date)}</time></li>`).join('')}
      </ul>
    </section>`).join('');

  const content = `
  <div class="page-card reveal">
    <div class="page-header">
      <p class="page-kicker">CATEGORIES</p>
      <h1 class="page-title">分类</h1>
      <p class="page-subtitle">技术、生活、摄影、阅读，还有一些说不清归到哪里的随笔。</p>
    </div>
    <div class="category-grid">${cards}</div>
    ${sections}
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '分类',
      description: '晚风小筑的文章分类目录。',
      active: 'categories',
      path: '/categories.html',
      image: toAbsolute(site.url, '/assets/img/cover-grid.svg'),
      canonical: toAbsolute(site.url, '/categories.html')
    },
    content
  });
};

const renderTags = (tags, posts, site, stats) => {
  const chips = [
    `<button class="tag-chip is-active" type="button" data-tag="all" data-label="全部文章">全部 <span>${posts.length}</span></button>`,
    ...tags.map((tag) => `<button class="tag-chip" type="button" data-tag="${tag.id}" data-label="${escapeHtml(tag.name)}">${escapeHtml(tag.name)} <span>${tag.count}</span></button>`)
  ].join('');

  const items = posts.map((post) => {
    const tagIds = post.tagInfos.map((tag) => tag.id).join(' ');
    return `<li class="tag-result-item" data-tags="${tagIds}">
      <span class="date">${formatDate(post.date)}</span>
      <a href="${post.path}">${escapeHtml(post.title)}</a>
      <span class="cat">${escapeHtml(post.category)}</span>
    </li>`;
  }).join('');

  const content = `
  <div class="page-card reveal">
    <div class="page-header">
      <p class="page-kicker">TAGS</p>
      <h1 class="page-title">标签</h1>
      <p class="page-subtitle">像书架上的便利贴，帮你在不同文章之间找到一点联系。</p>
    </div>
    <div class="tag-cloud" id="tag-cloud">${chips}</div>
    <div class="tag-result-head">
      <span id="tag-result-label">全部文章</span>
      <span id="tag-result-count">${posts.length} 篇</span>
    </div>
    <ul class="tag-result-list" id="tag-results">${items}</ul>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '标签',
      description: '晚风小筑的文章标签云。',
      active: 'tags',
      path: '/tags.html',
      image: toAbsolute(site.url, '/assets/img/cover-book.svg'),
      canonical: toAbsolute(site.url, '/tags.html')
    },
    content
  });
};

const renderWords = (site, stats, words) => {
  const total = words.length;
  const first = words[0] || { word: '—', meaning: '还没有单词数据', tags: [] };
  const firstDay = (first.tags || []).find((tag) => /^DAY/i.test(tag)) || 'DAY 1';
  const firstChapter = (first.tags || []).find((tag) => /^第/.test(tag)) || '第一章';
  const dayCount = new Set(words.flatMap((item) => (item.tags || []).filter((tag) => /^DAY/i.test(tag)))).size;
  const letters = [...new Set(words.map((item) => String(item.word || '').charAt(0).toUpperCase()).filter(Boolean))].sort();
  const letterOptions = letters.map((letter) => `<option value="${escapeHtml(letter)}">${escapeHtml(letter)}</option>`).join('');

  const content = `
  <div class="words-page" id="words-app" data-total="${total}">
    <div class="page-header words-header">
      <p class="page-kicker">VOCABULARY</p>
      <h1 class="page-title">CET-4 单词本</h1>
      <p class="page-subtitle">${escapeHtml(firstChapter)} · ${dayCount} 个 DAY · 共 ${total} 个词 · 进度只保存在当前浏览器</p>
    </div>

    <div class="word-stats" aria-label="单词统计">
      <div class="word-stat"><strong id="word-stat-total">${total}</strong><span>总词数</span></div>
      <div class="word-stat"><strong id="word-stat-known">0</strong><span>已掌握</span></div>
      <div class="word-stat"><strong id="word-stat-review">0</strong><span>待复习</span></div>
      <div class="word-stat"><strong id="word-stat-rate">0%</strong><span>完成度</span></div>
    </div>

    <div class="word-tabs" role="tablist" aria-label="单词模式">
      <button class="word-tab is-active" type="button" role="tab" aria-selected="true" data-word-tab="cards">${icon('i-book')} 卡片记忆</button>
      <button class="word-tab" type="button" role="tab" aria-selected="false" data-word-tab="list">${icon('i-search')} 词表</button>
      <button class="word-tab" type="button" role="tab" aria-selected="false" data-word-tab="quiz">${icon('i-sparkle')} 小测验</button>
      <button class="word-tab" type="button" role="tab" aria-selected="false" data-word-tab="chain">${icon('i-sparkle')} 单词接龙</button>
      <button class="word-tab" type="button" role="tab" aria-selected="false" data-word-tab="exam">${icon('i-search')} 真题出处</button>
    </div>

    <section class="word-panel" data-word-panel="cards" role="tabpanel">
      <div class="word-stage">
        <button class="word-card" id="word-card" type="button" aria-label="翻转单词卡片">
          <span class="word-face word-front">
            <span class="word-eyebrow" id="word-position">${escapeHtml(firstDay)} · 01 / ${total}</span>
            <strong class="word-front-text" id="word-front">${escapeHtml(first.word)}</strong>
            <span class="word-phonetic" id="word-phonetic"></span>
            <span class="word-hint">点击翻面 · 空格</span>
          </span>
          <span class="word-face word-back">
            <span class="word-eyebrow">MEANING</span>
            <span class="word-meaning" id="word-meaning">${escapeHtml(first.meaning || '')}</span>
            <span class="word-example" id="word-example"></span>
          </span>
        </button>

        <div class="word-actions" aria-label="记忆程度">
          <button class="word-mark is-unknown" type="button" data-word-mark="unknown">不认识 <kbd>1</kbd></button>
          <button class="word-mark is-fuzzy" type="button" data-word-mark="fuzzy">模糊 <kbd>2</kbd></button>
          <button class="word-mark is-known" type="button" data-word-mark="known">认识 <kbd>3</kbd></button>
        </div>

        <div class="word-stage-tools">
          <button type="button" id="word-audio">${icon('i-music')} 发音</button>
          <button type="button" id="word-shuffle">${icon('i-sparkle')} 随机</button>
          <button type="button" id="word-exam">${icon('i-search')} 查真题</button>
          <button type="button" id="word-prev">${icon('i-chevron-left')} 上一个</button>
          <button type="button" id="word-next">下一个 ${icon('i-chevron-right')}</button>
        </div>

        <div class="word-progress-line" aria-hidden="true"><span id="word-progress"></span></div>
      </div>
    </section>

    <section class="word-panel" data-word-panel="list" role="tabpanel" hidden>
      <div class="word-toolbar">
        <label class="word-search">
          ${icon('i-search')}
          <input id="word-search" type="search" placeholder="搜索英文或中文释义…" autocomplete="off">
        </label>
        <select id="word-letter" aria-label="按首字母筛选">
          <option value="all">全部字母</option>
          ${letterOptions}
        </select>
        <select id="word-status" aria-label="按学习状态筛选">
          <option value="all">全部状态</option>
          <option value="new">未学</option>
          <option value="unknown">不认识</option>
          <option value="fuzzy">模糊</option>
          <option value="known">已掌握</option>
        </select>
      </div>
      <div class="word-list-head">
        <span id="word-list-count">共 ${total} 个词</span>
        <span>点击任意一行回到卡片</span>
      </div>
      <div class="word-list" id="word-list"></div>
      <div class="word-pager" id="word-pager"></div>
    </section>

    <section class="word-panel" data-word-panel="quiz" role="tabpanel" hidden>
      <div class="word-quiz" id="word-quiz">
        <div class="quiz-start">
          <p class="quiz-kicker">QUICK QUIZ</p>
          <h2>四选一 · 10 题</h2>
          <p>看英文，选中文。答错的词会进入错词本。</p>
          <button class="btn-read" type="button" id="quiz-start">开始测验 ${icon('i-arrow-right')}</button>
        </div>
      </div>
    </section>

    <section class="word-panel" data-word-panel="chain" role="tabpanel" hidden>
      <div class="word-chain" id="word-chain">
        <div class="chain-modes" role="tablist" aria-label="接龙模式">
          <button class="chain-mode is-active" type="button" role="tab" aria-selected="true" data-chain-mode="solo">单人</button>
          <button class="chain-mode" type="button" role="tab" aria-selected="false" data-chain-mode="online">联机</button>
        </div>

        <div id="chain-solo">
          <div class="chain-intro" id="chain-intro">
            <p class="quiz-kicker">WORD CHAIN</p>
            <h2>单词接龙</h2>
            <p>随机给一个词，取它结尾的最后一个字母，再接一个以这个字母开头的新词。</p>
            <button class="btn-read" type="button" id="chain-start">开始接龙 ${icon('i-arrow-right')}</button>
          </div>

          <div class="chain-game" id="chain-game" hidden>
            <div class="chain-top">
              <span>得分 <strong id="chain-score">0</strong></span>
              <span>最佳 <strong id="chain-best">0</strong></span>
            </div>
            <div class="chain-current">
              <strong id="chain-word">—</strong>
              <span id="chain-meaning"></span>
            </div>
            <p class="chain-rule">接字母：<strong id="chain-suffix">—</strong> · 下一个词要以它开头</p>
            <form class="chain-form" id="chain-form">
              <input id="chain-input" type="text" autocomplete="off" spellcheck="false" placeholder="输入单词…">
              <button class="btn-read" type="submit" id="chain-submit">接上</button>
            </form>
            <p class="chain-feedback" id="chain-feedback"></p>
            <div class="chain-trail" id="chain-trail"></div>
            <button class="notes-ghost" type="button" id="chain-restart">换一个词</button>
          </div>
        </div>

        <div id="chain-online" hidden>
          <div class="online-lobby" id="online-lobby">
            <p class="quiz-kicker">ONLINE CHAIN</p>
            <h2>联机接龙</h2>
            <p>输入昵称创建房间，把 6 位邀请码发给朋友；轮到谁就谁接。</p>
            <label class="online-field">昵称
              <input id="chain-name" type="text" maxlength="16" placeholder="你的昵称" autocomplete="off">
            </label>
            <div class="online-actions">
              <button class="btn-read" type="button" id="chain-create">创建房间</button>
            </div>
            <div class="online-join">
              <input id="chain-code" type="text" maxlength="6" placeholder="6 位邀请码" autocomplete="off" spellcheck="false">
              <button class="btn-read" type="button" id="chain-join">加入</button>
            </div>
            <p class="chain-feedback" id="online-status"></p>
          </div>

          <div class="online-room" id="online-room" hidden>
            <div class="online-head">
              <span>房间 <strong id="online-code">—</strong></span>
              <span>你是 <strong id="online-me">—</strong></span>
              <button class="notes-ghost" type="button" id="online-leave">离开</button>
            </div>
            <div class="online-players" id="online-players"></div>
            <div class="chain-current">
              <strong id="online-word">—</strong>
              <span id="online-meaning"></span>
            </div>
            <p class="chain-rule">接最后一个字母：<strong id="online-letter">—</strong></p>
            <div class="chain-trail" id="online-trail"></div>
            <p class="online-turn" id="online-turn"></p>
            <form class="chain-form" id="online-form">
              <input id="online-input" type="text" autocomplete="off" spellcheck="false" placeholder="输入单词…">
              <button class="btn-read" type="submit" id="online-submit">接上</button>
            </form>
            <p class="chain-preview" id="online-preview"></p>
            <p class="chain-feedback" id="online-feedback"></p>
            <button class="notes-ghost" type="button" id="online-restart" hidden>新一局</button>
          </div>
        </div>
      </div>
    </section>

    <section class="word-panel" data-word-panel="exam" role="tabpanel" hidden>
      <div class="exam-search">
        <form class="exam-search-bar" id="exam-form">
          <label class="exam-search-field">
            ${icon('i-search')}
            <input id="exam-input" type="search" placeholder="查一个单词，例如 abandon、sustainable" autocomplete="off" spellcheck="false">
          </label>
          <button class="btn-read" type="submit">查真题</button>
        </form>
        <p class="exam-hint" id="exam-hint">统计这个词在四级真题库中出现的次数、所属试卷和位置；释义优先查本地词库，整句翻译使用 MyMemory 免费接口。点「卷面标注」可直接翻到 PDF 那一页并高亮。</p>
      </div>
      <div class="exam-results" id="exam-results">
        <div class="exam-empty">输入单词开始查；也可以在卡片页点「查真题」。</div>
      </div>
    </section>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '单词本',
      description: '大学英语四级高频词汇卡片、词表和测验。',
      active: 'words',
      path: '/words.html',
      image: toAbsolute(site.url, '/assets/img/cover-book.svg'),
      canonical: toAbsolute(site.url, '/words.html')
    },
    content
  });
};

const renderPapers = (papers, site, stats) => {
  const years = [...new Set(papers.map((paper) => paper.year))].sort((a, b) => b - a);
  const filters = years.map((year) => `<button class="paper-filter" type="button" data-paper-filter="${year}">${year}</button>`).join('');
  const cards = papers.map((paper) => {
    const audioParam = paper.audio ? `&audio=${encodeURIComponent(paper.audio)}` : '';
    const paperUrl = `/paper.html?file=${encodeURIComponent(paper.paper)}&title=${encodeURIComponent(paper.label + ' · 试卷')}&back=${encodeURIComponent('/papers.html')}${audioParam}`;
    const answerUrl = `/paper.html?file=${encodeURIComponent(paper.answer)}&title=${encodeURIComponent(paper.label + ' · 解析')}&back=${encodeURIComponent('/papers.html')}`;
    return `<article class="paper-card" data-paper-year="${paper.year}">
      <div class="paper-card-top">
        <span class="paper-date">${paper.year}.${String(paper.month).padStart(2, '0')}</span>
        <span class="paper-set">第 ${paper.set} 套</span>
      </div>
      <h2>${escapeHtml(paper.label)}</h2>
      <p>试卷 ${escapeHtml(paper.paperSize)} · 解析 ${escapeHtml(paper.answerSize)}${paper.audio ? ' · 含听力 MP3' : ''}</p>
      <div class="paper-actions">
        <a class="paper-btn is-primary" href="${paperUrl.replace(/&/g, '&amp;')}">打开试卷 ${icon('i-arrow-right')}</a>
        <a class="paper-btn" href="${answerUrl.replace(/&/g, '&amp;')}">查看解析</a>
      </div>
    </article>`;
  }).join('');

  const content = `
  <div class="papers-page" id="papers-app">
    <div class="page-header">
      <p class="page-kicker">CET-4 PAPERS</p>
      <h1 class="page-title">四级真题库</h1>
      <p class="page-subtitle">2015–2026 · ${papers.length} 套 · 试卷、解析和听力都在本地，打开就能读</p>
    </div>

    <div class="paper-toolbar">
      <div class="paper-filters" id="paper-filters">
        <button class="paper-filter is-active" type="button" data-paper-filter="all">全部</button>
        ${filters}
      </div>
      <span class="paper-count" id="paper-count">${papers.length} 套</span>
    </div>

    <div class="paper-list" id="paper-list">${cards}</div>
    <p class="paper-empty" id="paper-empty" hidden>这个年份还没有试卷。</p>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '四级真题库',
      description: '2015-2026 大学英语四级真题 PDF、解析和听力音频，在线阅读。',
      active: 'papers',
      path: '/papers.html',
      image: toAbsolute(site.url, '/assets/img/cover-book.svg'),
      canonical: toAbsolute(site.url, '/papers.html')
    },
    content
  });
};

const renderPaperReader = (site, stats) => {
  const content = `
  <div class="pdf-reader-page" id="pdf-reader">
    <div class="pdf-toolbar">
      <a class="pdf-back" href="/papers.html">← 真题库</a>
      <span class="pdf-title" id="pdf-title">PDF 阅读器</span>
      <div class="pdf-controls">
        <button type="button" data-pdf-prev title="上一页">←</button>
        <span class="pdf-page-info" id="pdf-page-info">— / —</span>
        <button type="button" data-pdf-next title="下一页">→</button>
        <span class="pdf-sep"></span>
        <button type="button" data-pdf-zoom-out title="缩小">−</button>
        <span class="pdf-zoom" id="pdf-zoom">100%</span>
        <button type="button" data-pdf-zoom-in title="放大">＋</button>
        <button type="button" data-pdf-fit title="适合宽度">适合宽度</button>
        <button type="button" data-pdf-fullscreen title="全屏">全屏</button>
        <a class="pdf-download" id="pdf-download" href="#" download>下载</a>
      </div>
    </div>
    <div class="pdf-audio" id="pdf-audio" hidden>
      <span class="pdf-audio-label">听力音频</span>
      <audio id="pdf-audio-player" controls preload="metadata"></audio>
    </div>
    <div class="pdf-stage" id="pdf-stage">
      <canvas id="pdf-canvas"></canvas>
      <div class="pdf-status" id="pdf-status">正在加载 PDF…</div>
    </div>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: 'PDF 阅读器',
      description: '在线查看四级真题 PDF。',
      active: 'papers',
      bodyClass: 'page-pdf-reader',
      path: '/paper.html',
      canonical: toAbsolute(site.url, '/papers.html')
    },
    content
  });
};

const renderLearn = (site, stats) => {
  const content = `
  <div class="learner-page" id="dsa-app">
    <div class="page-header learner-header">
      <div>
        <p class="page-kicker">LEARNING DIAGNOSTICS</p>
        <h1 class="page-title">数据结构 · 知识诊断</h1>
        <p class="page-subtitle">不是把图画出来，而是让学生看见：学到哪、卡在哪、为什么、下一步做什么</p>
      </div>
      <div class="learner-stats">
        <div><strong id="dsa-mastered">0</strong><span>已掌握</span></div>
        <div><strong id="dsa-answered">0</strong><span>已练题</span></div>
        <div><strong id="dsa-wrong">0</strong><span>错题</span></div>
      </div>
    </div>

    <div class="learner-tabs" id="dsa-tabs" role="tablist" aria-label="学习诊断视图">
      <button type="button" class="is-active" data-view="student" role="tab" aria-selected="true">学生诊断</button>
      <button type="button" data-view="teacher" role="tab" aria-selected="false">教师班级</button>
      <button type="button" data-view="experiment" role="tab" aria-selected="false">实验设计</button>
    </div>

    <div class="dsa-demo-note" id="dsa-demo-note">
      <strong>演示说明</strong>
      <span>教师班级视图使用 30 名模拟学生数据；学生视图默认使用你当前浏览器的答题记录。真实对照实验尚未开始。</span>
    </div>

    <div id="student-view" class="learner-view">
      <div class="dsa-layout">
        <aside class="dsa-map-card">
          <div class="dsa-map-head">
            <strong>知识图谱</strong>
            <span id="dsa-map-count">加载中…</span>
          </div>
          <div class="dsa-map-scroll">
            <svg id="dsa-graph" viewBox="0 0 800 420" role="img" aria-label="数据结构知识图谱"></svg>
          </div>
          <div class="dsa-legend">
            <span><i class="dot dot-none"></i>未开始</span>
            <span><i class="dot dot-learning"></i>学习中</span>
            <span><i class="dot dot-strong"></i>已掌握</span>
            <span class="dsa-size-legend">节点大小 = 课程权重</span>
          </div>
        </aside>

        <main class="dsa-main">
          <div class="dsa-daily" id="dsa-daily"></div>
          <article class="dsa-concept-card" id="dsa-concept">
            <p class="dsa-empty">正在加载知识图谱…</p>
          </article>
          <section class="dsa-diagnosis" id="dsa-diagnosis"></section>
          <section class="dsa-quiz-card" id="dsa-quiz"></section>
        </main>
      </div>
      <p class="dsa-footnote">学生视图的答题进度保存在当前浏览器；教师视图是 30 人模拟班级。</p>
    </div>

    <div id="teacher-view" class="learner-view" hidden>
      <div class="teacher-summary" id="teacher-summary"></div>
      <div class="teacher-grid">
        <section class="teacher-panel teacher-panel-wide">
          <div class="teacher-panel-head"><strong>班级知识热力</strong><span>30 名模拟学生 · 平均掌握度</span></div>
          <div id="teacher-heatmap"></div>
        </section>
        <section class="teacher-panel">
          <div class="teacher-panel-head"><strong>班级薄弱点</strong><span>按平均掌握度排序</span></div>
          <div id="teacher-bottleneck"></div>
        </section>
        <section class="teacher-panel">
          <div class="teacher-panel-head"><strong>需要关注的学生</strong><span>平均掌握度 &lt; 55%</span></div>
          <div id="teacher-risk"></div>
        </section>
      </div>
      <p class="dsa-footnote">这是可视化诊断界面的演示数据，不是真实教学实验结果。</p>
    </div>

    <div id="experiment-view" class="learner-view" hidden>
      <div class="experiment-grid">
        <article class="experiment-card">
          <span>研究对象</span>
          <strong>30 名计算机本科生</strong>
          <p>数据结构课程学习者，随机分为可视化诊断组和普通列表组，各 15 人。</p>
        </article>
        <article class="experiment-card">
          <span>实验周期</span>
          <strong>4 周</strong>
          <p>每周一次学习任务，完成知识点学习、练习和错题复习。</p>
        </article>
        <article class="experiment-card">
          <span>核心指标</span>
          <strong>诊断效率 + 学习效果</strong>
          <p>找薄弱点时间、诊断准确率、前后测成绩、7 日留存、认知负荷和满意度。</p>
        </article>
        <article class="experiment-card">
          <span>对照设计</span>
          <strong>知识图谱 vs 列表</strong>
          <p>两组使用同一套知识点和题目，只改变诊断界面的呈现方式。</p>
        </article>
      </div>
      <div class="experiment-note">
        <strong>当前阶段</strong>
        <p>这个 Demo 已完成可视化诊断界面和模拟班级数据。下一步才是招募 30 名学生，进行真实对照实验；当前页面不伪造实验结果。</p>
      </div>
    </div>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '数据结构知识诊断',
      description: '数据结构知识图谱可视化诊断：掌握度、错因、前置知识与下一步建议。',
      active: 'learn',
      path: '/learn.html',
      image: toAbsolute(site.url, '/assets/img/cover-book.svg'),
      canonical: toAbsolute(site.url, '/learn.html')
    },
    content
  });
};

const renderVisual = (site, stats) => {
  const content = `
  <div class="visual-page" id="visual-app">
    <div class="page-header visual-header">
      <div>
        <p class="page-kicker">VISUAL LAB</p>
        <h1 class="page-title">数据结构 · 可视化实验室</h1>
        <p class="page-subtitle">知识地图、完成度和算法动画放在同一张桌面上，先看见，再理解</p>
      </div>
      <a class="viz-text-link" href="/learn.html">文字诊断版 →</a>
    </div>

    <div class="viz-top">
      <section class="viz-map-card">
        <div class="viz-card-head">
          <strong>知识地图</strong>
          <span id="viz-map-note">点击节点查看相关知识</span>
        </div>
        <svg id="viz-graph" viewBox="0 0 800 500" role="img" aria-label="数据结构知识地图"></svg>
        <div class="viz-legend">
          <span><i class="dot dot-none"></i>未开始</span>
          <span><i class="dot dot-learning"></i>学习中</span>
          <span><i class="dot dot-strong"></i>已掌握</span>
          <span>圆环 = 完成度</span>
        </div>
      </section>

      <aside class="viz-progress-card">
        <div class="viz-card-head">
          <strong>知识完成度</strong>
          <span class="viz-demo-badge">演示数据</span>
        </div>
        <div class="viz-ring-wrap">
          <svg class="viz-ring" viewBox="0 0 140 140" aria-label="总完成度">
            <circle class="viz-ring-bg" cx="70" cy="70" r="56"></circle>
            <circle class="viz-ring-value" id="viz-ring-value" cx="70" cy="70" r="56"></circle>
            <text id="viz-ring-text" x="70" y="76" text-anchor="middle">0%</text>
          </svg>
          <div class="viz-ring-copy">
            <strong id="viz-mastered-count">0 / 10</strong>
            <span>知识点已掌握</span>
            <small id="viz-average-note">平均掌握度 0%</small>
          </div>
        </div>
        <div class="viz-chapters" id="viz-chapters"></div>
        <div class="viz-heat" id="viz-heat"></div>
      </aside>
    </div>

    <div class="viz-bottom">
      <section class="viz-algo-card">
        <div class="viz-card-head">
          <strong id="viz-algo-title">算法动画 · 二分查找</strong>
          <span>目标值 23</span>
        </div>
        <div class="viz-algo-body" id="viz-algo-body"></div>
      </section>
      <aside class="viz-detail-card" id="viz-detail"></aside>
    </div>

    <p class="dsa-footnote">可视化实验室当前使用演示数据；二分查找动画已可用，其他知识点会逐步补齐。</p>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '数据结构 · 可视化实验室',
      description: '数据结构知识地图、知识完成度和二分查找算法动画。',
      active: 'learn',
      path: '/visual.html',
      image: toAbsolute(site.url, '/assets/img/cover-book.svg'),
      canonical: toAbsolute(site.url, '/visual.html')
    },
    content
  });
};

const renderAbout = async (site, stats) => {
  const aboutBody = await readFile(join(contentDir, 'about.html'), 'utf8');
  const content = `
  <article class="about-card reveal">
    <div class="page-header">
      <p class="page-kicker">ABOUT</p>
      <h1 class="page-title">关于</h1>
      <p class="page-subtitle">一个写字的地方，和一只住在左下角的猫。</p>
    </div>
    ${aboutBody}
  </article>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '关于',
      description: '关于晚风小筑，和这个站点背后的一些事。',
      active: 'about',
      path: '/about.html',
      image: toAbsolute(site.url, site.avatar),
      canonical: toAbsolute(site.url, '/about.html')
    },
    content
  });
};

const render404 = (site, stats) => {
  const content = `
  <div class="page-card error-page reveal">
    <div class="page-header">
      <p class="page-kicker">LOST IN THE WIND</p>
      <h1 class="page-title">这一页被风吹走了</h1>
      <p class="page-subtitle">你要找的东西不在这里。也许是链接写错了，也许它还没有被写出来。</p>
    </div>
    <p class="error-code">404</p>
    <p class="error-text">小猫在门口等你，先回首页坐一会儿吧。</p>
    <p class="error-actions"><a class="btn-read" href="/">回到首页 ${icon('i-arrow-right')}</a></p>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '页面不存在',
      description: '这一页被风吹走了。',
      active: 'home',
      path: '/404.html',
      canonical: toAbsolute(site.url, '/404.html')
    },
    content
  });
};

const renderPractice = (site, stats) => {
  const content = `
  <div class="practice-page" id="practice-app">
    <div class="page-header practice-header">
      <p class="page-kicker">408 · PRACTICE</p>
      <h1 class="page-title">408 练习</h1>
      <p class="page-subtitle">数据结构 · 计算机组成原理 · 操作系统 · 计算机网络 · 登录后记录错题和正确率</p>
    </div>

    <div class="practice-tabs" role="tablist" aria-label="练习视图">
      <button class="practice-tab is-active" type="button" role="tab" aria-selected="true" data-practice-tab="sets">题库</button>
      <button class="practice-tab" type="button" role="tab" aria-selected="false" data-practice-tab="wrong">错题本</button>
      <button class="practice-tab" type="button" role="tab" aria-selected="false" data-practice-tab="stats">统计</button>
    </div>

    <section class="practice-panel" data-practice-panel="sets" role="tabpanel"></section>
    <section class="practice-panel" data-practice-panel="wrong" role="tabpanel" hidden></section>
    <section class="practice-panel" data-practice-panel="stats" role="tabpanel" hidden></section>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '408 练习',
      description: '408 考研四门课题库练习、错题本与正确率统计。',
      active: 'practice',
      path: '/practice.html',
      canonical: toAbsolute(site.url, '/practice.html')
    },
    content
  });
};

const renderAdmin = (site, stats) => {
  const content = `<div class="admin-page" id="admin-app"></div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '后台管理',
      description: '文章与 408 题库后台。',
      active: 'admin',
      path: '/admin.html',
      canonical: toAbsolute(site.url, '/admin.html')
    },
    content
  });
};

const renderNotes = (site, stats) => {
  const content = `
  <style>
    #notes-app.notes-page { background: #fffdfa !important; color: #1b1b1f !important; }
    #notes-app .page-title { color: #1b1b1f !important; }
    #notes-app .notes-title { background: #fffdfa !important; }
    #notes-app [hidden] { display: none !important; }
  </style>
  <div class="notes-page" id="notes-app">
    <div class="page-header notes-header">
      <p class="page-kicker">NOTES · 随手记</p>
      <h1 class="page-title">随笔</h1>
      <p class="page-subtitle">截图、写字、随手保存 · 笔记保存在当前浏览器，可导出备份</p>
    </div>

    <div class="notes-shell">
      <aside class="notes-sidebar" aria-label="随笔列表">
        <div class="notes-toolbar">
          <button class="btn-read" type="button" id="note-new">${icon('i-pen')} 新建</button>
          <label class="notes-search">
            ${icon('i-search')}
            <input id="note-search" type="search" placeholder="搜索标题或内容…" autocomplete="off">
          </label>
        </div>
        <div class="notes-list" id="notes-list"></div>
        <p class="notes-side-hint">编辑区按 Ctrl/Cmd + V 可直接粘贴截图。</p>
      </aside>

      <section class="notes-main" aria-label="随笔编辑">
        <div class="notes-empty" id="notes-empty">
          <p class="notes-empty-kicker">NOTES</p>
          <h2>选一条随笔，或新建一条</h2>
          <p>可以只写几行字，也可以把截图直接粘进来。内容只存在这台电脑的浏览器里。</p>
          <button class="btn-read" type="button" id="note-empty-new">${icon('i-pen')} 写第一条</button>
        </div>

        <form class="notes-form" id="notes-form" hidden>
          <input class="notes-title" id="note-title" type="text" maxlength="120" placeholder="标题（可以空着）" autocomplete="off">
          <div class="notes-meta">
            <span id="note-time">新笔记</span>
            <span id="note-status"></span>
          </div>

          <div class="notes-editor" id="notes-editor">
            <label class="notes-pane-label" for="note-body">正文
              <span>支持 **加粗**、代码、[链接](https://…) 和图片</span>
            </label>
            <textarea id="note-body" spellcheck="false" placeholder="随手写点什么…&#10;&#10;可以直接 Ctrl+V 粘贴截图。"></textarea>
            <div class="notes-preview-head">预览 · 点图放大，灯箱里再点一次看原尺寸</div>
            <div class="notes-preview" id="note-preview"></div>
          </div>

          <div class="notes-images" id="note-images"></div>

          <div class="notes-actions">
            <button class="btn-read" type="submit">${icon('i-book')} 保存</button>
            <label class="notes-attach">${icon('i-search')} 插入图片
              <input id="note-image-input" type="file" accept="image/*" multiple>
            </label>
            <button class="notes-danger" type="button" id="note-delete">删除</button>
            <button class="notes-ghost" type="button" id="note-export">导出全部</button>
            <button class="notes-ghost" type="button" id="note-focus">放大预览</button>
            <span class="notes-save-hint">Ctrl/Cmd + S 保存</span>
          </div>
        </form>
      </section>
    </div>
  </div>`;

  return renderPage({
    site,
    stats,
    page: {
      title: '随笔',
      description: '随手记：截图、写字、保存到浏览器本地的私人笔记。',
      active: 'notes',
      path: '/notes.html',
      canonical: toAbsolute(site.url, '/notes.html')
    },
    content
  });
};

const renderTransfer = (site) => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>文件</title>
  <link rel="stylesheet" href="/assets/css/transfer.css">
</head>
<body>
  <main class="drive" id="transfer-app">
    <a class="drive-back" href="/hub.html">← 返回</a>
    <header class="drive-head">
      <h1>临时接口</h1>
      <p>您可以通过此接口下载服务器上的文件，同时您的信息将被全服务器共享</p>
    </header>

    <div class="drive-actions">
      <button type="button" id="drive-upload">我要上传</button>
      <button type="button" id="drive-image-upload">上传图片</button>
      <button type="button" id="drive-download" disabled>开始下载</button>
    </div>
    <input id="drive-file" type="file" multiple hidden>
    <input id="drive-image-file" type="file" accept="image/*" multiple hidden>

    <div class="drive-text">
      <textarea id="drive-text" rows="4" placeholder="临时保存一段文本，比如笔记、链接、配置…"></textarea>
      <div class="drive-text-bar">
        <button type="button" id="drive-text-save">保存文本</button>
        <span id="drive-text-status"></span>
      </div>
    </div>

    <div class="drive-code">
      <button type="button" id="drive-code">下载服务器代码</button>
      <span id="drive-code-status"></span>
    </div>

    <p class="drive-status" id="drive-status"></p>
    <section class="drive-grid" id="drive-list" aria-label="文件列表">
      <p class="drive-empty">文件列表为空！</p>
    </section>

    <p class="drive-note">点击文件选中后再点下载，仅支持单线程</p>

    <div class="drive-gate" id="drive-gate" hidden>
      <form class="drive-gate-card" id="drive-gate-form">
        <h2>网盘密码</h2>
        <p>密码是我们的名字，任选一个</p>
        <input id="drive-password" type="password" autocomplete="off" placeholder="输入密码">
        <div class="drive-gate-actions">
          <button type="submit">解锁</button>
          <button type="button" data-gate-close>取消</button>
        </div>
        <p class="drive-gate-status" id="drive-gate-status"></p>
      </form>
    </div>
  </main>
  <script src="/assets/js/transfer.js" defer></script>
</body>
</html>`;

const renderHub = (site) => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>实用工具</title>
  <link rel="stylesheet" href="/assets/css/hub.css">
</head>
<body>
  <main class="hub" id="hub-app">
    <div class="hub-rings" aria-hidden="true"></div>
    <a class="hub-back" href="/">← 返回主页</a>
    <h1 class="hub-title">实用工具</h1>
    <nav class="hub-grid" aria-label="实用工具">
      <a class="hub-card" href="/transfer.html" target="_self">文件传输</a>
      <a class="hub-card" href="/lab.html" target="_self">软考实验室</a>
      <a class="hub-card" href="/agent.html" target="_self">智答助手</a>
      <a class="hub-card" href="https://v8.chaoxing.com/" target="_self">学习通</a>
      <a class="hub-card" href="https://www.zhihuishu.com/" target="_self">知到</a>
    </nav>
  </main>
</body>
</html>`;

const renderDemo = () => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>点我测试</title>
  <link rel="stylesheet" href="/assets/css/demo.css">
</head>
<body>
  <main class="demo-page">
    <h1>点我测试</h1>
    <p class="demo-hint">输入内容，点「点我」写入数据库，下面会显示最近的记录。</p>

    <textarea id="demo-text" maxlength="500" placeholder="在这里输入…"></textarea>
    <div class="demo-actions">
      <button type="button" id="demo-send">点我</button>
      <span id="demo-status"></span>
    </div>

    <ul class="demo-list" id="demo-list">
      <li class="demo-empty">正在读取…</li>
    </ul>
  </main>
  <script src="/assets/js/demo.js" defer></script>
</body>
</html>`;

const renderLab = (lab) => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>${escapeHtml(lab.title)}</title>
  <link rel="stylesheet" href="/assets/css/lab.css">
</head>
<body>
  <header class="lab-top">
    <a href="/hub.html">← 返回中转</a>
    <span class="lab-brand">软考下午题实验室</span>
    <span class="lab-timer" id="lab-timer">--:--</span>
  </header>

  <div class="lab-shell" id="lab-app">
    <aside class="lab-side">
      <p class="lab-eyebrow">SOFTWARE DESIGNER · LAB</p>
      <h1 id="lab-title">${escapeHtml(lab.title)}</h1>
      <p class="lab-meta" id="lab-meta"></p>
      <p class="lab-meta" id="lab-total"></p>
      <nav class="lab-nav" id="lab-nav" aria-label="题目导航"></nav>
      <p class="lab-notice">${escapeHtml(lab.notice || '')}</p>
    </aside>

    <main class="lab-main">
      <div class="lab-question-head">
        <h2 id="lab-qtitle">正在加载…</h2>
        <span class="lab-score" id="lab-score"></span>
      </div>
      <p class="lab-prompt" id="lab-prompt"></p>
      <div class="lab-parts" id="lab-parts"></div>
      <div class="lab-images" id="lab-images"></div>

      <section class="lab-answer">
        <div class="lab-answer-head">
          <strong>你的作答</strong>
          <button class="lab-btn lab-draw-toggle" type="button" id="lab-draw-toggle">画图工具</button>
          <span class="lab-save" id="lab-save"></span>
        </div>
        <textarea id="lab-text" spellcheck="false"></textarea>
        <section class="lab-draw" id="lab-draw" hidden>
          <div class="lab-draw-bar">
            <button class="lab-draw-tool is-active" type="button" data-draw-tool="select">选择</button>
            <button class="lab-draw-tool" type="button" data-draw-tool="rect">矩形</button>
            <button class="lab-draw-tool" type="button" data-draw-tool="ellipse">圆</button>
            <button class="lab-draw-tool" type="button" data-draw-tool="line">直线</button>
            <button class="lab-draw-tool" type="button" data-draw-tool="arrow">箭头</button>
            <button class="lab-draw-tool" type="button" data-draw-tool="text">文字</button>
            <span class="lab-draw-sep"></span>
            <button class="lab-draw-tool" type="button" data-draw-action="delete">删除</button>
            <button class="lab-draw-tool" type="button" data-draw-action="undo">撤销</button>
            <button class="lab-draw-tool" type="button" data-draw-action="redo">重做</button>
            <button class="lab-draw-tool" type="button" data-draw-action="clear">清空</button>
            <button class="lab-draw-tool" type="button" data-draw-action="export">导出 PNG</button>
            <button class="lab-draw-close" type="button" id="lab-draw-close">收起</button>
          </div>
          <div class="lab-draw-stage">
            <canvas id="lab-canvas"></canvas>
          </div>
          <p class="lab-draw-hint">拖动绘制；文字工具点击画布后输入。双击矩形/圆可在里面加文字。打开画图后可直接 Ctrl+V 粘贴题干图片，画完自动保存在本机。</p>
        </section>
        <div class="lab-actions">
          <button class="lab-btn" type="button" id="lab-prev">← 上一题</button>
          <button class="lab-btn" type="button" id="lab-next">下一题 →</button>
          <button class="lab-btn is-primary" type="button" id="lab-review-button">交卷并查看评分点</button>
        </div>
      </section>

      <section class="lab-review" id="lab-review" hidden></section>
    </main>
  </div>

  <script>window.__LAB_DATA__ = ${JSON.stringify(lab).replace(/</g, '\\u003c')};</script>
  <script src="/assets/js/fabric.min.js"></script>
  <script src="/assets/js/lab.js" defer></script>
</body>
</html>`;

const renderAgent = () => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>小筑智答</title>
  <link rel="stylesheet" href="/assets/css/agent.css">
</head>
<body>
  <header class="agent-top">
    <a href="/hub.html">← 返回中转</a>
    <span class="agent-brand">小筑智答 · 博客知识库助手</span>
    <span class="agent-badge" id="agent-status">正在读取索引…</span>
  </header>
  <main class="agent-shell" id="agent-app">
    <div class="agent-intro">
      <h1>问博客里的内容</h1>
      <p>检索文章、四级真题、单词、408 与软考实验室资料；回答会带来源引用。</p>
    </div>
    <div class="agent-messages" id="agent-messages">
      <div class="agent-message is-assistant">
        <span class="agent-role">晚风小筑助手</span>
        <div class="agent-bubble">你好。可以问我：2009 下半年软件设计师下午第一题考什么？四级某个词怎么用？也可以上传或粘贴一张题目图片让我识别。</div>
      </div>
    </div>
    <div class="agent-suggestions">
      <button class="agent-suggestion" type="button" data-agent-suggest="2009 下半年软件设计师下午第一题考什么？">软考下午第一题</button>
      <button class="agent-suggestion" type="button" data-agent-suggest="海明校验码的关系是什么？">海明校验码</button>
      <button class="agent-suggestion" type="button" data-agent-suggest="搜索博客里的 Live2D">Live2D 文章</button>
      <button class="agent-suggestion" type="button" data-agent-suggest="四级单词 sustainable 是什么意思？">查四级单词</button>
    </div>
    <div class="agent-attachment" id="agent-attachment" hidden>
      <img id="agent-image-preview" alt="待发送图片">
      <button type="button" id="agent-image-remove" aria-label="移除图片">×</button>
    </div>
    <form class="agent-form" id="agent-form">
      <label class="agent-image-pick" title="上传题目图片">
        图片
        <input id="agent-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      </label>
      <textarea id="agent-input" rows="2" placeholder="输入问题，Enter 发送；也可以上传/粘贴图片…" spellcheck="false"></textarea>
      <button type="submit" id="agent-send">发送</button>
    </form>
    <p class="agent-note">配置视觉 LLM 后支持识别图片题目；未配置时仍可用本地检索。</p>
  </main>
  <script src="/assets/js/agent.js" defer></script>
</body>
</html>`;

const xml = (value = '') => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const renderAtom = (posts, site) => {
  const updated = posts[0] ? isoDateTime(posts[0].updated || posts[0].date) : new Date().toISOString();
  const entries = posts.map((post) => `
  <entry>
    <title>${xml(post.title)}</title>
    <link href="${xml(toAbsolute(site.url, post.path))}"/>
    <id>${xml(toAbsolute(site.url, post.path))}</id>
    <published>${xml(isoDateTime(post.date))}</published>
    <updated>${xml(isoDateTime(post.updated || post.date))}</updated>
    <category term="${xml(post.category)}"/>
    ${post.tags.map((tag) => `<category term="${xml(tag)}"/>`).join('\n    ')}
    <summary type="html">${xml(post.excerpt)}</summary>
  </entry>`).join('');

  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${xml(site.title)}</title>
  <subtitle>${xml(site.subtitle)}</subtitle>
  <link href="${xml(site.url + '/atom.xml')}" rel="self"/>
  <link href="${xml(site.url + '/')}"/>
  <updated>${xml(updated)}</updated>
  <id>${xml(site.url + '/')}</id>
  <author><name>${xml(site.author)}</name></author>
  <generator>wanfeng-static-blog</generator>
  ${entries}
</feed>`;
};

const renderSitemap = (site, pages) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((page) => `  <url><loc>${xml(toAbsolute(site.url, page))}</loc></url>`).join('\n')}
</urlset>`;

const removeSourceMaps = async (dir) => {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await removeSourceMaps(full);
    else if (entry.name.endsWith('.map')) await rm(full, { force: true });
  }
};

const main = async () => {
  const site = await readJson(join(contentDir, 'site.json'));
  if (process.env.SITE_URL) {
    site.url = process.env.SITE_URL.replace(/\/+$/, '');
  }

  let words = [];
  try {
    words = await readJson(join(contentDir, 'words.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!Array.isArray(words)) throw new Error('content/words.json must be an array');
  const wordList = words
    .map((item) => ({
      word: String(item.word || '').trim(),
      phonetic: String(item.phonetic || '').trim(),
      pos: String(item.pos || '').trim(),
      meaning: String(item.meaning || '').trim(),
      example: String(item.example || '').trim(),
      translation: String(item.translation || '').trim(),
      tags: Array.isArray(item.tags) ? item.tags.map(String) : []
    }))
    .filter((item) => item.word);

  let papers = [];
  try {
    papers = await readJson(join(contentDir, 'papers.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!Array.isArray(papers)) throw new Error('content/papers.json must be an array');

  let dsa = { nodes: [], edges: [], questions: [] };
  try {
    dsa = await readJson(join(contentDir, 'dsa.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let papersText = null;
  try {
    papersText = await readJson(join(contentDir, 'papers-text.json'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const postFiles = (await readdir(join(contentDir, 'posts'))).filter((file) => file.endsWith('.html'));

  const rawPosts = [];
  for (const file of postFiles) {
    const raw = await readFile(join(contentDir, 'posts', file), 'utf8');
    const match = raw.match(/^\s*<!--meta\s*([\s\S]*?)-->\s*/);
    if (!match) throw new Error(`No front matter found in ${file}`);
    let meta;
    try {
      meta = JSON.parse(match[1]);
    } catch (error) {
      throw new Error(`Invalid JSON front matter in ${file}: ${error.message}`);
    }
    const body = raw.slice(match[0].length);
    const text = stripTags(body);
    const slug = meta.slug || file.replace(/\.html$/, '');
    rawPosts.push({
      ...meta,
      slug,
      date: formatDate(meta.date),
      updated: meta.updated ? formatDate(meta.updated) : '',
      path: `/posts/${slug}.html`,
      body,
      text,
      words: text.replace(/\s/g, '').length,
      reading: Number(meta.reading) || estimateReading(text),
      excerpt: meta.excerpt || (text.slice(0, 120) + '…'),
      views: meta.views || '—',
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      tagInfos: []
    });
  }

  const posts = rawPosts.sort((a, b) => b.date.localeCompare(a.date));

  /* categories */
  const categoryMap = new Map();
  posts.forEach((post) => {
    if (!categoryMap.has(post.category)) {
      categoryMap.set(post.category, { name: post.category, posts: [], color: '#f79533' });
    }
    categoryMap.get(post.category).posts.push(post);
  });
  const categories = [...categoryMap.values()]
    .sort((a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name, 'zh'));
  categories.forEach((category, index) => {
    category.id = `cat-${index}`;
    category.color = CATEGORY_COLORS[index % CATEGORY_COLORS.length];
    category.posts.forEach((post) => {
      post.categoryId = category.id;
      post.categoryColor = category.color;
    });
  });

  /* tags */
  const tagMap = new Map();
  posts.forEach((post) => {
    post.tags.forEach((tag) => {
      if (!tagMap.has(tag)) tagMap.set(tag, { name: tag, count: 0, posts: [] });
      const info = tagMap.get(tag);
      info.count++;
      info.posts.push(post);
    });
  });
  const tags = [...tagMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
  tags.forEach((tag, index) => {
    tag.id = `tag-${index}`;
    tag.posts.forEach((post) => post.tagInfos.push(tag));
  });
  posts.forEach((post) => {
    const processed = processBody(post.body, post.slug);
    post.toc = processed.toc;
    post.body = processed.body;
  });

  const totalWords = posts.reduce((sum, post) => sum + post.words, 0);
  const totalReading = posts.reduce((sum, post) => sum + post.reading, 0);
  const stats = {
    posts: posts.length,
    categories: categories.length,
    tags: tags.length,
    words: totalWords,
    reading: totalReading,
    vocabulary: wordList.length,
    papers: papers.length,
    vocabularyDays: new Set(wordList.flatMap((item) => (item.tags || []).filter((tag) => /^DAY/i.test(tag)))).size,
    wordsLabel: totalWords >= 1000 ? (totalWords / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(totalWords),
    timeLabel: totalReading >= 60
      ? `${Math.floor(totalReading / 60)} 小时 ${totalReading % 60} 分`
      : `${totalReading} 分钟`
  };
  site.stats = stats;

  await clean(outDir);
  await ensureDir(outDir);
  await cp(join(themeDir, 'assets'), join(outDir, 'assets'), { recursive: true });
  try {
    await cp(join(contentDir, 'paper-boxes'), join(outDir, 'paper-boxes'), { recursive: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await cp(join(root, 'vendor', 'live2d'), join(outDir, 'vendor', 'live2d'), { recursive: true });
  await cp(join(root, 'live2d'), join(outDir, 'live2d'), { recursive: true });
  await removeSourceMaps(join(outDir, 'vendor'));

  const totalPages = Math.max(1, Math.ceil(posts.length / PAGE_SIZE));
  for (let page = 1; page <= totalPages; page++) {
    const slice = posts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    await writePage(pageFile(page), renderHome(slice, page, totalPages, site, stats));
  }

  for (const post of posts) {
    await writePage(`posts/${post.slug}.html`, renderPostPage(post, { posts, site, stats }));
  }

  await writePage('archives.html', renderArchives(posts, site, stats));
  await writePage('categories.html', renderCategories(categories, site, stats));
  await writePage('tags.html', renderTags(tags, posts, site, stats));
  await writePage('words.html', renderWords(site, stats, wordList));
  await writePage('papers.html', renderPapers(papers, site, stats));
  await writePage('paper.html', renderPaperReader(site, stats));
  await writeFile(join(outDir, 'dsa.json'), JSON.stringify(dsa), 'utf8');
  if (papersText) {
    await writeFile(join(outDir, 'papers-text.json'), JSON.stringify(papersText), 'utf8');
  }
  await writePage('learn.html', renderLearn(site, stats));
  await writePage('visual.html', renderVisual(site, stats));
  await writePage('practice.html', renderPractice(site, stats));
  await writePage('notes.html', renderNotes(site, stats));
  await writeFile(join(outDir, 'transfer.html'), renderTransfer(site), 'utf8');
  await writeFile(join(outDir, 'hub.html'), renderHub(site), 'utf8');
  await writeFile(join(outDir, 'demo.html'), renderDemo(), 'utf8');
  const labData = JSON.parse(await readFile(join(contentDir, 'lab', '2009-2.json'), 'utf8'));
  await writePage('lab.html', renderLab(labData));
  await writeFile(join(outDir, 'agent.html'), renderAgent(), 'utf8');
  await writePage('admin.html', renderAdmin(site, stats));
  await writePage('about.html', await renderAbout(site, stats));
  await writePage('404.html', render404(site, stats));

  await writeFile(join(outDir, 'words.json'), JSON.stringify(wordList), 'utf8');

  const searchIndex = posts.map((post) => ({
    title: post.title,
    url: post.path,
    date: post.date,
    category: post.category,
    tags: post.tags,
    excerpt: post.excerpt,
    content: post.text.slice(0, 1600)
  }));
  await writeFile(join(outDir, 'search.json'), JSON.stringify(searchIndex), 'utf8');
  await writeFile(join(outDir, 'atom.xml'), renderAtom(posts, site), 'utf8');

  const sitemapPages = ['/', ...Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) => `/page/${i + 2}/`), ...posts.map((post) => post.path), '/archives.html', '/categories.html', '/tags.html', '/words.html', '/papers.html', '/learn.html', '/visual.html', '/practice.html', '/notes.html', '/transfer.html', '/hub.html', '/about.html'];
  await writeFile(join(outDir, 'sitemap.xml'), renderSitemap(site, sitemapPages), 'utf8');
  await writeFile(join(outDir, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${site.url}/sitemap.xml\n`, 'utf8');
  await writeFile(join(outDir, '.nojekyll'), '', 'utf8');

  console.log('');
  console.log('  晚风小筑 · build complete');
  console.log(`  ${posts.length} posts / ${categories.length} categories / ${tags.length} tags / ${wordList.length} vocabulary words / ${papers.length} paper sets`);
  console.log(`  ${totalPages} home page(s), ${stats.wordsLabel} words`);
  console.log(`  output: ${relative(process.cwd(), outDir) || outDir}`);
  console.log('');
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
