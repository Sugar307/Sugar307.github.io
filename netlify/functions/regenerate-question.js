'use strict';

const { regenerateQuestion, AiError } = require('../../lib/ai');

const headers = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: Object.assign({}, headers, { Allow: 'POST' }),
      body: JSON.stringify({ error: 'METHOD_NOT_ALLOWED', message: '只支持 POST。' })
    };
  }

  let body;
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch (_) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'AI_BAD_REQUEST', message: '请求内容不是合法的 JSON。' })
    };
  }

  try {
    const question = await regenerateQuestion(body);
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(question)
    };
  } catch (err) {
    if (err instanceof AiError) {
      if (err.detail) console.error('[ai] ' + err.code + ': ' + err.detail);
      return {
        statusCode: err.status,
        headers,
        body: JSON.stringify({ error: err.code, message: err.message })
      };
    }
    console.error('[netlify/functions/regenerate-question]', err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'SERVER_ERROR', message: '服务器开了个小差，请稍后重试。' })
    };
  }
};
