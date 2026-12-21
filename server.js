'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { generateReply } = require('./lib/bot');

const PORT = Number(process.env.PORT || 3000);
const STAFF_USER = process.env.STAFF_USER || 'admin';
const STAFF_PASS = process.env.STAFF_PASS || 'omran2026';

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');
const LEADS_FILE = path.join(DATA_DIR, 'leads.json');

const SESSION_COOKIE = 'omran_staff_session';
const sessions = new Map(); // token -> { username, createdAt }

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

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(LEADS_FILE)) fs.writeFileSync(LEADS_FILE, '[]\n', 'utf8');
}

function readProjectsData() {
  const raw = fs.readFileSync(PROJECTS_FILE, 'utf8');
  return JSON.parse(raw);
}

function readLeads() {
  ensureDataDir();
  try {
    const raw = fs.readFileSync(LEADS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLeads(leads) {
  ensureDataDir();
  const tmpFile = `${LEADS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(leads, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpFile, LEADS_FILE);
}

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

function readBody(req, maxBytes = 100 * 1024) {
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
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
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

function getAuthenticatedSession(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  return { token, ...session };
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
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

    // Public API: create follow-up lead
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

      const data = readProjectsData();
      const projectObj = body.projectId
        ? data.projects.find((p) => p.id === String(body.projectId))
        : null;

      const lead = {
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        status: 'new',
        name: name.slice(0, 120),
        phone: rawPhone.slice(0, 40),
        consent: true,
        projectId: projectObj ? projectObj.id : null,
        projectName: projectObj ? projectObj.name : (body.projectName ? String(body.projectName).slice(0, 80) : 'غير محدد'),
        lastQuestion: String(body.lastQuestion || '').trim().slice(0, 400) || 'لا يوجد',
        summary: String(body.summary || '').trim().slice(0, 1200) || 'العميل طلب متابعة من غير رسائل سابقة.'
      };

      const leads = readLeads();
      leads.unshift(lead);
      writeLeads(leads);

      return sendJson(res, 201, { ok: true, leadId: lead.id, createdAt: lead.createdAt });
    }

    // Staff auth endpoints
    if (req.method === 'POST' && pathname === '/api/staff/login') {
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');

      if (!safeEqual(username, STAFF_USER) || !safeEqual(password, STAFF_PASS)) {
        return sendJson(res, 401, { error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
      }

      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { username: STAFF_USER, createdAt: new Date().toISOString() });

      return sendJson(
        res,
        200,
        { ok: true, username: STAFF_USER },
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
    console.error('Server error:', err);
    sendJson(res, 500, { error: 'حصل خطأ غير متوقع في السيرفر.' });
  }
});

ensureDataDir();

server.listen(PORT, () => {
  console.log(`Omran Real Estate Chatbot Demo running on http://localhost:${PORT}`);
  console.log(`Customer UI: http://localhost:${PORT}/`);
  console.log(`Staff Panel: http://localhost:${PORT}/staff`);
  console.log(`Demo Staff Login -> username: ${STAFF_USER} | password: ${STAFF_PASS}`);
});
