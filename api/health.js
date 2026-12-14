'use strict';

const { isAiConfigured } = require('../lib/ai');

module.exports = function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: '只支持 GET。' });
    return;
  }
  res.status(200).json({ ok: true, aiConfigured: isAiConfigured(), provider: 'deepseek-compatible' });
};
