'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadEnvFile } = require('./lib/env');
const { generateReply } = require('./lib/bot');
const {
  DEFAULT_GRAPH_VERSION,
  verifyWebhookChallenge,
  verifySignature,
  createWhatsAppHandler
} = require('./lib/whatsapp');

const ROOT_DIR = __dirname;
loadEnvFile(path.join(ROOT_DIR, '.env'));

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DEFAULT_DATA_DIR = path.join(ROOT_DIR, 'data');

const SESSION_COOKIE = 'omran_staff_session';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    ...extraHeaders
  });
  res.end(body);
}

function sendText(res, statusCode, text, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });
  res.end(String(text));
}

function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readBody(req, maxBytes = 100 * 1024) {
  const rawBuffer = await readRawBody(req, maxBytes);
  const raw = rawBuffer.toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('INVALID_JSON');
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    cookies[key] = val;
  }
  return cookies;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function serveStaticFile(res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR))) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin'
    });
    res.end(content);
  });
}

function normalizePhone(phone) {
  const arabicDigits = {
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
  };
  return String(phone || '')
    .replace(/[٠-٩]/g, (d) => arabicDigits[d] ?? d)
    .replace(/[^\d+]/g, '');
}

function createApp(options = {}) {
  const dataDir = options.dataDir || DEFAULT_DATA_DIR;
  const projectsFile = options.projectsFile || path.join(DEFAULT_DATA_DIR, 'projects.json');
  const leadsFile = options.leadsFile || path.join(dataDir, 'leads.json');
  const waDedupFile = options.waDedupFile !== undefined
    ? options.waDedupFile
    : path.join(dataDir, 'wa-dedup.json');
  const waSessionsFile = options.waSessionsFile !== undefined
    ? options.waSessionsFile
    : path.join(dataDir, 'wa-sessions.json');

  const staffUser = options.staffUser ?? process.env.STAFF_USER ?? 'admin';
  const staffPass = options.staffPass ?? process.env.STAFF_PASS ?? 'omran2026';

  const whatsappVerifyToken = options.whatsappVerifyToken ?? process.env.WHATSAPP_VERIFY_TOKEN ?? '';
  const whatsappAppSecret = options.whatsappAppSecret ?? process.env.WHATSAPP_APP_SECRET ?? '';
  const whatsappAccessToken = options.whatsappAccessToken ?? process.env.WHATSAPP_ACCESS_TOKEN ?? '';
  const whatsappGraphVersion = options.whatsappGraphVersion ?? process.env.WHATSAPP_GRAPH_VERSION ?? DEFAULT_GRAPH_VERSION;
  const whatsappDryRun = options.whatsappDryRun ?? (String(process.env.WHATSAPP_DRY_RUN || '').toLowerCase() === 'true');
  const logger = options.logger || console;

  const sessions = new Map(); // token -> { username, createdAt }

  function ensureDataDir() {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    if (!fs.existsSync(leadsFile)) fs.writeFileSync(leadsFile, '[]\n', 'utf8');
  }

  function readProjectsData() {
    const raw = fs.readFileSync(projectsFile, 'utf8');
    return JSON.parse(raw);
  }

  function readLeads() {
    ensureDataDir();
    try {
      const raw = fs.readFileSync(leadsFile, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLeads(leads) {
    ensureDataDir();
    const tmpFile = `${leadsFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(leads, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpFile, leadsFile);
  }

  function createLead({
    source = 'web',
    name,
    phone,
    consent = true,
    projectId = null,
    projectName = null,
    lastQuestion = '',
    summary = ''
  }) {
    const data = readProjectsData();
    const projectObj = projectId
      ? data.projects.find((p) => p.id === String(projectId))
      : null;

    const normalizedSource = source === 'whatsapp' ? 'whatsapp' : 'web';

    const lead = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      status: 'new',
      source: normalizedSource,
      name: String(name || '').trim().slice(0, 120) || (normalizedSource === 'whatsapp' ? 'عميل واتساب' : 'عميل'),
      phone: String(phone || '').trim().slice(0, 40),
      consent: consent === true,
      projectId: projectObj ? projectObj.id : null,
      projectName: projectObj
        ? projectObj.name
        : (projectName ? String(projectName).slice(0, 80) : 'غير محدد'),
      lastQuestion: String(lastQuestion || '').trim().slice(0, 400) || 'لا يوجد',
      summary: String(summary || '').trim().slice(0, 1200) || 'العميل طلب متابعة من غير رسائل سابقة.'
    };

    const leads = readLeads();
    leads.unshift(lead);
    writeLeads(leads);
    return lead;
  }

  const waHandler = createWhatsAppHandler({
    getProjectsData: readProjectsData,
    createLead,
    dedupFile: waDedupFile,
    sessionsFile: waSessionsFile,
    sendMessage: options.sendWhatsAppMessage || null,
    graphVersion: whatsappGraphVersion,
    accessToken: whatsappAccessToken,
    dryRun: whatsappDryRun,
    logger
  });

  function getAuthenticatedSession(req) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    return { token, ...session };
  }

  async function handleWebhookRequest(req, res, url) {
    if (req.method === 'GET') {
      const result = verifyWebhookChallenge(url.searchParams, whatsappVerifyToken);
      if (!result.ok) {
        return sendText(res, result.status, result.error);
      }
      return sendText(res, 200, result.challenge);
    }

    if (req.method === 'POST') {
      if (!whatsappAppSecret) {
        return sendJson(res, 503, { error: 'WHATSAPP_APP_SECRET is not configured.' });
      }

      const rawBody = await readRawBody(req, 1024 * 1024);
      const signature = req.headers['x-hub-signature-256'];
      if (!verifySignature(rawBody, signature, whatsappAppSecret)) {
        return sendJson(res, 401, { error: 'Invalid webhook signature.' });
      }

      let payload;
      try {
        payload = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};
      } catch {
        return sendJson(res, 400, { error: 'Invalid JSON payload.' });
      }

      const results = await waHandler.handleWebhookPayload(payload);
      return sendJson(res, 200, { ok: true, resultsCount: results.length });
    }

    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  const webhookOnlyHandler = async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    try {
      if (pathname === '/webhooks/whatsapp') {
        return await handleWebhookRequest(req, res, url);
      }
      return sendJson(res, 404, { error: 'Not found.' });
    } catch (err) {
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { error: 'Payload too large.' });
      }
      logger.error('Webhook server error:', err.message);
      return sendJson(res, 500, { error: 'Internal server error.' });
    }
  };

  const mainHandler = async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // Meta WhatsApp Cloud API Webhook
      if (pathname === '/webhooks/whatsapp' || pathname === '/webhooks/whatsapp/') {
        return await handleWebhookRequest(req, res, url);
      }

      // Public API: get company & projects data from single file
      if (req.method === 'GET' && pathname === '/api/data') {
        const data = readProjectsData();
        return sendJson(res, 200, data);
      }

      // Public API: chatbot endpoint
      if (req.method === 'POST' && pathname === '/api/chat') {
        const body = await readBody(req);
        const data = readProjectsData();
        const message = String(body.message || '').trim();
        const lastProjectId = body.lastProjectId ? String(body.lastProjectId) : null;
        const result = generateReply(message, lastProjectId, data);
        const project = result.lastProjectId
          ? data.projects.find((p) => p.id === result.lastProjectId)
          : null;
        return sendJson(res, 200, {
          ...result,
          projectName: project ? project.name : null
        });
      }

      // Public API: create follow-up lead from website
      if (req.method === 'POST' && pathname === '/api/leads') {
        const body = await readBody(req);
        const name = String(body.name || '').trim();
        const rawPhone = String(body.phone || '').trim();
        const cleanPhone = normalizePhone(rawPhone);
        const consent = body.consent === true;

        if (name.length < 2) {
          return sendJson(res, 400, { error: 'من فضلك اكتب اسمك بالكامل (حرفين على الأقل).' });
        }
        if (cleanPhone.replace(/\D/g, '').length < 8) {
          return sendJson(res, 400, { error: 'من فضلك اكتب رقم موبايل صحيح.' });
        }
        if (!consent) {
          return sendJson(res, 400, { error: 'لازم توافق على التواصل عشان نقدر نسجل طلبك.' });
        }

        const lead = createLead({
          source: 'web',
          name,
          phone: rawPhone,
          consent: true,
          projectId: body.projectId || null,
          projectName: body.projectName || null,
          lastQuestion: body.lastQuestion || '',
          summary: body.summary || ''
        });

        return sendJson(res, 201, { ok: true, leadId: lead.id, createdAt: lead.createdAt });
      }

      // Staff auth endpoints
      if (req.method === 'POST' && pathname === '/api/staff/login') {
        const body = await readBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');

        if (!safeEqual(username, staffUser) || !safeEqual(password, staffPass)) {
          return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        sessions.set(token, { username: staffUser, createdAt: new Date().toISOString() });

        return sendJson(
          res,
          200,
          { ok: true, username: staffUser },
          { 'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/` }
        );
      }

      if (req.method === 'POST' && pathname === '/api/staff/logout') {
        const session = getAuthenticatedSession(req);
        if (session) sessions.delete(session.token);
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` }
        );
      }

      if (req.method === 'GET' && pathname === '/api/staff/me') {
        const session = getAuthenticatedSession(req);
        if (!session) return sendJson(res, 401, { authenticated: false });
        return sendJson(res, 200, { authenticated: true, username: session.username });
      }

      // Protected Staff APIs
      if (req.method === 'GET' && pathname === '/api/leads') {
        const session = getAuthenticatedSession(req);
        if (!session) {
          return sendJson(res, 401, { error: 'غير مصرح. سجل الدخول أولاً.' });
        }
        const leads = readLeads();
        return sendJson(res, 200, { leads });
      }

      const leadIdMatch = pathname.match(/^\/api\/leads\/([a-zA-Z0-9-]+)$/);
      if (leadIdMatch && req.method === 'PATCH') {
        const session = getAuthenticatedSession(req);
        if (!session) {
          return sendJson(res, 401, { error: 'غير مصرح.' });
        }
        const body = await readBody(req);
        const status = body.status === 'contacted' ? 'contacted' : 'new';
        const leads = readLeads();
        const idx = leads.findIndex((l) => l.id === leadIdMatch[1]);
        if (idx === -1) return sendJson(res, 404, { error: 'الطلب غير موجود.' });
        leads[idx].status = status;
        leads[idx].updatedAt = new Date().toISOString();
        writeLeads(leads);
        return sendJson(res, 200, { ok: true, lead: leads[idx] });
      }

      if (leadIdMatch && req.method === 'DELETE') {
        const session = getAuthenticatedSession(req);
        if (!session) {
          return sendJson(res, 401, { error: 'غير مصرح.' });
        }
        const leads = readLeads();
        const filtered = leads.filter((l) => l.id !== leadIdMatch[1]);
        if (filtered.length === leads.length) {
          return sendJson(res, 404, { error: 'الطلب غير موجود.' });
        }
        writeLeads(filtered);
        return sendJson(res, 200, { ok: true });
      }

      // Page routes
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }

      if (req.method === 'GET' && (pathname === '/staff' || pathname === '/staff/')) {
        return serveStaticFile(res, path.join(PUBLIC_DIR, 'staff.html'));
      }

      // Static assets
      if (req.method === 'GET' && pathname.startsWith('/')) {
        const assetPath = path.join(PUBLIC_DIR, pathname);
        if (fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
          return serveStaticFile(res, assetPath);
        }
      }

      sendJson(res, 404, { error: 'المسار غير موجود.' });
    } catch (err) {
      if (err.message === 'INVALID_JSON') {
        return sendJson(res, 400, { error: 'البيانات المرسلة غير صالحة.' });
      }
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { error: 'حجم البيانات أكبر من المسموح.' });
      }
      logger.error('Server error:', err.message);
      sendJson(res, 500, { error: 'حصل خطأ غير متوقع في السيرفر.' });
    }
  };

  ensureDataDir();

  return {
    server: http.createServer(mainHandler),
    webhookOnlyServer: http.createServer(webhookOnlyHandler),
    waHandler,
    readLeads,
    createLead
  };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 3000);
  const HOST = process.env.HOST || '0.0.0.0';
  const WEBHOOK_PORT = process.env.WHATSAPP_WEBHOOK_PORT ? Number(process.env.WHATSAPP_WEBHOOK_PORT) : null;

  const app = createApp();
  app.server.listen(PORT, HOST, () => {
    const waReady = Boolean(
      process.env.WHATSAPP_VERIFY_TOKEN &&
      process.env.WHATSAPP_APP_SECRET &&
      (process.env.WHATSAPP_ACCESS_TOKEN || String(process.env.WHATSAPP_DRY_RUN || '').toLowerCase() === 'true')
    );
    const graphVer = process.env.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
    console.log(`Omran Real Estate Chatbot listening on http://${HOST}:${PORT}`);
    console.log(`Customer UI: /  |  Staff Panel: /staff`);
    console.log(`WhatsApp Webhook path: /webhooks/whatsapp (Graph API: ${graphVer}, configured: ${waReady ? 'yes' : 'no'})`);
  });

  if (WEBHOOK_PORT && Number.isFinite(WEBHOOK_PORT) && WEBHOOK_PORT > 0) {
    app.webhookOnlyServer.listen(WEBHOOK_PORT, '127.0.0.1', () => {
      console.log(`Webhook-only listener active on http://127.0.0.1:${WEBHOOK_PORT}/webhooks/whatsapp (/staff is NOT exposed here)`);
    });
  }
}

module.exports = { createApp };
