import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './src/configLoader.mjs';
import { HelpdeskAssistant } from './src/assistant.mjs';
import { SqliteStore } from './src/store.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export function createAppServer({ dbPath } = {}) {
  const store = dbPath ? new SqliteStore(dbPath) : new SqliteStore();
  const assistant = new HelpdeskAssistant({ store });
  const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, { status: 'ok' });
    }

    if (req.method === 'GET' && url.pathname === '/api/bootstrap') {
      return sendJson(res, 200, assistant.getDashboardData());
    }

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      try {
        const body = await readBody(req);
        const result = await assistant.handleMessage({
          username: body.username,
          message: String(body.message || ''),
          simulateTicketTimeoutOnce: Boolean(body.simulateTicketTimeoutOnce)
        });
        if (result.error) return sendJson(res, result.statusCode || 400, result);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/override') {
      try {
        const body = await readBody(req);
        const result = assistant.overrideConversation(body);
        if (result.error) return sendJson(res, 400, result);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'PATCH' && url.pathname.startsWith('/api/tickets/')) {
      try {
        const ticketId = decodeURIComponent(url.pathname.slice('/api/tickets/'.length));
        const body = await readBody(req);
        const result = assistant.updateTicketStatus({
          ticketId,
          status: body.status,
          actor: body.actor || 'helpdesk-lead'
        });
        if (result.error) return sendJson(res, 400, result);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    const safePath = url.pathname === '/' ? '/index.html' : url.pathname;
    const fullPath = path.join(PUBLIC_DIR, path.normalize(safePath));
    if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(fullPath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(fullPath).pipe(res);
  });
}

if (process.argv[1]?.endsWith('server.js')) {
  const server = createAppServer();
  const PORT = Number(process.env.PORT || 3000);
  const HOST = process.env.HOST || '127.0.0.1';
  server.listen(PORT, HOST, () => {
    console.log(`IT Helpdesk AI Assistant running on http://${HOST}:${PORT}`);
  });
}
