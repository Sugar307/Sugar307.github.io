'use strict';

const { isAiConfigured } = require('../../lib/ai');

const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers: Object.assign({}, headers, { Allow: 'GET' }),
      body: JSON.stringify({ error: 'METHOD_NOT_ALLOWED', message: '只支持 GET。' })
    };
  }

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      ok: true,
      aiConfigured: isAiConfigured(),
      provider: 'deepseek-compatible'
    })
  };
};
