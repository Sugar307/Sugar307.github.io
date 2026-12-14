'use strict';

/**
 * DeepSeek / OpenAI-compatible story-pack generator.
 *
 * 设计要点：
 * - API Key 只在服务端读取，绝不下发到浏览器；
 * - 10道题按固定槽位写出，选项顺序对应前端固定的 [内容,到达,收益] 权重；
 * - 生成结果做严格校验，失败时返回可读错误，由前端提示重试；
 * - 不依赖第三方库，Node 18+ 自带 fetch 即可运行（本地 Node 与 Vercel 均可）。
 */

const DEFAULT_API_URL = 'https://api.deepseek.com/chat/completions';
const DEFAULT_MODEL = 'deepseek-chat';
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX = 60;
const cache = new Map();

class AiError extends Error {
  constructor(code, message, status = 500, detail = '') {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

function envValue(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v === null || String(v).trim() === '' ? fallback : String(v).trim();
}

function isAiConfigured() {
  return Boolean(envValue('AI_API_KEY') || envValue('DEEPSEEK_API_KEY'));
}

function getApiKey() {
  return envValue('AI_API_KEY') || envValue('DEEPSEEK_API_KEY');
}

function normalizeText(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function validateGenerateInput(body) {
  if (!body || typeof body !== 'object') {
    throw new AiError('AI_BAD_REQUEST', '请求内容不正确。', 400);
  }
  const title = normalizeText(body.title);
  const idea = normalizeText(body.idea);
  if (!title) {
    throw new AiError('AI_BAD_REQUEST', '请先填写片名。', 400);
  }
  if (title.length > 40) {
    throw new AiError('AI_BAD_REQUEST', '片名请控制在 40 个字以内。', 400);
  }
  if (idea.length > 200) {
    throw new AiError('AI_BAD_REQUEST', '一句想法请控制在 200 个字以内。', 400);
  }
  return { title, idea, force: Boolean(body.force) };
}

/**
 * 十个槽位的作用说明。AI 只写故事文本，权重由前端固定骨架决定。
 * 顺序必须与 public/data.js 的 DELTA_SKELETON 对应。
 */
const SLOT_ROLES = [
  '第1题·立项/许可：外部条件或投资方要求改动内容。A=坚持内容、失去一笔收益；B=接受条件、明显牺牲内容换取收益；C=折中，争取到一点到达和收益。',
  '第2题·资金缺口：A=接受商业条件换钱（内容受损）；B=压缩制作、减量（内容和到达都受损）；C=向资方追加（内容略受损、收益较多）。',
  '第3题·选角：A=用明星/流量（内容略降，到达和收益上升）；B=用新人/艺术演员（内容上升，到达下降）；C=用本地素人/真实人物（内容上升，到达不变）。',
  '第4题·关键场景成本：A=花大钱拍出来（内容和到达上升、收益下降）；B=删掉（内容大损、省钱）；C=简化成小场面（内容小升、不花钱）。',
  '第5题·商业植入/赞助：A=接受品牌要求、改动关键场景（内容大损、拿钱）；B=拒绝、退钱（内容上升、损失钱）；C=折中露出、不改剧情（中性）。',
  '第6题·试映反馈：A=坚持作者表达（内容上升、到达下降）；B=改成更直白/更圆满/更讨喜（内容下降、到达和收益上升）；C=补过渡或微调（到达上升）。',
  '第7题·发行/放映：A=买排片/包场（到达上升、收益下降）；B=做点映/口碑（内容和到达上升）；C=做社区/基层公益放映（到达大升、收益下降）。',
  '第8题·票价：A=提价/走高端（收益上升、到达下降）；B=优惠票（到达上升、收益下降）；C=平价＋周末公益场（到达上升）。',
  '第9题·网络平台：A=卖断给平台（收益上升、到达下降）；B=拒绝、坚持院线（到达上升、收益下降）；C=谈窗口期（到达上升）。',
  '第10题·收益分配：A=分红/拍续集（收益上升）；B=投下一部＋公益放映（内容和到达大升、收益下降）；C=部分回报、部分反哺（三项小升）。'
].join('\n');

function buildMessages({ title, idea }) {
  const system = [
    '你是一位熟悉中国电影市场与类型片叙事的电影策划，也懂得如何把故事写得适合大学课堂讨论。',
    '你在为一个课堂互动游戏《开机》写“AI 定制故事包”。学生会输入一个片名和一句想法，你要生成一个能拍、能玩、能讨论的原创电影故事。',
    '',
    '【输出格式】',
    '只输出一个 JSON 对象，不要 Markdown，不要代码块，不要解释文字。JSON 结构如下：',
    '{"genre":"类型（2-8字）","synopsis":"故事梗概，2-3句，60-120字","hook":"一句话卖点，20-45字","stakes":"这个故事为什么值得被拍、与普通人的文化生活有什么联系，40-90字","hero":"主角姓名或身份","scene":"最关键的一场戏","place":"主要发生地","detail":"一个能让人记住的具体细节","community":"与故事密切相关的群体","investor":"投资人对这个故事的一句偏见或担忧","questions":[{"text":"题干","options":[{"label":"A选项文字（不含A/B/C编号）","result":"选择后的后果"},{"label":"B选项文字（不含A/B/C编号）","result":"选择后的后果"},{"label":"C选项文字（不含A/B/C编号）","result":"选择后的后果"}]}]}',
    '',
    '【硬性要求】',
    '1. questions 必须正好 10 道，每道题正好 3 个选项，顺序为 A、B、C。',
    '2. 每道题的三个选项必须依次符合下面列出的作用；不要输出分数、权重、delta 或额外字段。',
    '3. 每道题都要长在这个故事的具体世界里：题干、选项、后果里要出现故事的人物、地点、关系、职业、物件或行业细节；不要写成“投资人要求改剧本”这种适用于任何电影的通用题。',
    '4. 故事要适合中国大学课堂：积极健康，不涉及真实在世人物、真实导演/演员/公司/平台/学校，不涉及具体政治敏感事件，不涉及暴力、色情、歧视或违法犯罪细节。若片名含有不当内容，保留片名，但把故事处理成中性、可讨论的创作。',
    '5. 故事必须是原创的；如果片名看起来像现有作品，不要模仿它，另写一个原创故事。人名、公司名、平台名一律虚构。',
    '6. 文本精炼：synopsis 60-120字；hook 20-45字；stakes 40-90字；题干 30-90字；选项 label 8-30字；后果 result 20-70字。不要写成长段落。',
    '7. 不要使用花括号占位符；人物和地点直接写具体名字。所有文本使用简体中文。',
    '8. 故事结构按电影的生产流程推进：立项→资金→选角→关键场景→商业植入→试映→发行→票价→平台→收益分配。',
    '',
    '【十个槽位的选项作用】',
    SLOT_ROLES
  ].join('\n');

  const user = [
    '请为下面这部电影生成完整故事包。',
    '片名：《' + title + '》',
    '一句想法：' + (idea || '（没有提供，请根据片名自由发挥）'),
    '',
    '请特别注意：10道题的 A/B/C 选项必须分别对应上面十个槽位的 A/B/C 作用；题干和后果要具体到故事本身。'
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ];
}

function extractJson(text) {
  let s = String(text == null ? '' : text).trim();
  s = s.replace(/^\uFEFF/, '');
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try {
    return JSON.parse(s);
  } catch (_) {
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(s.slice(start, end + 1));
    }
    throw new Error('response is not valid JSON');
  }
}

function readString(value, field, maxLen, required = true) {
  if (typeof value !== 'string') {
    if (!required && (value === undefined || value === null || value === '')) return '';
    throw new AiError('AI_BAD_FORMAT', 'AI 返回缺少字段：' + field, 502);
  }
  const s = value.replace(/\s+/g, ' ').trim();
  if (required && !s) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回字段为空：' + field, 502);
  }
  if (s.length > maxLen) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回字段过长：' + field, 502);
  }
  if (/[{}]/.test(s)) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回文本包含占位符：' + field, 502);
  }
  return s;
}

function normalizePack(raw, { title }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回的不是故事对象。', 502);
  }
  const pack = {
    key: 'ai-' + Date.now().toString(36),
    label: 'AI 定制',
    title,
    genre: readString(raw.genre, 'genre', 30),
    synopsis: readString(raw.synopsis, 'synopsis', 260),
    hook: readString(raw.hook, 'hook', 100),
    stakes: readString(raw.stakes, 'stakes', 180),
    hero: readString(raw.hero, 'hero', 40),
    scene: readString(raw.scene, 'scene', 60),
    place: readString(raw.place, 'place', 40),
    detail: readString(raw.detail, 'detail', 60),
    community: readString(raw.community, 'community', 40),
    investor: readString(raw.investor, 'investor', 80),
    questions: []
  };

  if (!Array.isArray(raw.questions) || raw.questions.length !== 10) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回的题目不是 10 道。', 502);
  }

  raw.questions.forEach((q, qi) => {
    if (!q || typeof q !== 'object') {
      throw new AiError('AI_BAD_FORMAT', 'AI 返回的第 ' + (qi + 1) + ' 题格式不正确。', 502);
    }
    const text = readString(q.text, 'questions[' + qi + '].text', 180);
    if (!Array.isArray(q.options) || q.options.length !== 3) {
      throw new AiError('AI_BAD_FORMAT', 'AI 返回的第 ' + (qi + 1) + ' 题不是 3 个选项。', 502);
    }
    const options = q.options.map((opt, oi) => {
      if (!opt || typeof opt !== 'object') {
        throw new AiError('AI_BAD_FORMAT', 'AI 返回的第 ' + (qi + 1) + ' 题选项格式不正确。', 502);
      }
      const label = readString(opt.label, 'questions[' + qi + '].options[' + oi + '].label', 80)
        .replace(/^\s*[A-Ca-c]\s*[.、:：)）]\s*/, '');
      return {
        label,
        result: readString(opt.result, 'questions[' + qi + '].options[' + oi + '].result', 160)
      };
    });
    pack.questions.push({ text, options });
  });

  pack.source = 'ai';
  return pack;
}

function getCacheKey(title, idea) {
  return title.replace(/\s+/g, '') + '|' + idea.replace(/\s+/g, '');
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.pack;
}

function cacheSet(key, pack) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { ts: Date.now(), pack });
}

async function callModel(messages) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AiError('AI_NOT_CONFIGURED', 'AI 定制暂未配置。可以在服务端设置 DEEPSEEK_API_KEY 后启用；内置故事不受影响。', 503);
  }

  const url = envValue('AI_API_URL', DEFAULT_API_URL);
  const model = envValue('AI_MODEL', DEFAULT_MODEL);
  const timeoutMs = Number(envValue('AI_TIMEOUT_MS', '90000')) || 90000;
  const maxTokens = Number(envValue('AI_MAX_TOKENS', '7000')) || 7000;
  const jsonMode = envValue('AI_JSON_MODE', '1') !== '0';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const body = {
      model,
      messages,
      temperature: 0.8,
      max_tokens: maxTokens,
      stream: false
    };
    if (jsonMode) body.response_format = { type: 'json_object' };

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 600);
      try {
        const j = JSON.parse(text);
        detail = (j && j.error && (j.error.message || j.error)) || detail;
      } catch (_) {}
      throw new AiError('AI_UPSTREAM_ERROR', 'AI 服务暂时不可用，请稍后重试。', 502, String(detail));
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new AiError('AI_UPSTREAM_ERROR', 'AI 服务返回了无法解析的内容。', 502, text.slice(0, 300));
    }
    const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) {
      throw new AiError('AI_UPSTREAM_ERROR', 'AI 服务没有返回故事内容。', 502);
    }
    return typeof content === 'string' ? content : JSON.stringify(content);
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (err && err.name === 'AbortError') {
      throw new AiError('AI_TIMEOUT', 'AI 写故事超时了，请稍后重试。', 504);
    }
    throw new AiError('AI_NETWORK_ERROR', '连接 AI 服务失败，请稍后重试。', 502, String(err && err.message || err));
  } finally {
    clearTimeout(timer);
  }
}

async function generateStoryPack(input) {
  const { title, idea, force } = validateGenerateInput(input);
  const key = getCacheKey(title, idea);
  const cached = force ? null : cacheGet(key);
  if (cached) return Object.assign({}, cached, { cached: true });

  const messages = buildMessages({ title, idea });
  let lastError = null;

  // 解析/格式失败时重试一次；上游不可用、超时、未配置时不重试，避免白等。
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rawText = await callModel(messages);
      let raw;
      try {
        raw = extractJson(rawText);
      } catch (_) {
        throw new AiError('AI_BAD_FORMAT', 'AI 返回的内容不是合法 JSON，请重试。', 502);
      }
      const pack = normalizePack(raw, { title });
      cacheSet(key, pack);
      return pack;
    } catch (err) {
      lastError = err;
      const retryable = err instanceof AiError && err.code === 'AI_BAD_FORMAT';
      if (!retryable) throw err;
    }
  }
  throw lastError || new AiError('AI_BAD_FORMAT', 'AI 返回的故事格式不正确，请重试。', 502);
}

module.exports = {
  AiError,
  generateStoryPack,
  validateGenerateInput,
  isAiConfigured,
  buildMessages,
  normalizePack,
  extractJson
};
