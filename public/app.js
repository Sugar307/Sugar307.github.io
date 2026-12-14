(function () {
  'use strict';

  const DATA = window.KAIJI_DATA;
  const app = document.getElementById('app');

  if (!DATA || !Array.isArray(DATA.stories) || !DATA.stories.length) {
    app.innerHTML = '<p class="detail-empty">数据加载失败，请刷新页面重试。</p>';
    return;
  }

  const STORIES = DATA.stories;
  const ENDINGS = DATA.endings;
  const THEORY = DATA.theory;
  const SKELETON = DATA.deltaSkeleton;
  const AXIS_NAMES = ['内容', '到达', '收益'];
  const ACTS = [
    '第一幕 · 立项',
    '第一幕 · 立项',
    '第一幕 · 立项',
    '第二幕 · 制作',
    '第二幕 · 制作',
    '第二幕 · 制作',
    '第三幕 · 发行',
    '第三幕 · 发行',
    '第三幕 · 发行',
    '第四幕 · 分账'
  ];
  const AXIS_MAX = [0, 1, 2].map(function (axis) {
    return SKELETON.reduce(function (sum, options) {
      return sum + Math.max.apply(null, options.map(function (o) { return o[axis]; }));
    }, 0);
  });

  const state = {
    phase: 'intro',
    title: '',
    aiIdea: '',
    aiMode: location.protocol === 'file:' ? 'file' : 'checking',
    aiLoading: false,
    aiError: '',
    aiReqId: 0,
    selected: null,
    story: null,
    questions: [],
    idx: 0,
    scores: { c: 0, r: 0, m: 0 },
    chosen: [],
    answered: false,
    endingKey: null
  };

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ESC_MAP[ch];
    });
  }

  function makeContext() {
    return Object.assign({ title: state.title }, state.story || {});
  }

  // 模板替换 + HTML 转义：{title} / {hero} / {detail} 等
  function fill(text, ctx) {
    const context = ctx || makeContext();
    const escapedSource = esc(String(text == null ? '' : text));
    return escapedSource.replace(/\{(\w+)\}/g, function (_, key) {
      const value = context[key];
      return value == null ? '' : esc(String(value));
    });
  }

  function getSelectedStory() {
    if (!state.selected) return null;
    if (state.selected.type === 'ai') return state.selected.pack;
    return STORIES.find(function (s) { return s.key === state.selected.key; }) || null;
  }

  function isBuiltinSelected(key) {
    return Boolean(state.selected && state.selected.type === 'builtin' && state.selected.key === key);
  }

  function clampScore(score, axis) {
    const max = AXIS_MAX[axis] || 1;
    return Math.max(0, Math.min(100, (score / max) * 100));
  }

  function metersHtml() {
    return AXIS_NAMES.map(function (name, i) {
      const key = ['c', 'r', 'm'][i];
      const pct = clampScore(state.scores[key], i).toFixed(1);
      return '<div class="meter-row">' +
        '<span class="meter-name">' + name + '</span>' +
        '<span class="meter-track"><span class="meter-fill" style="width:' + pct + '%"></span></span>' +
        '</div>';
    }).join('');
  }

  function statsHtml() {
    return ['c', 'r', 'm'].map(function (key, i) {
      return '<div class="stat">' +
        '<span class="stat-value">' + state.scores[key] + '</span>' +
        '<span class="stat-label">' + AXIS_NAMES[i] + '</span>' +
        '</div>';
    }).join('');
  }

  function aiStatusText() {
    if (location.protocol === 'file:') {
      return '当前是本地文件打开方式：AI 定制需要启动网站服务；10 个内置故事可以离线玩。';
    }
    if (state.aiLoading) {
      return 'AI 正在写故事，通常需要 10—30 秒，请稍等。';
    }
    if (state.aiMode === 'ready') {
      return 'AI 定制已就绪：输入片名和一句想法，让 AI 生成完整故事包和 10 道专属选择。';
    }
    if (state.aiMode === 'unconfigured') {
      return 'AI 定制未配置：服务端还没有填入 DeepSeek API Key；10 个内置故事可以直接玩。';
    }
    if (state.aiMode === 'offline') {
      return '暂时连不上 AI 服务；10 个内置故事仍可正常游玩。';
    }
    return '正在检查 AI 定制是否可用…';
  }

  function aiStatusClass() {
    if (state.aiMode === 'ready') return 'ai-status ok';
    if (state.aiMode === 'unconfigured' || state.aiMode === 'offline') return 'ai-status warn';
    return 'ai-status';
  }

  function updateAIStatusDom() {
    const el = document.getElementById('aiStatus');
    if (!el) return;
    el.textContent = aiStatusText();
    el.className = aiStatusClass();
  }

  function checkHealth() {
    if (location.protocol === 'file:') {
      state.aiMode = 'file';
      updateAIStatusDom();
      return;
    }
    fetch('/api/health', { headers: { 'Accept': 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('health failed');
        return res.json();
      })
      .then(function (data) {
        state.aiMode = data && data.aiConfigured ? 'ready' : 'unconfigured';
        updateAIStatusDom();
      })
      .catch(function () {
        state.aiMode = 'offline';
        updateAIStatusDom();
      });
  }

  function renderIntro() {
    const selected = getSelectedStory();
    const titleDisabled = state.aiLoading ? ' disabled' : '';
    const cardsHtml = STORIES.map(function (s) {
      const selectedClass = isBuiltinSelected(s.key) ? ' selected' : '';
      return '<button class="story-card' + selectedClass + '" data-key="' + esc(s.key) + '" type="button"' + titleDisabled + '>' +
        '<span class="story-card-top">' +
          '<span class="story-label">' + esc(s.label) + '</span>' +
          '<span class="story-genre">' + esc(s.genre) + '</span>' +
        '</span>' +
        '<span class="story-hook">' + esc(s.hook) + '</span>' +
      '</button>';
    }).join('');

    let detailHtml;
    if (!selected) {
      detailHtml = '<div class="detail-empty">选一个故事，或让 AI 根据片名写一个。</div>';
    } else {
      const isAI = state.selected.type === 'ai';
      const headTitle = isAI ? '《' + esc(state.title) + '》' : esc(selected.label);
      const kicker = isAI ? 'AI 定制故事' : '已选故事';
      const startDisabled = (state.title.trim() && !state.aiLoading) ? '' : ' disabled';
      const hint = state.title.trim()
        ? (isAI ? 'AI 已生成 10 道专属选择；改片名会清除这份 AI 故事。' : '片名可以自己起；人物、场景和 10 道题会随这个故事变化。')
        : '先在上面填一个片名。';

      detailHtml = '<div class="story-detail">' +
        '<div class="detail-head">' +
          '<span class="detail-kicker">' + kicker + '</span>' +
          '<h3>' + headTitle + '</h3>' +
          (isAI ? '<span class="ai-badge">✨ 10 道专属题已生成</span>' : '') +
          '<span class="tag">' + esc(selected.genre || '原创') + '</span>' +
        '</div>' +
        '<p class="detail-synopsis">' + esc(selected.synopsis || '') + '</p>' +
        '<div class="detail-tags">' +
          '<span class="tag">主角：' + esc(selected.hero || '未设定') + '</span>' +
          '<span class="tag">关键场景：' + esc(selected.scene || '未设定') + '</span>' +
          '<span class="tag">发生地：' + esc(selected.place || '未设定') + '</span>' +
          '<span class="tag">相关人群：' + esc(selected.community || '未设定') + '</span>' +
          (selected.detail ? '<span class="tag">关键细节：' + esc(selected.detail) + '</span>' : '') +
        '</div>' +
        '<p class="detail-stakes">为什么值得拍：' + esc(selected.stakes || '') + '</p>' +
        '<div class="detail-actions">' +
          '<button id="startBtn" class="primary-btn" type="button"' + startDisabled + '>' + (isAI ? '用这个故事开拍' : '开拍') + ' →</button>' +
          (isAI ? '<button id="regenBtn" class="ghost-btn" type="button"' + titleDisabled + '>重新生成</button>' : '') +
          '<span class="detail-hint">' + esc(hint) + '</span>' +
        '</div>' +
      '</div>';
    }

    app.innerHTML = '<section class="screen intro">' +
      '<p class="eyebrow">课堂互动 · 模块三</p>' +
      '<h1 class="intro-title">开机</h1>' +
      '<p class="intro-sub">你要拍一部电影。起个片名，选一个故事（或让 AI 按片名写一个），然后面对十次选择——每一次，市场都会告诉你“这样才卖得动”。</p>' +
      '<label class="field-label" for="titleInput">片名</label>' +
      '<input id="titleInput" class="title-input" maxlength="40" placeholder="给你的片子起个名字" value="' + esc(state.title) + '" autocomplete="off"' + titleDisabled + '>' +
      '<div class="ai-panel">' +
        '<div class="ai-row">' +
          '<input id="ideaInput" class="idea-input" maxlength="200" placeholder="一句想法（可选）：比如“一个修表匠和一座不肯走的钟”" value="' + esc(state.aiIdea) + '" autocomplete="off"' + titleDisabled + '>' +
          '<button id="aiBtn" class="ai-btn" type="button"' + titleDisabled + '>' + (state.aiLoading ? 'AI 正在写故事…' : '✨ 按片名 AI 定制故事') + '</button>' +
        '</div>' +
        '<p id="aiStatus" class="' + aiStatusClass() + '">' + esc(aiStatusText()) + '</p>' +
        (state.aiError ? '<div class="ai-error" role="alert">' + esc(state.aiError) + '</div>' : '') +
      '</div>' +
      '<div class="story-section">' +
        '<div class="section-head"><h2>故事讲什么？</h2><span>10 个内置故事 · 每个 10 道专属选择</span></div>' +
        '<div class="story-grid" id="storyGrid">' + cardsHtml + '</div>' +
        detailHtml +
      '</div>' +
    '</section>';

    bindIntro();
  }

  function syncIntroState() {
    const title = state.title.trim();
    const aiBtn = document.getElementById('aiBtn');
    const startBtn = document.getElementById('startBtn');
    if (aiBtn) aiBtn.disabled = state.aiLoading || !title;
    if (startBtn) startBtn.disabled = !title || state.aiLoading;
  }

  function onTitleInput() {
    const input = document.getElementById('titleInput');
    if (!input) return;
    state.title = input.value;

    // AI 故事是按某个片名生成的；片名改了，旧故事就不再用。
    if (state.selected && state.selected.type === 'ai' && state.selected.pack.title !== state.title.trim()) {
      state.selected = null;
      state.aiError = '';
      renderIntro();
      const again = document.getElementById('titleInput');
      if (again) {
        again.focus();
        const pos = again.value.length;
        try { again.setSelectionRange(pos, pos); } catch (_) {}
      }
      return;
    }
    syncIntroState();
  }

  function selectBuiltin(key) {
    if (state.aiLoading) return;
    state.selected = { type: 'builtin', key: key };
    state.aiError = '';
    renderIntro();
    const detail = document.querySelector('.story-detail');
    if (detail && detail.scrollIntoView) {
      try { detail.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { detail.scrollIntoView(); }
    }
  }

  function isValidPack(pack) {
    return Boolean(
      pack &&
      typeof pack === 'object' &&
      pack.title &&
      typeof pack.title === 'string' &&
      pack.synopsis &&
      pack.hero &&
      Array.isArray(pack.questions) &&
      pack.questions.length === 10 &&
      pack.questions.every(function (q) {
        return q && typeof q.text === 'string' && Array.isArray(q.options) && q.options.length === 3 &&
          q.options.every(function (o) { return o && typeof o.label === 'string' && typeof o.result === 'string'; });
      })
    );
  }

  async function handleAI(force) {
    if (state.aiLoading) return;
    const title = state.title.trim();
    if (!title) {
      state.aiError = '先给片子起个名字，AI 才能按片名写故事。';
      renderIntro();
      return;
    }
    if (location.protocol === 'file:') {
      state.aiError = 'AI 定制需要启动网站服务，不是直接双击网页。可以用 npm start 或在线地址打开。';
      state.aiMode = 'file';
      renderIntro();
      return;
    }
    if (state.aiMode === 'unconfigured') {
      state.aiError = 'AI 定制还没有配置 DeepSeek API Key。可以先选一个内置故事；配置好 Key 后刷新页面即可。';
      renderIntro();
      return;
    }
    if (state.aiMode === 'offline') {
      state.aiError = '现在连不上网站服务。请确认本地服务已启动，或刷新在线页面后重试。';
      renderIntro();
      return;
    }

    const reqId = ++state.aiReqId;
    state.aiLoading = true;
    state.aiError = '';
    renderIntro();

    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 195000);

    try {
      const res = await fetch('/api/generate-story', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ title: title, idea: state.aiIdea.trim(), force: Boolean(force) }),
        signal: controller.signal
      });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      if (reqId !== state.aiReqId) return;
      if (!res.ok) {
        throw new Error((data && data.message) || 'AI 写故事失败，请稍后重试。');
      }
      if (!isValidPack(data)) {
        throw new Error('AI 返回的故事格式不完整，请重试。');
      }
      state.aiLoading = false;
      state.aiMode = 'ready';
      state.selected = { type: 'ai', pack: data };
      state.aiError = '';
      renderIntro();
      const detail = document.querySelector('.story-detail');
      if (detail && detail.scrollIntoView) {
        try { detail.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { detail.scrollIntoView(); }
      }
    } catch (err) {
      if (reqId !== state.aiReqId) return;
      state.aiLoading = false;
      if (err && err.name === 'AbortError') {
        state.aiError = 'AI 写故事等太久了，请稍后重试。';
      } else {
        state.aiError = (err && err.message) || 'AI 写故事失败，请稍后重试。';
      }
      renderIntro();
    } finally {
      clearTimeout(timer);
    }
  }

  function bindIntro() {
    const titleInput = document.getElementById('titleInput');
    const ideaInput = document.getElementById('ideaInput');
    const aiBtn = document.getElementById('aiBtn');
    const startBtn = document.getElementById('startBtn');
    const regenBtn = document.getElementById('regenBtn');

    if (titleInput) titleInput.addEventListener('input', onTitleInput);
    if (ideaInput) {
      ideaInput.addEventListener('input', function () {
        state.aiIdea = ideaInput.value;
      });
    }
    if (aiBtn) aiBtn.addEventListener('click', function () { handleAI(false); });
    if (regenBtn) regenBtn.addEventListener('click', function () { handleAI(true); });
    if (startBtn) startBtn.addEventListener('click', startGame);

    const cards = app.querySelectorAll('.story-card');
    cards.forEach(function (card) {
      card.addEventListener('click', function () {
        selectBuiltin(card.getAttribute('data-key'));
      });
    });

    syncIntroState();
  }

  function startGame() {
    const title = state.title.trim();
    if (!title) {
      state.aiError = '先给片子起个名字，再开拍。';
      renderIntro();
      return;
    }
    if (state.selected && state.selected.type === 'ai' && state.selected.pack.title !== title) {
      state.selected = null;
      state.aiError = '片名改了，AI 故事需要重新生成。';
      renderIntro();
      return;
    }
    const story = getSelectedStory();
    if (!story) return;
    if (!Array.isArray(story.questions) || story.questions.length !== 10) {
      state.aiError = '这个故事缺少完整的 10 道题，请换一个故事或重新生成。';
      renderIntro();
      return;
    }
    state.title = title;
    state.story = story;
    state.questions = story.questions;
    state.idx = 0;
    state.scores = { c: 0, r: 0, m: 0 };
    state.chosen = [];
    state.answered = false;
    state.endingKey = null;
    state.phase = 'scene';
    renderScene();
    scrollTop();
  }

  function renderScene() {
    const q = state.questions[state.idx];
    if (!q) return;
    const ctx = makeContext();
    const total = state.questions.length;
    const pct = Math.round(((state.idx + 1) / total) * 100);
    const answer = state.answered ? state.chosen[state.idx] : null;

    const optionsHtml = q.options.map(function (opt, i) {
      const selected = answer && answer.opt === i;
      return '<button class="option' + (selected ? ' selected' : '') + '" data-opt="' + i + '" type="button"' + (state.answered ? ' disabled' : '') + '>' +
        '<span class="option-key">' + 'ABC'[i] + '</span>' +
        '<span class="option-label">' + fill(opt.label, ctx) + '</span>' +
      '</button>';
    }).join('');

    let resultHtml = '';
    if (answer) {
      const opt = q.options[answer.opt];
      resultHtml = '<div class="result-panel" role="status"><div class="result-kicker">后果</div>' +
        '<div class="result-text">' + fill(opt.result, ctx) + '</div></div>';
    }

    const isAI = state.story && state.story.source === 'ai';
    const isLast = state.idx === total - 1;

    app.innerHTML = '<section class="screen scene">' +
      '<div class="scene-top">' +
        '<span class="act-label">' + ACTS[state.idx] + '</span>' +
        '<div class="progress"><span>第 ' + (state.idx + 1) + ' / ' + total + ' 幕</span>' +
          '<span class="progress-track"><span class="progress-fill" style="width:' + pct + '%"></span></span>' +
        '</div>' +
      '</div>' +
      '<div class="dossier">' +
        '<div class="dossier-film">' +
          '<span class="dossier-kicker">我的电影</span>' +
          '<strong>《' + esc(state.title) + '》</strong>' +
          '<span class="dossier-story">' + esc(state.story.label) + ' · ' + esc(state.story.genre) + '</span>' +
        '</div>' +
        '<div class="meters">' + metersHtml() + '</div>' +
      '</div>' +
      (isAI ? '<p class="story-note">你的故事：' + fill(state.story.hook, ctx) + '</p>' : '') +
      '<p class="scene-text">' + fill(q.text, ctx) + '</p>' +
      '<div class="options" id="options">' + optionsHtml + '</div>' +
      resultHtml +
      '<div class="scene-actions">' +
        '<span class="key-hint">' + (state.answered ? '按 Enter 或点击按钮继续' : '按 A / B / C 或 1 / 2 / 3 选择') + '</span>' +
        (state.answered ? '<button id="nextBtn" class="primary-btn" type="button">' + (isLast ? '看结局' : '下一幕') + ' →</button>' : '') +
      '</div>' +
    '</section>';

    bindScene();
  }

  function chooseOption(optIndex) {
    if (state.answered) return;
    const q = state.questions[state.idx];
    const opt = q && q.options[optIndex];
    const delta = SKELETON[state.idx] && SKELETON[state.idx][optIndex];
    if (!opt || !delta) return;
    state.scores.c += delta[0];
    state.scores.r += delta[1];
    state.scores.m += delta[2];
    state.chosen[state.idx] = { opt: optIndex, delta: delta };
    state.answered = true;
    renderScene();
  }

  function getEndingKey() {
    const c = state.scores.c;
    const r = state.scores.r;
    const m = state.scores.m;
    if (c >= 5 && r >= 5 && m >= 5) return 'good';
    if (c >= 5 && r >= 5) return 'once';
    if (c >= 5) return 'unseen';
    if (m >= 5) return 'boxoffice';
    return 'hollow';
  }

  function nextScene() {
    if (!state.answered) return;
    if (state.idx >= state.questions.length - 1) {
      state.endingKey = getEndingKey();
      state.phase = 'ending';
      renderEnding();
      scrollTop();
      return;
    }
    state.idx += 1;
    state.answered = false;
    renderScene();
    scrollTop();
  }

  function bindScene() {
    const options = app.querySelectorAll('.option');
    options.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const i = Number(btn.getAttribute('data-opt'));
        chooseOption(i);
      });
    });
    const nextBtn = document.getElementById('nextBtn');
    if (nextBtn) nextBtn.addEventListener('click', nextScene);
  }

  function renderEnding() {
    const ending = ENDINGS[state.endingKey] || ENDINGS.hollow;
    const ctx = makeContext();

    app.innerHTML = '<section class="screen ending">' +
      '<p class="eyebrow">结局</p>' +
      '<h2 class="ending-title">' + esc(ending.title) + '</h2>' +
      '<div class="ending-film">《' + esc(state.title) + '》 · ' + esc(state.story.label) + '</div>' +
      '<p class="ending-summary">' + fill(ending.summary, ctx) + '</p>' +
      '<div class="ending-meters">' + statsHtml() + '</div>' +
      '<p class="ending-note">内容、到达、收益，不一定要彼此牺牲——但每一步，都得有人做选择。</p>' +
      '<div class="ending-actions">' +
        '<button id="toReview" class="primary-btn" type="button">看看讲评 →</button>' +
        '<button id="restartBtn" class="ghost-btn" type="button">再拍一部</button>' +
      '</div>' +
      '<div class="ending-hint">按 Enter 进入讲评</div>' +
    '</section>';

    const toReview = document.getElementById('toReview');
    if (toReview) toReview.addEventListener('click', goReview);
    const restartBtn = document.getElementById('restartBtn');
    if (restartBtn) restartBtn.addEventListener('click', restart);
  }

  function goReview() {
    state.phase = 'review';
    renderReview();
    scrollTop();
  }

  function axisBadges(delta) {
    return delta.map(function (v, i) {
      const sign = v > 0 ? '+' : '';
      return '<span class="axis-chip">' + AXIS_NAMES[i] + ' ' + sign + v + '</span>';
    }).join('');
  }

  function reviewPathHtml() {
    const ctx = makeContext();
    return state.questions.map(function (q, i) {
      const rec = state.chosen[i];
      if (!rec) return '';
      const opt = q.options[rec.opt];
      if (!opt) return '';
      return '<li class="path-item">' +
        '<div class="path-act">第 ' + (i + 1) + ' 步 · ' + ACTS[i] + '</div>' +
        '<div class="path-label">' + fill(opt.label, ctx) + '</div>' +
        '<div class="path-result">' + fill(opt.result, ctx) + '</div>' +
        '<div class="axis-chips">' + axisBadges(rec.delta || SKELETON[i][rec.opt]) + '</div>' +
      '</li>';
    }).join('');
  }

  function renderReview() {
    const endingKey = state.endingKey || getEndingKey();
    const ending = ENDINGS[endingKey] || ENDINGS.hollow;
    const reading = THEORY.endingReadings[endingKey] || '';
    const ctx = makeContext();

    const quotesHtml = THEORY.quotes.map(function (q) {
      return '<figure class="quote-card">' +
        '<blockquote>“' + esc(q.text) + '”</blockquote>' +
        '<figcaption>——' + esc(q.source) + '</figcaption>' +
      '</figure>';
    }).join('');

    const mapHtml = THEORY.axes.map(function (a) {
      return '<article class="axis-card">' +
        '<h4>' + esc(a.name) + '</h4>' +
        '<p class="axis-game">游戏里：' + esc(a.game) + '</p>' +
        '<p class="axis-theory">理论上：' + esc(a.theory) + '</p>' +
        '<p class="axis-detail">' + esc(a.detail) + '</p>' +
      '</article>';
    }).join('');

    const questionsHtml = THEORY.threeQuestions.map(function (q) {
      return '<li>' + esc(q) + '</li>';
    }).join('');

    const scoreChips = ['c', 'r', 'm'].map(function (key, i) {
      return '<span class="score-chip">' + AXIS_NAMES[i] + ' <b>' + state.scores[key] + '</b></span>';
    }).join('');

    app.innerHTML = '<section class="screen review">' +
      '<p class="eyebrow">讲评</p>' +
      '<h2 class="review-title">把镜头转回来</h2>' +
      '<div class="outcome-card">' +
        '<div class="outcome-top"><span class="eyebrow">你这一局</span><span class="outcome-film">《' + esc(state.title) + '》 · ' + esc(state.story.label) + '</span></div>' +
        '<h3 class="outcome-title">' + esc(ending.title) + '</h3>' +
        '<div class="score-chips">' + scoreChips + '</div>' +
        '<p class="outcome-reading">' + esc(reading) + '</p>' +
        '<p class="outcome-stakes">这部片子想留下的：' + esc(state.story.stakes || '') + '</p>' +
      '</div>' +
      '<h3 class="review-h">先回到两段原文</h3>' +
      '<div class="quote-grid">' + quotesHtml + '</div>' +
      '<h3 class="review-h">把游戏里的三条线，放回理论</h3>' +
      '<div class="map-grid">' + mapHtml + '</div>' +
      '<p class="theory-line">' + esc(THEORY.bridge) + '</p>' +
      '<div class="history-box"><div class="history-label">连接前两个模块</div>' + esc(THEORY.history) + '</div>' +
      '<h3 class="review-h">用三个问题复盘</h3>' +
      '<ol class="three-questions">' + questionsHtml + '</ol>' +
      '<div class="review-extension">' +
        (THEORY.extension ? '<p>' + esc(THEORY.extension) + '</p>' : '') +
        (THEORY.extensionNote ? '<p class="review-extension-note">' + esc(THEORY.extensionNote) + '</p>' : '') +
      '</div>' +
      '<details class="path-details"><summary>你走的十步</summary><ol class="path-list">' + reviewPathHtml() + '</ol></details>' +
      '<div class="conclusion-card">' +
        '<p class="conclusion-q">电影行业发展起来以后，怎样才算群众的文化生活也发展了？</p>' +
        '<p class="conclusion-a">' + esc(THEORY.conclusion) + '</p>' +
      '</div>' +
      '<p class="next-line">' + esc(THEORY.nextModule) + '</p>' +
      '<div class="actions"><button id="restartBtn" class="primary-btn" type="button">再拍一部</button></div>' +
    '</section>';

    const restartBtn = document.getElementById('restartBtn');
    if (restartBtn) restartBtn.addEventListener('click', restart);
  }

  function restart() {
    state.phase = 'intro';
    state.idx = 0;
    state.scores = { c: 0, r: 0, m: 0 };
    state.chosen = [];
    state.answered = false;
    state.endingKey = null;
    state.story = null;
    state.questions = [];
    state.aiError = '';
    renderIntro();
    scrollTop();
  }

  function scrollTop() {
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (_) { window.scrollTo(0, 0); }
  }

  document.addEventListener('keydown', function (e) {
    const tag = e.target && e.target.tagName ? e.target.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const onButton = e.target && e.target.closest && e.target.closest('button');
    const isEnterOrSpace = e.key === 'Enter' || e.key === ' ';

    if (state.phase === 'scene') {
      if (!state.answered) {
        const k = String(e.key).toLowerCase();
        let idx = -1;
        if (k === 'a' || k === '1') idx = 0;
        else if (k === 'b' || k === '2') idx = 1;
        else if (k === 'c' || k === '3') idx = 2;
        if (idx >= 0) {
          e.preventDefault();
          chooseOption(idx);
        }
      } else if (isEnterOrSpace) {
        if (onButton) return;
        e.preventDefault();
        nextScene();
      }
    } else if (state.phase === 'ending') {
      if (e.key === 'Enter') {
        if (onButton) return;
        e.preventDefault();
        goReview();
      }
    }
  });

  // 全屏
  const fullscreenBtn = document.getElementById('fullscreenBtn');
  function updateFullscreenBtn() {
    if (!fullscreenBtn) return;
    fullscreenBtn.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
  }
  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', function () {
      const el = document.documentElement;
      if (!document.fullscreenElement) {
        if (el.requestFullscreen) {
          const p = el.requestFullscreen();
          if (p && p.catch) p.catch(function () {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    });
    document.addEventListener('fullscreenchange', updateFullscreenBtn);
  }

  renderIntro();
  checkHealth();
})();
