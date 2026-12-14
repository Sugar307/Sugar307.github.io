'use strict';

const { generateStoryDraft, AiError } = require('../lib/ai');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: '只支持 POST。' });
    return;
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      body = body ? JSON.parse(body) : {};
    }
    if (!body || typeof body !== 'object') body = {};
    const story = await generateStoryDraft(body);
    res.status(200).json(story);
  } catch (err) {
    if (err instanceof AiError) {
      if (err.detail) console.error('[ai] ' + err.code + ': ' + err.detail);
      res.status(err.status).json({ error: err.code, message: err.message });
    } else {
      console.error('[api/generate-story-draft]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: '服务器开了个小差，请稍后重试。' });
    }
  }
};
