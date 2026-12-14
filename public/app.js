(function () {
  'use strict';

  const DATA = window.KAIJI_DATA;
  const app = document.getElementById('app');
  const STATIC_MODE = Boolean(window.KAIJI_STATIC_MODE);

  if (!DATA || !Array.isArray(DATA.stories) || !DATA.stories.length) {
    app.innerHTML = '<p class="detail-empty">数据加载失败，请刷新页面重试。</p>';
    return;
  }

  const STORIES = DATA.stories;
  const ENDINGS = DATA.endings;
  const THEORY = DATA.theory;
  const SKELETON = DATA.deltaSkeleton;
  const AXIS_NAMES = ['内容', '曝光度', '收益'];
  const AXIS_TIPS = ['作品本身好不好', '有多少人能进影院、看得起', '片子能不能继续拍下去'];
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
    mode: 'preset',
    title: '',
    custom: {
      genre: '',
      hero: '',
      hero2: '',
      place: '',
      tone: '',
      detail: '',
      idea: ''
    },
    qFeedback: '',
    qError: '',
    qLoading: false,
    qRegenId: 0,
    qNotice: '',
    overallFeedback: '',
    storyFeedback: '',
    questionsLoading: false,
    questionsError: '',
    aiSnapshot: null,
    aiMode: STATIC_MODE ? 'static' : (location.protocol === 'file:' ? 'file' : 'checking'),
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
    if (state.mode === 'custom') {
      return state.selected.type === 'ai' ? state.selected.pack : null;
    }
    if (state.selected.type === 'builtin') {
      return STORIES.find(function (s) { return s.key === state.selected.key; }) || null;
    }
    return null;
  }

  function isBuiltinSelected(key) {
    return Boolean(
      state.mode === 'preset' &&
      state.selected &&
      state.selected.type === 'builtin' &&
      state.selected.key === key
    );
  }

  function customSnapshot() {
    return JSON.stringify({
      title: state.title.trim(),
      genre: state.custom.genre,
      hero: state.custom.hero,
      hero2: state.custom.hero2,
      place: state.custom.place,
      tone: state.custom.tone,
      detail: state.custom.detail,
      idea: state.custom.idea
    });
  }

  function isAIDirty() {
    return Boolean(
      state.selected &&
      state.selected.type === 'ai' &&
      state.aiSnapshot &&
      customSnapshot() !== state.aiSnapshot
    );
  }

  function clampScore(score, axis) {
    const max = AXIS_MAX[axis] || 1;
    return Math.max(0, Math.min(100, (score / max) * 100));
  }

  function metersHtml() {
    return AXIS_NAMES.map(function (name, i) {
      const key = ['c', 'r', 'm'][i];
      const pct = clampScore(state.scores[key], i).toFixed(1);
      return '<div class="meter-row" title="' + esc(AXIS_TIPS[i]) + '">' +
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
    if (STATIC_MODE) {
      return 'GitHub Pages 静态版：10 个内置故事可以直接玩；AI 定制需要带服务器的版本。';
    }
    if (location.protocol === 'file:') {
      return '当前是本地文件打开方式：AI 定制需要启动网站服务；10 个内置故事可以离线玩。';
    }
    if (state.aiLoading) {
      return 'AI 正在写故事，通常需要 10—30 秒，请稍等。';
    }
    if (state.questionsLoading) {
      return 'AI 正在根据已确定的故事生成 10 道题，请稍等。';
    }
    if (state.aiMode === 'ready') {
      return 'AI 定制已就绪：先生成故事，可以反复提修改建议；故事满意后再出 10 道题。';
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
    if (state.aiMode === 'unconfigured' || state.aiMode === 'offline' || state.aiMode === 'static') return 'ai-status warn';
    return 'ai-status';
  }

  function updateAIStatusDom() {
    const el = document.getElementById('aiStatus');
    if (!el) return;
    el.textContent = aiStatusText();
    el.className = aiStatusClass();
  }

  function checkHealth() {
    if (STATIC_MODE) {
      state.aiMode = 'static';
      updateAIStatusDom();
      return;
    }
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

  function selectOptionsHtml(options, current) {
    return options.map(function (item) {
      const value = item[0];
      const label = item[1];
      return '<option value="' + esc(value) + '"' + (current === value ? ' selected' : '') + '>' + esc(label) + '</option>';
    }).join('');
  }

  function modeSwitchHtml() {
    const items = [
      { key: 'preset', title: '预设剧本', desc: '10 个现成故事，直接选一个' },
      { key: 'custom', title: '自己创造', desc: '填几个设定，让 AI 写一个专属故事' }
    ];
    const disabled = (state.aiLoading || state.questionsLoading) ? ' disabled' : '';
    return '<div class="mode-switch" role="tablist" aria-label="故事来源">' + items.map(function (item) {
      const active = state.mode === item.key;
      return '<button class="mode-tab' + (active ? ' active' : '') + '" data-mode="' + item.key + '" type="button" role="tab" aria-selected="' + (active ? 'true' : 'false') + '"' + disabled + '>' +
        '<span class="mode-title">' + esc(item.title) + '</span>' +
        '<span class="mode-desc">' + esc(item.desc) + '</span>' +
      '</button>';
    }).join('') + '</div>';
  }

  function customFormHtml() {
    const formBusy = state.aiLoading || state.questionsLoading;
    const disabled = formBusy ? ' disabled' : '';
    const genreOptions = [
      ['', '请选择（可留空）'],
      ['现实题材', '现实题材'],
      ['爱情', '爱情'],
      ['悬疑', '悬疑'],
      ['青春', '青春'],
      ['科幻', '科幻'],
      ['非遗 / 传统文化', '非遗 / 传统文化'],
      ['工业 / 年代', '工业 / 年代'],
      ['喜剧', '喜剧'],
      ['其他', '其他']
    ];
    const toneOptions = [
      ['', '请选择（可留空）'],
      ['温暖治愈', '温暖治愈：温柔、有希望'],
      ['轻松幽默', '轻松幽默：轻喜剧、有笑点'],
      ['紧张悬疑', '紧张悬疑：有谜团、有反转'],
      ['热血励志', '热血励志：有冲突、有成长'],
      ['冷峻现实', '冷峻现实：克制、不回避现实'],
      ['浪漫诗意', '浪漫诗意：抒情、有意境']
    ];
    const aiDisabled = (formBusy || !state.title.trim()) ? ' disabled' : '';
    return '<div class="custom-panel">' +
      '<div class="section-head"><h2>自己创造一个故事</h2><span>先写故事，故事可以反复修改；满意后再出 10 道题</span></div>' +
      '<div class="custom-grid">' +
        '<label class="custom-field"><span>故事类型</span><select id="customGenre" class="custom-control"' + disabled + '>' + selectOptionsHtml(genreOptions, state.custom.genre) + '</select></label>' +
        '<label class="custom-field"><span>故事基调</span><select id="customTone" class="custom-control"' + disabled + '>' + selectOptionsHtml(toneOptions, state.custom.tone) + '</select></label>' +
        '<label class="custom-field"><span>主角（姓名 / 身份）</span><input id="customHero" class="custom-control" maxlength="40" placeholder="比如：修表匠老周" value="' + esc(state.custom.hero) + '" autocomplete="off"' + disabled + '></label>' +
        '<label class="custom-field"><span>第二主角（姓名 / 身份）<em>可选</em></span><input id="customHero2" class="custom-control" maxlength="40" placeholder="比如：老周的女儿小满 / 常来修表的街坊" value="' + esc(state.custom.hero2) + '" autocomplete="off"' + disabled + '></label>' +
        '<label class="custom-field"><span>主要发生地</span><input id="customPlace" class="custom-control" maxlength="40" placeholder="比如：老城钟表铺" value="' + esc(state.custom.place) + '" autocomplete="off"' + disabled + '></label>' +
        '<label class="custom-field"><span>一句话想法 / 核心冲突</span><input id="ideaInput" class="custom-control" maxlength="200" placeholder="比如：一个修表匠和一座不肯走的钟" value="' + esc(state.custom.idea) + '" autocomplete="off"' + disabled + '></label>' +
        '<label class="custom-field full"><span>最想出现的一个细节或场景 <em>可选</em></span><input id="customDetail" class="custom-control" maxlength="80" placeholder="比如：一只停在三点十七分的旧怀表" value="' + esc(state.custom.detail) + '" autocomplete="off"' + disabled + '></label>' +
      '</div>' +
      '<div class="custom-actions">' +
        '<button id="aiBtn" class="ai-btn" type="button"' + aiDisabled + '>' + (state.aiLoading ? 'AI 正在写故事…' : '✨ 先生成故事') + '</button>' +
        '<span class="custom-hint">片名必填；其他设定可以留空，AI 会补全第二主角并自由发挥。</span>' +
      '</div>' +
      '<p id="aiStatus" class="' + aiStatusClass() + '">' + esc(aiStatusText()) + '</p>' +
      (state.aiError ? '<div class="ai-error" role="alert">' + esc(state.aiError) + '</div>' : '') +
    '</div>';
  }

  function detailHtml(selected) {
    if (!selected) {
      return state.mode === 'preset' ? '<div class="detail-empty">选一个故事，开始拍摄。</div>' : '';
    }
    const isAI = state.selected.type === 'ai';
    const dirty = isAI && isAIDirty();
    const titleReady = Boolean(state.title.trim());
    const hasQuestions = isAI && Array.isArray(selected.questions) && selected.questions.length === 10;
    const headTitle = isAI ? '《' + esc(state.title) + '》' : esc(selected.label);
    const kicker = isAI ? 'AI 定制故事' : '已选故事';
    const startDisabled = (!titleReady || state.aiLoading || state.questionsLoading || dirty || (isAI && !hasQuestions)) ? ' disabled' : '';
    let hint;
    if (!titleReady) {
      hint = '先在上面填一个片名。';
    } else if (state.aiLoading) {
      hint = 'AI 正在写故事，通常需要 10—30 秒…';
    } else if (dirty) {
      hint = '设定有改动，请先修改故事或重新写一个故事，再出题。';
    } else if (isAI && state.questionsLoading) {
      hint = 'AI 正在根据故事生成 10 道题…';
    } else if (isAI && !hasQuestions) {
      hint = '故事已就绪；先点“根据故事生成 10 道题”，再开拍。';
    } else if (isAI) {
      hint = '故事和 10 道题已就绪，可以开拍；故事改了需要重新出题。';
    } else {
      hint = '片名可以自己起；人物、场景和 10 道题会随这个故事变化。';
    }
    const storyBlock = selected.story
      ? '<div class="story-content"><div class="story-content-label">故事</div><p>' + esc(selected.story) + '</p></div>'
      : '';
    const head = '<div class="detail-head">' +
        '<span class="detail-kicker">' + kicker + '</span>' +
        '<h3>' + headTitle + '</h3>' +
        (isAI ? '<span class="ai-badge">✨ 故事可修改</span>' : '') +
        '<span class="tag">' + esc(selected.genre || '原创') + '</span>' +
      '</div>';
    const body = storyBlock +
      '<p class="detail-synopsis">' + esc(selected.synopsis || '') + '</p>' +
      '<div class="detail-tags">' +
        '<span class="tag">主角：' + esc(selected.hero || '未设定') + '</span>' +
        (isAI ? '<span class="tag">第二主角：' + esc(selected.hero2 || state.custom.hero2 || 'AI 已补全') + '</span>' : '') +
        '<span class="tag">关键场景：' + esc(selected.scene || '未设定') + '</span>' +
        '<span class="tag">发生地：' + esc(selected.place || '未设定') + '</span>' +
        '<span class="tag">相关人群：' + esc(selected.community || '未设定') + '</span>' +
        (selected.detail ? '<span class="tag">关键细节：' + esc(selected.detail) + '</span>' : '') +
      '</div>' +
      '<p class="detail-stakes">为什么值得拍：' + esc(selected.stakes || '') + '</p>';

    if (!isAI) {
      return '<div class="story-detail">' + head + body +
        '<div class="detail-actions">' +
          '<button id="startBtn" class="primary-btn" type="button"' + startDisabled + '>开拍 →</button>' +
          '<span id="detailHint" class="detail-hint">' + esc(hint) + '</span>' +
        '</div>' +
      '</div>';
    }

    const formBusy = state.aiLoading || state.questionsLoading;
    const feedbackDisabled = formBusy ? ' disabled' : '';
    return '<div class="story-detail">' + head + body +
      '<div class="story-feedback-panel">' +
        '<label class="story-feedback-label" for="storyFeedbackInput">这段故事还要怎么改？</label>' +
        '<textarea id="storyFeedbackInput" class="story-feedback-input" rows="3" maxlength="1200" placeholder="比如：第二主角和主角的关系再具体一点；结尾不要大团圆；把那个旧怀表写进结尾……"' + feedbackDisabled + '>' + esc(state.storyFeedback) + '</textarea>' +
        (state.aiError ? '<div class="ai-error" role="alert">' + esc(state.aiError) + '</div>' : '') +
        '<div class="story-feedback-actions">' +
          '<button id="storyReviseBtn" class="ghost-btn" type="button"' + (formBusy || !state.storyFeedback.trim() || !titleReady ? ' disabled' : '') + '>' + (state.aiLoading ? 'AI 正在改故事…' : '按建议修改故事') + '</button>' +
          '<button id="regenBtn" class="ghost-btn" type="button"' + (formBusy || !titleReady ? ' disabled' : '') + '>重新写一个故事</button>' +
        '</div>' +
      '</div>' +
      '<div class="questions-step">' +
        '<div class="questions-step-label">第二步 · 出题</div>' +
        '<p class="questions-step-note">' + (hasQuestions ? '10 道题已生成；如果改了故事，需要重新出题。' : '故事确定后，让 AI 根据这个故事写 10 道专属题。') + '</p>' +
        '<button id="questionsBtn" class="ghost-btn questions-btn" type="button"' + (state.aiLoading || state.questionsLoading || dirty || !titleReady ? ' disabled' : '') + '>' + (state.questionsLoading ? 'AI 正在出题…' : (hasQuestions ? '重新生成 10 道题' : '根据故事生成 10 道题')) + '</button>' +
        (state.questionsError ? '<div class="ai-error" role="alert">' + esc(state.questionsError) + '</div>' : '') +
      '</div>' +
      '<div class="detail-actions">' +
        '<button id="startBtn" class="primary-btn" type="button"' + startDisabled + '>' + (hasQuestions ? '用这个故事开拍 →' : '生成题目后开拍 →') + '</button>' +
        '<span id="detailHint" class="detail-hint">' + esc(hint) + '</span>' +
      '</div>' +
    '</div>';
  }

  function renderIntro() {
    const selected = getSelectedStory();
    const titleDisabled = (state.aiLoading || state.questionsLoading) ? ' disabled' : '';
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

    let modeContent;
    if (state.mode === 'custom') {
      modeContent = '<div class="story-section">' + customFormHtml() + detailHtml(selected) + '</div>';
    } else {
      modeContent = '<div class="story-section">' +
        '<div class="section-head"><h2>故事讲什么？</h2><span>10 个内置故事 · 每个 10 道专属选择</span></div>' +
        '<div class="story-grid" id="storyGrid">' + cardsHtml + '</div>' +
        detailHtml(selected) +
      '</div>';
    }

    app.innerHTML = '<section class="screen intro">' +
      '<h1 class="intro-title">开机</h1>' +
      '<p class="intro-sub">你要拍一部电影。起个片名，选一个预设故事，或者自己创造一个，然后面对十次选择——每一次，市场都会告诉你“这样才卖得动”。</p>' +
      '<label class="field-label" for="titleInput">片名</label>' +
      '<input id="titleInput" class="title-input" maxlength="40" placeholder="给你的片子起个名字" value="' + esc(state.title) + '" autocomplete="off"' + titleDisabled + '>' +
      '<p class="field-label mode-label">故事从哪里来</p>' +
      modeSwitchHtml() +
      modeContent +
    '</section>';

    bindIntro();
  }

  function syncIntroState() {
    const title = state.title.trim();
    const aiBtn = document.getElementById('aiBtn');
    const startBtn = document.getElementById('startBtn');
    const questionsBtn = document.getElementById('questionsBtn');
    const reviseBtn = document.getElementById('storyReviseBtn');
    const regenBtn = document.getElementById('regenBtn');
    const selectedIsAI = Boolean(state.selected && state.selected.type === 'ai');
    const story = getSelectedStory();
    const hasQuestions = Boolean(story && Array.isArray(story.questions) && story.questions.length === 10);
    const dirty = selectedIsAI && isAIDirty();
    const formBusy = state.aiLoading || state.questionsLoading;
    if (aiBtn) aiBtn.disabled = formBusy || !title;
    if (reviseBtn) reviseBtn.disabled = formBusy || !title || !state.storyFeedback.trim();
    if (regenBtn) regenBtn.disabled = formBusy || !title;
    if (questionsBtn) questionsBtn.disabled = state.aiLoading || state.questionsLoading || !title || dirty || !selectedIsAI;
    if (startBtn) startBtn.disabled = !title || state.aiLoading || state.questionsLoading || (selectedIsAI && (dirty || !hasQuestions));
    const hint = document.getElementById('detailHint');
    if (hint && selectedIsAI) {
      if (!title) hint.textContent = '先在上面填一个片名。';
      else if (state.aiLoading) hint.textContent = 'AI 正在写故事，通常需要 10—30 秒…';
      else if (dirty) hint.textContent = '设定有改动，请先修改故事或重新写一个故事，再出题。';
      else if (state.questionsLoading) hint.textContent = 'AI 正在根据故事生成 10 道题…';
      else if (!hasQuestions) hint.textContent = '故事已就绪；先点“根据故事生成 10 道题”，再开拍。';
      else hint.textContent = '故事和 10 道题已就绪，可以开拍；故事改了需要重新出题。';
    }
  }

  function onTitleInput() {
    const input = document.getElementById('titleInput');
    if (!input) return;
    state.title = input.value;

    // AI 故事是按某个片名生成的；片名改了，旧故事就不再用。
    if (state.selected && state.selected.type === 'ai' && state.selected.pack.title !== state.title.trim()) {
      state.selected = null;
      state.aiSnapshot = null;
      state.storyFeedback = '';
      state.questionsError = '';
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

  function switchMode(mode) {
    if (state.aiLoading || state.questionsLoading) return;
    if (mode !== 'preset' && mode !== 'custom') return;
    if (state.mode === mode) return;
    state.mode = mode;
    state.aiError = '';
    renderIntro();
  }

  function selectBuiltin(key) {
    if (state.aiLoading || state.questionsLoading) return;
    state.mode = 'preset';
    state.selected = { type: 'builtin', key: key };
    state.aiSnapshot = null;
    state.storyFeedback = '';
    state.questionsError = '';
    state.aiError = '';
    renderIntro();
    const detail = document.querySelector('.story-detail');
    if (detail && detail.scrollIntoView) {
      try { detail.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { detail.scrollIntoView(); }
    }
  }

  function isValidStoryDraft(pack) {
    return Boolean(
      pack &&
      typeof pack === 'object' &&
      typeof pack.title === 'string' && pack.title &&
      typeof pack.story === 'string' && pack.story.trim() &&
      typeof pack.synopsis === 'string' &&
      typeof pack.hero === 'string' &&
      Array.isArray(pack.questions)
    );
  }

  function isValidQuestionList(questions) {
    return Boolean(
      Array.isArray(questions) &&
      questions.length === 10 &&
      questions.every(function (q) {
        return q && typeof q.text === 'string' && Array.isArray(q.options) && q.options.length === 3 &&
          q.options.every(function (o) { return o && typeof o.label === 'string' && typeof o.result === 'string'; });
      })
    );
  }

  function storyDraftForRequest(pack) {
    return {
      title: pack.title,
      genre: pack.genre,
      synopsis: pack.synopsis,
      hook: pack.hook,
      stakes: pack.stakes,
      hero: pack.hero,
      hero2: pack.hero2,
      scene: pack.scene,
      place: pack.place,
      detail: pack.detail,
      community: pack.community,
      investor: pack.investor,
      story: pack.story
    };
  }

  async function handleStory(revise) {
    if (state.aiLoading || state.questionsLoading) return;
    if (STATIC_MODE) {
      state.aiError = '这是 GitHub Pages 静态版，AI 定制需要带服务器的版本；10 个内置故事可以正常玩。';
      renderIntro();
      return;
    }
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

    const feedback = revise ? state.storyFeedback.trim() : '';
    if (revise && !feedback) {
      state.aiError = '先写几条修改建议，再让 AI 修改故事。';
      renderIntro();
      return;
    }
    const previousStory = revise && state.selected && state.selected.type === 'ai'
      ? storyDraftForRequest(state.selected.pack)
      : null;

    const reqId = ++state.aiReqId;
    state.aiLoading = true;
    state.aiError = '';
    renderIntro();

    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 195000);

    try {
      const res = await fetch('/api/generate-story-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(Object.assign({
          title: title,
          feedback: feedback,
          previousStory: previousStory
        }, state.custom)),
        signal: controller.signal
      });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      if (reqId !== state.aiReqId) return;
      if (!res.ok) {
        throw new Error((data && data.message) || 'AI 写故事失败，请稍后重试。');
      }
      if (!isValidStoryDraft(data)) {
        throw new Error('AI 返回的故事格式不完整，请重试。');
      }
      state.aiLoading = false;
      state.aiMode = 'ready';
      state.mode = 'custom';
      state.selected = { type: 'ai', pack: data };
      state.aiSnapshot = customSnapshot();
      state.storyFeedback = '';
      state.questionsLoading = false;
      state.questionsError = '';
      state.questions = [];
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

  async function handleQuestions() {
    if (state.aiLoading || state.questionsLoading) return;
    const title = state.title.trim();
    const pack = state.selected && state.selected.type === 'ai' ? state.selected.pack : null;
    if (!title || !pack) return;
    if (isAIDirty()) {
      state.questionsError = '设定有改动，请先修改故事或重新写一个故事，再出题。';
      renderIntro();
      return;
    }
    if (STATIC_MODE) {
      state.questionsError = '这是静态版，不能现场生成题目。';
      renderIntro();
      return;
    }
    if (state.aiMode === 'unconfigured') {
      state.questionsError = 'AI 定制还没有配置 DeepSeek API Key。';
      renderIntro();
      return;
    }
    if (state.aiMode === 'offline') {
      state.questionsError = '现在连不上网站服务，请稍后重试。';
      renderIntro();
      return;
    }
    state.questionsLoading = true;
    state.questionsError = '';
    renderIntro();
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 195000);
    try {
      const res = await fetch('/api/generate-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ story: storyDraftForRequest(pack) }),
        signal: controller.signal
      });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      if (!res.ok) {
        throw new Error((data && data.message) || 'AI 出题失败，请稍后重试。');
      }
      if (!isValidQuestionList(data && data.questions)) {
        throw new Error('AI 返回的题目格式不完整，请重试。');
      }
      const current = state.selected && state.selected.type === 'ai' ? state.selected.pack : null;
      if (!current) return;
      current.questions = data.questions;
      state.questions = data.questions;
      state.questionsLoading = false;
      state.questionsError = '';
      renderIntro();
      const detail = document.querySelector('.story-detail');
      if (detail && detail.scrollIntoView) {
        try { detail.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { detail.scrollIntoView(); }
      }
    } catch (err) {
      state.questionsLoading = false;
      if (err && err.name === 'AbortError') {
        state.questionsError = 'AI 出题等太久了，请稍后重试。';
      } else {
        state.questionsError = (err && err.message) || 'AI 出题失败，请稍后重试。';
      }
      renderIntro();
    } finally {
      clearTimeout(timer);
    }
  }

  function bindIntro() {
    const titleInput = document.getElementById('titleInput');
    const aiBtn = document.getElementById('aiBtn');
    const startBtn = document.getElementById('startBtn');
    const regenBtn = document.getElementById('regenBtn');
    const reviseBtn = document.getElementById('storyReviseBtn');
    const questionsBtn = document.getElementById('questionsBtn');
    const feedbackInput = document.getElementById('storyFeedbackInput');

    if (titleInput) titleInput.addEventListener('input', onTitleInput);
    app.querySelectorAll('.mode-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        switchMode(tab.getAttribute('data-mode'));
      });
    });

    const customBindings = [
      ['customGenre', 'genre'],
      ['customHero', 'hero'],
      ['customHero2', 'hero2'],
      ['customPlace', 'place'],
      ['customTone', 'tone'],
      ['customDetail', 'detail'],
      ['ideaInput', 'idea']
    ];
    customBindings.forEach(function (pair) {
      const el = document.getElementById(pair[0]);
      const key = pair[1];
      if (!el) return;
      const handler = function () {
        state.custom[key] = el.value;
        syncIntroState();
      };
      el.addEventListener('input', handler);
      el.addEventListener('change', handler);
    });

    if (feedbackInput) {
      feedbackInput.addEventListener('input', function () {
        state.storyFeedback = feedbackInput.value;
        syncIntroState();
      });
    }
    if (aiBtn) aiBtn.addEventListener('click', function () { handleStory(false); });
    if (regenBtn) regenBtn.addEventListener('click', function () { handleStory(false); });
    if (reviseBtn) reviseBtn.addEventListener('click', function () { handleStory(true); });
    if (questionsBtn) questionsBtn.addEventListener('click', handleQuestions);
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
      state.aiSnapshot = null;
      state.aiError = '片名改了，AI 故事需要重新生成。';
      renderIntro();
      return;
    }
    if (state.selected && state.selected.type === 'ai' && isAIDirty()) {
      state.aiError = '设定有改动，请先重新生成 AI 故事，再开拍。';
      renderIntro();
      return;
    }
    const story = getSelectedStory();
    if (!story) return;
    if (!Array.isArray(story.questions) || story.questions.length !== 10) {
      state.questionsError = '故事还没有 10 道题，请先点“根据故事生成 10 道题”。';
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
    state.qFeedback = '';
    state.qError = '';
    state.qLoading = false;
    state.qRegenId = 0;
    state.qNotice = '';
    state.overallFeedback = '';
    state.phase = 'scene';
    renderScene();
    scrollTop();
  }

  function questionFeedbackHtml() {
    const isAI = state.story && state.story.source === 'ai';
    if (!isAI || state.answered) return '';
    const open = state.qFeedback || state.qError || state.qNotice ? ' open' : '';
    const disabled = state.qLoading ? ' disabled' : '';
    return '<details class="q-feedback"' + open + '>' +
      '<summary>这题不对？让 AI 改这一题</summary>' +
      (state.qNotice ? '<p class="q-notice">' + esc(state.qNotice) + '</p>' : '') +
      (state.qError ? '<p class="q-error">' + esc(state.qError) + '</p>' : '') +
      '<textarea id="qFeedbackInput" class="q-feedback-input" rows="2" maxlength="600" placeholder="写你希望这题怎么改，比如：不要写广告，换成……"' + disabled + '>' + esc(state.qFeedback) + '</textarea>' +
      '<div class="q-feedback-actions">' +
        '<button id="qRegenBtn" class="ghost-btn" type="button"' + (state.qLoading || !state.qFeedback.trim() ? ' disabled' : '') + '>' + (state.qLoading ? 'AI 正在改这道题…' : '让 AI 重写这一题') + '</button>' +
        '<span class="q-feedback-hint">只重写当前这一题，不影响已做的选择。</span>' +
      '</div>' +
    '</details>';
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
      return '<button class="option' + (selected ? ' selected' : '') + '" data-opt="' + i + '" type="button"' + (state.answered || state.qLoading ? ' disabled' : '') + '>' +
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
      '<div class="meter-legend" aria-label="三项数值说明">' +
        '<span><b>内容</b> 作品好不好</span>' +
        '<span><b>曝光度</b> 多少人能看到、看得起</span>' +
        '<span><b>收益</b> 能不能继续拍</span>' +
      '</div>' +
      (isAI ? '<p class="story-note">你的故事：' + fill(state.story.hook, ctx) + '</p>' : '') +
      '<p class="scene-text">' + fill(q.text, ctx) + '</p>' +
      questionFeedbackHtml() +
      '<div class="options" id="options">' + optionsHtml + '</div>' +
      resultHtml +
      '<div class="scene-actions">' +
        (state.answered ? '<button id="nextBtn" class="primary-btn" type="button">' + (isLast ? '看结局' : '下一幕') + ' →</button>' : '') +
      '</div>' +
    '</section>';

    bindScene();
  }

  function chooseOption(optIndex) {
    if (state.answered || state.qLoading) return;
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

  async function regenerateCurrentQuestion() {
    if (state.qLoading || state.answered) return;
    const q = state.questions[state.idx];
    if (!q) return;
    const feedback = state.qFeedback.trim();
    if (!feedback) {
      state.qError = '请先写一点这道题想怎么改。';
      renderScene();
      return;
    }
    const idx = state.idx;
    const reqId = ++state.qRegenId;
    state.qLoading = true;
    state.qError = '';
    state.qNotice = '';
    renderScene();

    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, 120000);
    try {
      const story = state.story || {};
      const res = await fetch('/api/regenerate-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          title: state.title,
          index: idx,
          feedback: feedback,
          question: { text: q.text, options: q.options },
          story: {
            genre: story.genre, synopsis: story.synopsis, hook: story.hook, stakes: story.stakes,
            hero: story.hero, hero2: story.hero2, scene: story.scene, place: story.place,
            detail: story.detail, community: story.community, investor: story.investor
          }
        }),
        signal: controller.signal
      });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      if (reqId !== state.qRegenId || idx !== state.idx) return;
      if (!res.ok) {
        throw new Error((data && data.message) || 'AI 重写这道题失败，请稍后再试。');
      }
      if (!data || typeof data.text !== 'string' ||
        !Array.isArray(data.options) || data.options.length !== 3 ||
        !data.options.every(function (opt) { return opt && typeof opt.label === 'string' && typeof opt.result === 'string'; })) {
        throw new Error('AI 返回的新题目格式不完整，请重试。');
      }
      state.questions[idx] = { text: data.text, options: data.options };
      state.qLoading = false;
      state.qError = '';
      state.qNotice = '已按你的意见重写了这一题；选一个答案继续。';
      renderScene();
    } catch (err) {
      if (reqId !== state.qRegenId || idx !== state.idx) return;
      state.qLoading = false;
      state.qError = err && err.name === 'AbortError'
        ? 'AI 改这道题超时了，请稍后再试。'
        : ((err && err.message) || 'AI 重写这道题失败，请稍后再试。');
      renderScene();
    } finally {
      clearTimeout(timer);
    }
  }

  function getEndingKey() {
    const c = state.scores.c;
    const r = state.scores.r;
    const m = state.scores.m;
    // 好结局的门槛从 5/5/5 降到 3/3/3，其他“好片子”类结局也同步放宽；
    // “票房不错”仍要求收益至少为 5，避免纯商业路线吃掉更多结局。
    if (c >= 3 && r >= 3 && m >= 3) return 'good';
    if (c >= 3 && r >= 3) return 'once';
    if (c >= 3) return 'unseen';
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
    state.qFeedback = '';
    state.qError = '';
    state.qLoading = false;
    state.qNotice = '';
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
    const qFeedbackInput = document.getElementById('qFeedbackInput');
    const qRegenBtn = document.getElementById('qRegenBtn');
    if (qFeedbackInput) {
      qFeedbackInput.addEventListener('input', function () {
        state.qFeedback = qFeedbackInput.value;
        if (qRegenBtn) qRegenBtn.disabled = state.qLoading || !state.qFeedback.trim();
      });
    }
    if (qRegenBtn) qRegenBtn.addEventListener('click', regenerateCurrentQuestion);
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
      '<p class="ending-note">内容、曝光度和收益，不一定要彼此牺牲——但每一步，都得有人做选择。</p>' +
      '<div class="ending-feedback">' +
        '<label class="ending-feedback-label" for="endingFeedback">看完这个故事，你还有什么想说的？<em>可选</em></label>' +
        '<textarea id="endingFeedback" class="ending-feedback-input" rows="3" maxlength="600" placeholder="可以写你对整部电影的看法，或希望故事整体改成什么方向。">' + esc(state.overallFeedback || '') + '</textarea>' +
        '<p class="ending-feedback-hint">这段会带到讲评里；不填也可以直接进入讲评。</p>' +
      '</div>' +
      '<div class="ending-actions">' +
        '<button id="toReview" class="primary-btn" type="button">看看讲评 →</button>' +
        '<button id="restartBtn" class="ghost-btn" type="button">再拍一部</button>' +
      '</div>' +
      '<div class="ending-hint">按 Enter 进入讲评（在输入框里按 Enter 是换行）</div>' +
    '</section>';

    const toReview = document.getElementById('toReview');
    if (toReview) toReview.addEventListener('click', goReview);
    const restartBtn = document.getElementById('restartBtn');
    if (restartBtn) restartBtn.addEventListener('click', restart);
    const feedbackInput = document.getElementById('endingFeedback');
    if (feedbackInput) {
      feedbackInput.addEventListener('input', function () {
        state.overallFeedback = feedbackInput.value;
      });
    }
  }

  function goReview() {
    const feedbackInput = document.getElementById('endingFeedback');
    if (feedbackInput) state.overallFeedback = feedbackInput.value;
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
    const epilogueTemplate = (THEORY.epilogues && THEORY.epilogues[endingKey]) || ending.summary || '';
    const ctx = makeContext();
    const epilogue = fill(epilogueTemplate, ctx);
    const overallFeedback = String(state.overallFeedback || '').trim();

    const quotesHtml = THEORY.quotes.map(function (q) {
      return '<figure class="quote-card">' +
        '<blockquote>“' + esc(q.text) + '”</blockquote>' +
        '<figcaption>——' + esc(q.source) + '</figcaption>' +
      '</figure>';
    }).join('');

    const questionsHtml = THEORY.threeQuestions.map(function (q) {
      return '<li>' + esc(q) + '</li>';
    }).join('');

    const scoreChips = ['c', 'r', 'm'].map(function (key, i) {
      return '<span class="score-chip">' + AXIS_NAMES[i] + ' <b>' + state.scores[key] + '</b></span>';
    }).join('');

    app.innerHTML = '<section class="screen review">' +
      '<p class="eyebrow">片尾之后</p>' +
      '<h2 class="review-title">把镜头转回来</h2>' +
      '<div class="epilogue">' +
        '<p class="epilogue-label">后来</p>' +
        '<p class="epilogue-text">' + epilogue + '</p>' +
      '</div>' +
      '<div class="outcome-card">' +
        '<div class="outcome-top"><span class="eyebrow">评价</span><span class="outcome-film">《' + esc(state.title) + '》 · ' + esc(state.story.label) + '</span></div>' +
        '<h3 class="outcome-title">' + esc(ending.title) + '</h3>' +
        '<div class="score-chips">' + scoreChips + '</div>' +
        '<p class="outcome-reading">' + esc(reading) + '</p>' +
        '<p class="outcome-stakes">这部片子想留下的：' + esc(state.story.stakes || '') + '</p>' +
      '</div>' +
      (overallFeedback ? '<div class="review-feedback"><p class="review-feedback-label">你给这个故事的整体反馈</p><p class="review-feedback-text">' + esc(overallFeedback) + '</p></div>' : '') +
      '<div class="quote-grid">' + quotesHtml + '</div>' +
      '<ol class="three-questions">' + questionsHtml + '</ol>' +
      '<p class="theory-line">' + esc(THEORY.bridge) + '</p>' +
      '<div class="review-extension">' +
        (THEORY.extension ? '<p>' + esc(THEORY.extension) + '</p>' : '') +
        (THEORY.extensionNote ? '<p class="review-extension-note">' + esc(THEORY.extensionNote) + '</p>' : '') +
      '</div>' +
      '<details class="path-details"><summary>你走的十步</summary><ol class="path-list">' + reviewPathHtml() + '</ol></details>' +
      '<div class="conclusion-card">' +
        '<p class="conclusion-q">电影行业发展起来以后，怎样才算群众的文化生活也发展了？</p>' +
        '<p class="conclusion-a">' + esc(THEORY.conclusion) + '</p>' +
      '</div>' +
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
    state.storyFeedback = '';
    state.questionsLoading = false;
    state.questionsError = '';
    state.qFeedback = '';
    state.qError = '';
    state.qLoading = false;
    state.qRegenId = 0;
    state.qNotice = '';
    state.overallFeedback = '';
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
