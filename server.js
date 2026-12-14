'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');

// 先读取本地 .env（仅本地开发用；线上平台在控制台配置环境变量）
loadEnv(path.join(ROOT, '.env'));
const PORT = Number(process.env.PORT || 3000);

const {
  generateStoryPack,
  generateStoryDraft,
  generateQuestions,
  regenerateQuestion,
  AiError,
  isAiConfigured
} = require('./lib/ai');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (!key) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function safePath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch (_) {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const rel = decoded.replace(/^\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + path.sep)) return null;
  return full;
}

function serveStatic(req, res, pathname) {
  let file;
  if (pathname === '/' || pathname === '') {
    file = path.join(PUBLIC_DIR, 'index.html');
  } else {
    file = safePath(pathname);
  }
  if (!file) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      // 单页应用：未知且无扩展名的路径回退到 index.html
      if (!path.extname(pathname)) {
        file = path.join(PUBLIC_DIR, 'index.html');
        fs.readFile(file, (err2, buf) => {
          if (err2) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
          }
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
          res.end(buf);
        });
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'no-cache'
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(file).pipe(res);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > 32 * 1024) {
        tooLarge = true;
        chunks.length = 0;
        reject(new AiError('AI_TOO_LARGE', '请求内容过大。', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

async function handleGenerate(req, res) {
  try {
    const raw = await readBody(req);
    let body;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw new AiError('AI_BAD_REQUEST', '请求格式不正确。', 400);
    }
    const pack = await generateStoryPack(body);
    sendJson(res, 200, pack);
  } catch (err) {
    if (err instanceof AiError) {
      if (err.detail) console.error('[ai] ' + err.code + ': ' + err.detail);
      sendJson(res, err.status, { error: err.code, message: err.message });
    } else {
      console.error('[server]', err);
      sendJson(res, 500, { error: 'SERVER_ERROR', message: '服务器开了个小差，请稍后重试。' });
    }
  }
}

async function handleGenerateStoryDraft(req, res) {
  try {
    const raw = await readBody(req);
    let body;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw new AiError('AI_BAD_REQUEST', '请求格式不正确。', 400);
    }
    const story = await generateStoryDraft(body);
    sendJson(res, 200, story);
  } catch (err) {
    if (err instanceof AiError) {
      if (err.detail) console.error('[ai] ' + err.code + ': ' + err.detail);
      sendJson(res, err.status, { error: err.code, message: err.message });
    } else {
      console.error('[server]', err);
      sendJson(res, 500, { error: 'SERVER_ERROR', message: '服务器开了个小差，请稍后重试。' });
    }
  }
}

async function handleGenerateQuestions(req, res) {
  try {
    const raw = await readBody(req);
    let body;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw new AiError('AI_BAD_REQUEST', '请求格式不正确。', 400);
    }
    const result = await generateQuestions(body);
    sendJson(res, 200, result);
  } catch (err) {
    if (err instanceof AiError) {
      if (err.detail) console.error('[ai] ' + err.code + ': ' + err.detail);
      sendJson(res, err.status, { error: err.code, message: err.message });
    } else {
      console.error('[server]', err);
      sendJson(res, 500, { error: 'SERVER_ERROR', message: '服务器开了个小差，请稍后重试。' });
    }
  }
}

async function handleRegenerateQuestion(req, res) {
  try {
    const raw = await readBody(req);
    let body;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch (_) {
      throw new AiError('AI_BAD_REQUEST', '请求格式不正确。', 400);
    }
    const question = await regenerateQuestion(body);
    sendJson(res, 200, question);
  } catch (err) {
    if (err instanceof AiError) {
      if (err.detail) console.error('[ai] ' + err.code + ': ' + err.detail);
      sendJson(res, err.status, { error: err.code, message: err.message });
    } else {
      console.error('[server]', err);
      sendJson(res, 500, { error: 'SERVER_ERROR', message: '服务器开了个小差，请稍后重试。' });
    }
  }
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (_) {
    sendJson(res, 400, { error: 'BAD_URL', message: '请求地址不正确。' });
    return;
  }

  if (url.pathname === '/api/health') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '只支持 GET。' });
      return;
    }
    sendJson(res, 200, { ok: true, aiConfigured: isAiConfigured(), provider: 'deepseek-compatible' });
    return;
  }

  if (url.pathname === '/api/generate-story') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '只支持 POST。' });
      return;
    }
    await handleGenerate(req, res);
    return;
  }

  if (url.pathname === '/api/generate-story-draft') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '只支持 POST。' });
      return;
    }
    await handleGenerateStoryDraft(req, res);
    return;
  }

  if (url.pathname === '/api/generate-questions') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '只支持 POST。' });
      return;
    }
    await handleGenerateQuestions(req, res);
    return;
  }

  if (url.pathname === '/api/regenerate-question') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: '只支持 POST。' });
      return;
    }
    await handleRegenerateQuestion(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log('开机互动站已启动：http://localhost:' + PORT);
  console.log('AI 定制：' + (isAiConfigured() ? '已配置' : '未配置（内置故事仍可正常游玩）'));
});
