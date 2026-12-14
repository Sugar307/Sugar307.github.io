'use strict';

/**
 * DeepSeek / OpenAI-compatible story-pack generator.
 *
 * 设计要点：
 * - API Key 只在服务端读取，绝不下发到浏览器；
 * - 10道题按固定槽位写出，选项顺序对应前端固定的 [内容,曝光度,收益] 权重；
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
  const fields = {
    idea: normalizeText(body.idea),
    genre: normalizeText(body.genre),
    hero: normalizeText(body.hero),
    hero2: normalizeText(body.hero2),
    place: normalizeText(body.place),
    tone: normalizeText(body.tone),
    detail: normalizeText(body.detail)
  };
  if (!title) {
    throw new AiError('AI_BAD_REQUEST', '请先填写片名。', 400);
  }
  if (title.length > 40) {
    throw new AiError('AI_BAD_REQUEST', '片名请控制在 40 个字以内。', 400);
  }
  const limits = {
    idea: ['一句想法', 200],
    genre: ['故事类型', 30],
    hero: ['主角', 40],
    hero2: ['第二主角', 40],
    place: ['主要发生地', 40],
    tone: ['故事基调', 30],
    detail: ['关键细节或场景', 80]
  };
  Object.keys(limits).forEach(function (key) {
    const label = limits[key][0];
    const max = limits[key][1];
    if (fields[key].length > max) {
      throw new AiError('AI_BAD_REQUEST', label + '请控制在 ' + max + ' 个字以内。', 400);
    }
  });
  return Object.assign({ title, force: Boolean(body.force) }, fields);
}

/**
 * 十个槽位的作用说明。AI 只写故事文本，权重由前端固定骨架决定。
 * 顺序必须与 public/data.js 的 DELTA_SKELETON 对应。
 */
const SLOT_ROLE_LIST = [
  '第1题·开拍前的阻力：故事刚要开始，就遇到一个要它改变方向的压力。压力可以来自投资人、场地、家人、社区、规则、版权、天气等，按故事的设定来选。A=守住作品核心，宁可失去一笔钱或机会；B=接受对方条件，用内容换资源或收益；C=找折中方案，让作品还能拍，也争取一点曝光或资源。',
  '第2题·制作条件：拍摄中缺钱、缺场地、缺时间或遇到意外。A=接受资源方条件，改故事或地点换资源；B=压缩制作、删掉一场戏，省钱但伤内容和曝光；C=另找资金或资源，内容略让步但收益增加。不要默认写成品牌植入或广告。',
  '第3题·人物呈现：在流量演员、陌生新面孔、真实当事人或本地素人之间做选择。A=用有流量的人，内容略降、曝光和收益上升；B=用新人或艺术演员，内容上升、曝光下降；C=用本地素人、真实人物或当事人，内容上升、曝光不变。',
  '第4题·关键场景：一场不可替代的戏需要高成本或冒风险才能完成（可以是天气、群戏、长镜头、旧物、沉默或一场记忆）。A=咬牙拍完，内容和曝光上升、收益下降；B=删掉，内容大损、省钱；C=改小或简化，内容小升、基本不花钱。',
  '第5题·后期与版本：有人希望作品更短、更直白、更商业化；也可以来自剪辑师、发行方、平台或试映意见。A=迎合意见，内容大损、收益上升；B=坚持导演版，内容上升、收益下降；C=做两个版本或只小修，保持中性。不要默认写成广告植入。',
  '第6题·试映与反应：观众、社区、同行或家人对片子有强烈反应，不一定只是“结尾看不懂”。A=坚持作者表达，内容上升、曝光下降；B=改成更直白、更圆满或更讨喜，内容下降、曝光和收益上升；C=补过渡、做微调，曝光上升。',
  '第7题·让作品被看到：首映、排片、放映机会出现新的选择。A=买排片、包场或买曝光，曝光上升、收益下降；B=做点映、口碑场或校园放映，内容和曝光上升；C=进社区、基层或公益放映，曝光大升、收益下降。',
  '第8题·观看门槛：票价、场次、交通、无障碍、照护安排等决定谁能来看。A=提价或走高端路线，收益上升、曝光下降；B=优惠票或降低门槛，曝光上升、收益下降；C=平价场加周末公益场，曝光上升。',
  '第9题·版权与平台：作品可能被平台买断、做短切片、进院线、进校园或社区。A=卖断给平台或做短视频切片，收益上升、曝光下降；B=拒绝卖断、坚持完整放映，曝光上升、收益下降；C=谈窗口期、延后上线或找别的发行方式，曝光上升。',
  '第10题·收益分配：钱和机会往哪里去。A=分红、拍续集或回报个人，收益上升；B=投下一部加公益放映，内容和曝光大升、收益下降；C=部分回报、部分反哺创作或公共服务，三项小升。'
];
const SLOT_ROLES = SLOT_ROLE_LIST.join('\n');
const QUESTION_VARIETY = [
  '【让十道题不一样】',
  '1. 十道题必须像从这部电影的世界里长出来的，不要按“立项→选角→发行”机械地换十个说法。每个槽位只规定选项的作用，不规定冲突的模板。',
  '2. 压力来源要尽量不同：资金、场地、天气、时间、家人、伙伴、社区、档案、记忆、旧物、观众、平台、票务、版权、无障碍、公共空间等都可以，整组题至少要用到 5 种不同的压力来源。不要超过两题都以投资人或品牌作为施压者，也不要把行业术语直接当成题干。',
  '3. 题干里要有这个故事具体的人物、物件、地点、时间或动作。如果一句话换到另一部电影也成立，就重写它。',
  '4. 至少 4 道题的核心冲突来自人物关系、社区、记忆、物件或突发状况，而不是商业环节。',
  '5. 不要每道题都是“坚持还是妥协”的同一种冲突；可以用请求、误会、事故、规则、资源、伦理、观众反馈等不同形式，但 A/B/C 仍要符合该槽位的作用。',
  '6. 后果要写出具体变化：谁被影响、哪场戏、哪个地点、哪类观众发生了什么；不要只写“收益上升/内容受损”。',
  '7. 写完后自检：十道题里有没有两道可以互换题干而不影响故事？如果有，就重写，直到每道题都带着这部电影独有的细节。'
].join('\n');

function buildMessages({ title, idea, genre, hero, hero2, place, tone, detail }) {
  const system = [
    '你是一位熟悉中国电影市场与类型片叙事的电影策划，也懂得如何把故事写得适合大学课堂讨论。',
    '你在为一个课堂互动游戏《开机》写“AI 定制故事包”。学生会输入一个片名和一组设定，你要生成一个能拍、能玩、能讨论的原创电影故事。',
    '',
    '【输出格式】',
    '只输出一个 JSON 对象，不要 Markdown，不要代码块，不要解释文字。JSON 结构如下：',
    '{"genre":"类型（2-8字）","synopsis":"故事梗概，2-3句，60-120字","hook":"一句话卖点，20-45字","stakes":"这个故事为什么值得被拍、与普通人的文化生活有什么联系，40-90字","hero":"主角姓名或身份","hero2":"第二主角姓名或身份","scene":"最关键的一场戏","place":"主要发生地","detail":"一个能让人记住的具体细节","community":"与故事密切相关的群体","investor":"投资人对这个故事的一句偏见或担忧","questions":[{"text":"题干","options":[{"label":"A选项文字（不含A/B/C编号）","result":"选择后的后果"},{"label":"B选项文字（不含A/B/C编号）","result":"选择后的后果"},{"label":"C选项文字（不含A/B/C编号）","result":"选择后的后果"}]}]}',
    '',
    '【硬性要求】',
    '1. questions 必须正好 10 道，每道题的 options 必须是恰好包含 3 个对象的数组，顺序为 A、B、C；不能少选项，不能多写 D 选项，不能把选项写成字符串。',
    '2. 每道题的三个选项必须依次符合下面列出的作用；不要输出分数、权重、delta 或额外字段。',
    '3. 每道题都要长在这个故事的具体世界里：题干、选项、后果里要出现故事的人物、地点、关系、职业、物件或行业细节；不要写成“投资人要求改剧本”这种适用于任何电影的通用题。',
    '4. 故事要适合中国大学课堂：积极健康，不涉及真实在世人物、真实导演/演员/公司/平台/学校，不涉及具体政治敏感事件，不涉及暴力、色情、歧视或违法犯罪细节。若片名含有不当内容，保留片名，但把故事处理成中性、可讨论的创作。',
    '5. 故事必须是原创的；如果片名看起来像现有作品，不要模仿它，另写一个原创故事。人名、公司名、平台名一律虚构。',
    '6. 文本精炼：synopsis 60-120字；hook 20-45字；stakes 40-90字；题干 30-90字；选项 label 8-30字；后果 result 20-70字。不要写成长段落。',
    '7. 不要使用花括号占位符；人物和地点直接写具体名字。所有文本使用简体中文。',
    '8. 故事结构按电影的生产流程推进：立项→拍摄资源/资金→选角→关键场景→后期/版本→试映→发行→票价→平台/版权→收益分配。',
    '9. 尊重用户填写的类型、主角、第二主角、发生地、基调和关键细节；凡是用户明确给出的设定，必须体现在故事里，hero2 字段必须写出第二主角。没有给出的可以自由发挥，但也要创造一位与主角有关系的第二主角。',
    '10. 整组题里，品牌、广告、植入等商业合作最多出现一题；不要连续两题都写钱、赞助或品牌。其余题要覆盖创作、选角、拍摄、后期、发行、放映、票价、平台、收益等不同环节，让十道题的场景和矛盾尽量多样。',
    '',
    '【十个槽位的选项作用】',
    SLOT_ROLES,
    '',
    QUESTION_VARIETY
  ].join('\n');

  const user = [
    '请为下面这部电影生成完整故事包。',
    '片名：《' + title + '》',
    '故事类型：' + (genre || '（未指定，请自由发挥）'),
    '主角（姓名/身份）：' + (hero || '（未指定，请自由发挥）'),
    '第二主角（姓名/身份）：' + (hero2 || '（未指定，请创造一位与主角有关系的第二主角）'),
    '主要发生地：' + (place || '（未指定，请自由发挥）'),
    '故事基调：' + (tone || '（未指定，请自由发挥）'),
    '一句想法 / 核心冲突：' + (idea || '（未指定，请根据片名自由发挥）'),
    '最想出现的一个细节或场景：' + (detail || '（未指定，请自由发挥）'),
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

function normalizePack(raw, { title, hero2 }) {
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
    hero2: readString(raw.hero2, 'hero2', 40, false) || hero2 || '',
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

function validateStoryDraftInput(body) {
  if (!body || typeof body !== 'object') {
    throw new AiError('AI_BAD_REQUEST', '请求内容不正确。', 400);
  }
  const title = normalizeText(body.title);
  if (!title) {
    throw new AiError('AI_BAD_REQUEST', '请先填写片名。', 400);
  }
  if (title.length > 40) {
    throw new AiError('AI_BAD_REQUEST', '片名请控制在 40 个字以内。', 400);
  }
  const fields = {
    idea: normalizeText(body.idea),
    genre: normalizeText(body.genre),
    hero: normalizeText(body.hero),
    hero2: normalizeText(body.hero2),
    place: normalizeText(body.place),
    tone: normalizeText(body.tone),
    detail: normalizeText(body.detail)
  };
  const limits = {
    idea: ['一句想法', 200],
    genre: ['故事类型', 30],
    hero: ['主角', 40],
    hero2: ['第二主角', 40],
    place: ['主要发生地', 40],
    tone: ['故事基调', 30],
    detail: ['关键细节或场景', 80]
  };
  Object.keys(limits).forEach(function (key) {
    const label = limits[key][0];
    const max = limits[key][1];
    if (fields[key].length > max) {
      throw new AiError('AI_BAD_REQUEST', label + '请控制在 ' + max + ' 个字以内。', 400);
    }
  });

  const feedback = normalizeText(body.feedback);
  if (feedback.length > 1200) {
    throw new AiError('AI_BAD_REQUEST', '修改建议请控制在 1200 个字以内。', 400);
  }

  let previousRaw = body.previousStory;
  if (typeof previousRaw === 'string') previousRaw = { story: previousRaw };
  const previousStory = {};
  if (previousRaw && typeof previousRaw === 'object') {
    const previousLimits = {
      genre: 30,
      story: 1200,
      synopsis: 260,
      hook: 100,
      stakes: 180,
      hero: 40,
      hero2: 40,
      scene: 60,
      place: 40,
      detail: 60,
      community: 40,
      investor: 80
    };
    Object.keys(previousLimits).forEach(function (key) {
      previousStory[key] = normalizeText(previousRaw[key]).slice(0, previousLimits[key]);
    });
  }

  return Object.assign({ title, feedback, previousStory }, fields);
}

function buildStoryMessages(input) {
  const system = [
    '你是一位熟悉中国电影市场与类型片叙事的电影策划，也懂得如何把故事写得适合大学课堂讨论。',
    '你在为课堂互动游戏《开机》写“AI 定制电影故事”。这一步只写故事内容，绝对不要写选择题、题目列表或游戏关卡。',
    '',
    '【输出格式】',
    '只输出一个 JSON 对象，不要 Markdown，不要代码块，不要解释文字。JSON 结构如下：',
    '{"genre":"类型（2-8字）","story":"完整故事内容，300-600字","synopsis":"故事梗概，2-3句，60-120字","hook":"一句话卖点，20-45字","stakes":"这个故事为什么值得被拍、与普通人的文化生活有什么联系，40-90字","hero":"主角姓名或身份","hero2":"第二主角姓名或身份","scene":"最关键的一场戏","place":"主要发生地","detail":"一个能让人记住的具体细节","community":"与故事密切相关的群体","investor":"投资人对这个故事的一句偏见或担忧"}',
    '',
    '【硬性要求】',
    '1. story 必须是一个完整的故事，不是故事梗概：要有开头、人物遇到的具体问题、推进、转折和结尾，300-600字；用自然的中文叙事写出人物、行动、对话或场景，不要写成大纲、分镜或题目。',
    '2. 故事要适合中国大学课堂：积极健康，不涉及真实在世人物、真实导演/演员/公司/平台/学校，不涉及具体政治敏感事件，不涉及暴力、色情、歧视或违法犯罪细节。若片名含有不当内容，保留片名，但把故事处理成中性、可讨论的创作。',
    '3. 故事必须原创；如果片名看起来像现有作品，不要模仿它，另写一个原创故事。人名、公司名、平台名一律虚构。',
    '4. 尊重用户填写的类型、主角、第二主角、发生地、基调和关键细节；凡是用户明确给出的设定，必须体现在故事里。没有给出的可以自由发挥，但也要创造一位与主角有关系的第二主角。',
    '5. 文本精炼：story 300-600字；synopsis 60-120字；hook 20-45字；stakes 40-90字；不要写成长段落。',
    '6. 不要使用花括号占位符；人物和地点直接写具体名字。所有文本使用简体中文。',
    '7. 如果用户提供了“当前故事底稿”和“修改建议”，请把底稿当作基础，只按要求修改相关部分，未被提到的内容尽量保留；最后仍然输出完整故事和所有字段，不要只输出修改片段。',
    '8. 只输出故事，不要生成问题、选项、分数或游戏规则。'
  ].join('\n');

  const prev = input.previousStory || {};
  const prevLines = [];
  if (prev.story) {
    prevLines.push('当前故事底稿：');
    prevLines.push('完整故事：' + prev.story);
    ['synopsis', 'hook', 'stakes', 'hero', 'hero2', 'scene', 'place', 'detail', 'community', 'investor'].forEach(function (key) {
      if (prev[key]) prevLines.push(key + '：' + prev[key]);
    });
  } else {
    prevLines.push('当前故事底稿：无（这是第一次生成故事）。');
  }

  const user = [
    '请为下面这部电影写出完整故事内容；这一步只写故事，不出题。',
    '片名：《' + input.title + '》',
    '故事类型：' + (input.genre || '（未指定，请自由发挥）'),
    '主角（姓名/身份）：' + (input.hero || '（未指定，请自由发挥）'),
    '第二主角（姓名/身份）：' + (input.hero2 || '（未指定，请创造一位与主角有关系的第二主角）'),
    '主要发生地：' + (input.place || '（未指定，请自由发挥）'),
    '故事基调：' + (input.tone || '（未指定，请自由发挥）'),
    '一句想法 / 核心冲突：' + (input.idea || '（未指定，请根据片名自由发挥）'),
    '最想出现的一个细节或场景：' + (input.detail || '（未指定，请自由发挥）'),
    '',
    prevLines.join('\n'),
    '用户的修改建议：' + (input.feedback || '（无，第一次生成）'),
    '',
    '请输出一个完整故事和所有字段，确保故事本身可以独立阅读。'
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ];
}

function normalizeStory(raw, options) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回的不是故事对象。', 502);
  }
  const opts = options || {};
  const hero2Fallback = normalizeText(opts.hero2);
  const pack = {
    key: 'ai-' + Date.now().toString(36),
    label: 'AI 定制',
    title: normalizeText(raw.title) || normalizeText(opts.title),
    genre: readString(raw.genre, 'genre', 30),
    story: readString(raw.story, 'story', 1200),
    synopsis: readString(raw.synopsis, 'synopsis', 260),
    hook: readString(raw.hook, 'hook', 100),
    stakes: readString(raw.stakes, 'stakes', 180),
    hero: readString(raw.hero, 'hero', 40),
    hero2: readString(raw.hero2, 'hero2', 40, false) || hero2Fallback,
    scene: readString(raw.scene, 'scene', 60),
    place: readString(raw.place, 'place', 40),
    detail: readString(raw.detail, 'detail', 60),
    community: readString(raw.community, 'community', 40),
    investor: readString(raw.investor, 'investor', 80),
    questions: [],
    source: 'ai'
  };
  return pack;
}

async function generateStoryDraft(input) {
  const validated = validateStoryDraftInput(input);
  const messages = buildStoryMessages(validated);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rawText = await callModel(messages);
      let raw;
      try {
        raw = extractJson(rawText);
      } catch (_) {
        throw new AiError('AI_BAD_FORMAT', 'AI 返回的内容不是合法 JSON，请重试。', 502);
      }
      return normalizeStory(raw, { title: validated.title, hero2: validated.hero2 });
    } catch (err) {
      lastError = err;
      const retryable = err instanceof AiError && err.code === 'AI_BAD_FORMAT';
      if (!retryable) throw err;
      if (attempt === 0) {
        messages.push({
          role: 'user',
          content: '上一次输出没有通过格式校验：' + err.message + ' 请只输出一个合法 JSON 对象，包含 story 等故事字段，不要输出题目。'
        });
      }
    }
  }
  throw lastError || new AiError('AI_BAD_FORMAT', 'AI 返回的故事格式不正确，请重试。', 502);
}

function validateQuestionsInput(body) {
  if (!body || typeof body !== 'object') {
    throw new AiError('AI_BAD_REQUEST', '请求内容不正确。', 400);
  }
  const source = (body.story && typeof body.story === 'object') ? body.story : body;
  const title = normalizeText(source.title || body.title);
  if (!title) {
    throw new AiError('AI_BAD_REQUEST', '缺少片名。', 400);
  }
  const limits = {
    story: 1200,
    genre: 30,
    synopsis: 260,
    hook: 100,
    stakes: 180,
    hero: 40,
    hero2: 40,
    scene: 60,
    place: 40,
    detail: 60,
    community: 40,
    investor: 80
  };
  const fields = { title };
  Object.keys(limits).forEach(function (key) {
    fields[key] = normalizeText(source[key]).slice(0, limits[key]);
  });
  if (!fields.story) {
    throw new AiError('AI_BAD_REQUEST', '缺少故事内容，请先生成故事。', 400);
  }
  return fields;
}

function buildQuestionsMessages(input) {
  const system = [
    '你是一位熟悉中国电影市场与类型片叙事的电影策划，也懂得如何把故事写得适合大学课堂讨论。',
    '现在故事已经确定。你要根据这个最终故事，为课堂互动游戏《开机》写 10 道选择题；不要重写故事，不要添加新的故事设定。',
    '',
    '【输出格式】',
    '只输出一个 JSON 对象，不要 Markdown，不要代码块，不要解释文字。JSON 结构如下：',
    '{"questions":[{"text":"题干","options":[{"label":"A选项文字（不含A/B/C编号）","result":"选择后的后果"},{"label":"B选项文字（不含B/C编号）","result":"选择后的后果"},{"label":"C选项文字（不含A/B/C编号）","result":"选择后的后果"}]}]}',
    '',
    '【硬性要求】',
    '1. questions 必须正好 10 道，每道题的 options 必须是恰好包含 3 个对象的数组，顺序为 A、B、C；不能少选项，不能多写 D 选项，不能把选项写成字符串。',
    '2. 每道题的三个选项必须依次符合下面列出的作用；不要输出分数、权重、delta 或额外字段。',
    '3. 每道题都要长在最终故事的具体世界里：题干、选项、后果里要出现故事的人物、地点、关系、职业、物件或行业细节；不要写成适用于任何电影的通用题。',
    '4. 10 道题按电影生产流程推进：立项→拍摄资源/资金→选角→关键场景→后期/版本→试映→发行→票价→平台/版权→收益分配。',
    '5. 故事要适合中国大学课堂：不涉及真实在世人物、真实导演/演员/公司/平台/学校，不涉及具体政治敏感事件，不涉及暴力、色情、歧视或违法犯罪细节。人名、公司名、平台名一律虚构。',
    '6. 文本精炼：题干 30-90字；选项 label 8-30字；后果 result 20-70字。不要写成长段落。',
    '7. 不要使用花括号占位符；人物和地点直接写具体名字。所有文本使用简体中文。',
    '8. 整组题里，品牌、广告、植入等商业合作最多出现一题；不要连续两题都写钱、赞助或品牌。其余题要覆盖创作、选角、拍摄、后期、发行、放映、票价、平台、收益等不同环节，让十道题的场景和矛盾尽量多样。',
    '',
    '【十个槽位的选项作用】',
    SLOT_ROLES,
    '',
    QUESTION_VARIETY
  ].join('\n');

  const user = [
    '请基于下面这个已经确定的电影故事，生成 10 道选择题。',
    '电影：《' + input.title + '》',
    '故事类型：' + (input.genre || '（未提供）'),
    '主角：' + (input.hero || '（未提供）'),
    '第二主角：' + (input.hero2 || '（未提供）'),
    '主要发生地：' + (input.place || '（未提供）'),
    '完整故事内容：' + input.story,
    '故事梗概：' + (input.synopsis || '（未提供）'),
    '核心细节：' + (input.detail || '（未提供）'),
    '相关群体：' + (input.community || '（未提供）'),
    '投资人的偏见：' + (input.investor || '（未提供）'),
    '',
    '请特别注意：题目必须来自上面这个故事，不要改动故事主线；10道题的 A/B/C 选项必须分别对应上面十个槽位的 A/B/C 作用。'
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ];
}

function normalizeOptionList(options, prefix) {
  let list = options;
  if (list && typeof list === 'object' && !Array.isArray(list)) {
    const source = list;
    list = ['A', 'B', 'C'].map(function (key) {
      if (source[key] !== undefined) return source[key];
      return source[key.toLowerCase()];
    }).filter(function (v) { return v !== undefined; });
  }
  if (!Array.isArray(list)) {
    throw new AiError('AI_BAD_FORMAT', prefix + '选项格式不正确。', 502);
  }
  if (list.length > 3) list = list.slice(0, 3);
  if (list.length !== 3) {
    throw new AiError('AI_BAD_FORMAT', prefix + '不是 3 个选项。', 502);
  }
  return list.map(function (opt, oi) {
    if (!opt || typeof opt !== 'object') {
      throw new AiError('AI_BAD_FORMAT', prefix + '选项格式不正确。', 502);
    }
    const label = readString(opt.label, prefix + 'options[' + oi + '].label', 80)
      .replace(/^\s*[A-Ca-c]\s*[.、:：)）]\s*/, '');
    return {
      label: label,
      result: readString(opt.result, prefix + 'options[' + oi + '].result', 160)
    };
  });
}

function normalizeQuestions(raw) {
  let questions;
  if (Array.isArray(raw)) questions = raw;
  else if (raw && Array.isArray(raw.questions)) questions = raw.questions;
  else throw new AiError('AI_BAD_FORMAT', 'AI 返回的不是题目对象。', 502);
  if (questions.length !== 10) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回的题目不是 10 道。', 502);
  }
  return questions.map(function (q, qi) {
    if (!q || typeof q !== 'object') {
      throw new AiError('AI_BAD_FORMAT', 'AI 返回的第 ' + (qi + 1) + ' 题格式不正确。', 502);
    }
    const text = readString(q.text, 'questions[' + qi + '].text', 180);
    const prefix = 'AI 返回的第 ' + (qi + 1) + ' 题';
    const options = normalizeOptionList(q.options, prefix);
    return { text: text, options: options };
  });
}

async function generateQuestions(input) {
  const validated = validateQuestionsInput(input);
  const messages = buildQuestionsMessages(validated);
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rawText = await callModel(messages);
      let raw;
      try {
        raw = extractJson(rawText);
      } catch (_) {
        throw new AiError('AI_BAD_FORMAT', 'AI 返回的内容不是合法 JSON，请重试。', 502);
      }
      return { questions: normalizeQuestions(raw) };
    } catch (err) {
      lastError = err;
      const retryable = err instanceof AiError && err.code === 'AI_BAD_FORMAT';
      if (!retryable) throw err;
      if (attempt === 0) {
        messages.push({
          role: 'user',
          content: '上一次输出没有通过格式校验：' + err.message + ' 请只输出一个合法 JSON 对象，questions 正好 10 道，每道题的 options 正好 3 个对象（A/B/C 齐全）。'
        });
      }
    }
  }
  throw lastError || new AiError('AI_BAD_FORMAT', 'AI 返回的题目格式不正确，请重试。', 502);
}

function validateRegenerateInput(body) {
  if (!body || typeof body !== 'object') {
    throw new AiError('AI_BAD_REQUEST', '请求内容不正确。', 400);
  }
  const title = normalizeText(body.title);
  if (!title) {
    throw new AiError('AI_BAD_REQUEST', '请先填写片名。', 400);
  }
  if (title.length > 40) {
    throw new AiError('AI_BAD_REQUEST', '片名请控制在 40 个字以内。', 400);
  }
  const index = Number(body.index);
  if (!Number.isInteger(index) || index < 0 || index > 9) {
    throw new AiError('AI_BAD_REQUEST', '题目序号不正确。', 400);
  }
  const feedback = normalizeText(body.feedback);
  if (!feedback) {
    throw new AiError('AI_BAD_REQUEST', '请先写一点修改意见。', 400);
  }
  if (feedback.length > 600) {
    throw new AiError('AI_BAD_REQUEST', '反馈请控制在 600 个字以内。', 400);
  }

  const q = (body.question && typeof body.question === 'object') ? body.question : {};
  const currentText = normalizeText(q.text);
  if (!currentText) {
    throw new AiError('AI_BAD_REQUEST', '缺少当前题目内容。', 400);
  }
  if (currentText.length > 180) {
    throw new AiError('AI_BAD_REQUEST', '当前题目内容过长。', 400);
  }
  const currentOptions = [];
  if (Array.isArray(q.options)) {
    q.options.slice(0, 3).forEach(function (opt) {
      if (!opt || typeof opt !== 'object') return;
      const label = normalizeText(opt.label);
      const result = normalizeText(opt.result);
      if (label || result) {
        currentOptions.push({
          label: label.slice(0, 80),
          result: result.slice(0, 160)
        });
      }
    });
  }

  const source = (body.story && typeof body.story === 'object') ? body.story : {};
  const story = {};
  const storyLimits = {
    genre: 30,
    story: 1200,
    synopsis: 260,
    hook: 100,
    stakes: 180,
    hero: 40,
    hero2: 40,
    scene: 60,
    place: 40,
    detail: 60,
    community: 40,
    investor: 80
  };
  Object.keys(storyLimits).forEach(function (key) {
    story[key] = normalizeText(source[key]).slice(0, storyLimits[key]);
  });

  return {
    title: title,
    index: index,
    feedback: feedback,
    currentQuestion: { text: currentText, options: currentOptions },
    story: story
  };
}

function buildRegenerateMessages(input) {
  const role = SLOT_ROLE_LIST[input.index];
  const story = input.story || {};
  const current = input.currentQuestion;
  const currentOptions = current.options.length
    ? current.options.map(function (opt, i) {
      return 'ABC'[i] + '. ' + (opt.label || '（无）') + (opt.result ? ' → ' + opt.result : '');
    }).join('\n')
    : '（未提供）';

  const system = [
    '你是一位熟悉中国电影市场与类型片叙事的电影策划，也懂得如何把故事写得适合大学课堂讨论。',
    '现在你在为课堂互动游戏《开机》修订一道已经生成的选择题。学生正在玩 AI 定制故事，他们要纠正这道题里不符合自己意图的地方。',
    '只输出一个 JSON 对象，不要 Markdown，不要代码块，不要解释文字。格式如下：',
    '{"text":"题干","options":[{"label":"A选项文字（不含A/B/C编号）","result":"选择后的后果"},{"label":"B选项文字（不含A/B/C编号）","result":"选择后的后果"},{"label":"C选项文字（不含A/B/C编号）","result":"选择后的后果"}]}',
    '',
    '【硬性要求】',
    '1. 只重写这一道题，不要输出故事简介、其它题目、分数、权重、delta 或多余字段。',
    '2. options 必须正好 3 个对象，顺序为 A、B、C；不能少选项，不能多写 D 选项，不能把选项写成字符串。',
    '3. 这道题在原故事中的槽位作用：' + role,
    '4. 必须认真采纳用户反馈：用户说哪里不对、想改成什么，就在这道题里改掉；反馈没有提到的部分尽量保留原题设定和故事的具体人物、地点、职业、物件。',
    '5. 题干、选项、后果都要长在故事里，不能写成“投资人要求改剧本”这种适用于任何电影的通用题；重写后要换一个更具体的冲突场景，不要只把原题换措辞。',
    '6. 不要使用花括号占位符；所有文本使用简体中文；不要写真实在世人物、真实导演/演员/公司/平台/学校，不涉及具体政治敏感事件、暴力、色情、歧视或违法犯罪细节。',
    '7. 文本精炼：题干 30-90 字；选项 label 8-30 字；后果 result 20-70 字。',
    '8. 不要在 label 开头写 A、B、C 编号。'
  ].join('\n');

  const user = [
    '电影：《' + input.title + '》',
    '故事类型：' + (story.genre || '（未提供）'),
    '完整故事内容：' + (story.story || '（未提供）'),
    '故事梗概：' + (story.synopsis || '（未提供）'),
    '主角：' + (story.hero || '（未提供）'),
    '第二主角：' + (story.hero2 || '（未提供）'),
    '关键场景：' + (story.scene || '（未提供）'),
    '主要发生地：' + (story.place || '（未提供）'),
    '关键细节：' + (story.detail || '（未提供）'),
    '相关群体：' + (story.community || '（未提供）'),
    '投资人的偏见：' + (story.investor || '（未提供）'),
    '',
    '当前是第 ' + (input.index + 1) + ' 题：',
    '题干：' + current.text,
    '当前选项：',
    currentOptions,
    '',
    '用户对这道题的反馈：' + input.feedback,
    '',
    '请只重写第 ' + (input.index + 1) + ' 题，改正用户指出的问题，并保持 A/B/C 选项在本槽位中的作用，输出 JSON。'
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ];
}

function normalizeQuestion(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AiError('AI_BAD_FORMAT', 'AI 返回的不是一道题。', 502);
  }
  const q = (raw.question && typeof raw.question === 'object' && !Array.isArray(raw.question)) ? raw.question : raw;
  const text = readString(q.text, 'text', 180);
  const options = normalizeOptionList(q.options, 'AI 返回的重写题目');
  return { text: text, options: options };
}

async function regenerateQuestion(input) {
  const fields = validateRegenerateInput(input);
  const messages = buildRegenerateMessages(fields);
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rawText = await callModel(messages);
      let raw;
      try {
        raw = extractJson(rawText);
      } catch (_) {
        throw new AiError('AI_BAD_FORMAT', 'AI 返回的内容不是合法 JSON，请重试。', 502);
      }
      return normalizeQuestion(raw);
    } catch (err) {
      lastError = err;
      const retryable = err instanceof AiError && err.code === 'AI_BAD_FORMAT';
      if (!retryable) throw err;
      if (attempt === 0) {
        messages.push({
          role: 'user',
          content: '上一次输出没有通过格式校验：' + err.message + ' 请只输出一个 JSON 对象，包含 text 和 options（3 个对象），不要输出 JSON 以外的文字。'
        });
      }
    }
  }
  throw lastError || new AiError('AI_BAD_FORMAT', 'AI 返回的题目格式不正确，请重试。', 502);
}

function getCacheKey(fields) {
  return JSON.stringify([
    fields.title,
    fields.idea,
    fields.genre,
    fields.hero,
    fields.hero2,
    fields.place,
    fields.tone,
    fields.detail
  ].map(function (v) { return String(v || '').replace(/\s+/g, ''); }));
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
  const inputFields = validateGenerateInput(input);
  const { title, hero2, force } = inputFields;
  const key = getCacheKey(inputFields);
  const cached = force ? null : cacheGet(key);
  if (cached) return Object.assign({}, cached, { cached: true });

  const messages = buildMessages(inputFields);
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
      const pack = normalizePack(raw, { title, hero2 });
      cacheSet(key, pack);
      return pack;
    } catch (err) {
      lastError = err;
      const retryable = err instanceof AiError && err.code === 'AI_BAD_FORMAT';
      if (!retryable) throw err;
      if (attempt === 0) {
        messages.push({
          role: 'user',
          content: '上一次输出没有通过格式校验：' + err.message + ' 请重新输出完整、合法的 JSON 对象，确保 questions 正好 10 道，每道题的 options 正好 3 个对象（A/B/C 齐全），不要输出 JSON 以外的文字。'
        });
      }
    }
  }
  throw lastError || new AiError('AI_BAD_FORMAT', 'AI 返回的故事格式不正确，请重试。', 502);
}

module.exports = {
  AiError,
  generateStoryPack,
  generateStoryDraft,
  generateQuestions,
  regenerateQuestion,
  validateGenerateInput,
  validateStoryDraftInput,
  validateQuestionsInput,
  validateRegenerateInput,
  isAiConfigured,
  buildMessages,
  buildStoryMessages,
  buildQuestionsMessages,
  buildRegenerateMessages,
  normalizePack,
  normalizeStory,
  normalizeQuestions,
  normalizeQuestion,
  extractJson
};
